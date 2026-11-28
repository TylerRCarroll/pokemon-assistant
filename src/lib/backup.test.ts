import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup, planImport } from './backup';

const team = (id: string, updatedAt: number, name = id) => ({ id, name, rulesetId: 'gen9', slots: [], updatedAt });
const store = (state: Record<string, unknown>) => ({ state, version: 0 });

function fakeStorage(entries: Record<string, string>) {
  const keys = Object.keys(entries);
  return { length: keys.length, key: (i: number) => keys[i] ?? null, getItem: (k: string) => entries[k] ?? null };
}

describe('backups', () => {
  it('exports only pokeplanner stores and reads them back', () => {
    const backup = createBackup(
      fakeStorage({
        'pokeplanner:teams': JSON.stringify(store({ teams: [team('a', 1)], activeByRuleset: {} })),
        'other-app': 'x',
      }),
      new Date('2026-11-25T00:00:00Z'),
    );
    expect(Object.keys(backup.data)).toEqual(['pokeplanner:teams']);
    expect(parseBackup(JSON.stringify(backup)).backup).toEqual(backup);
    expect(parseBackup('{"nope": 1}').error).toBeDefined();
    expect(parseBackup('not json').error).toMatch(/valid JSON/);
  });

  it('merges teams by id, newer edit wins, and keeps local-only teams', () => {
    const local = { 'pokeplanner:teams': store({ teams: [team('a', 5, 'local A'), team('b', 1, 'local B'), team('c', 1)], activeByRuleset: { gen9: 'c' } }) };
    const backup = createBackup(
      fakeStorage({
        'pokeplanner:teams': JSON.stringify(store({ teams: [team('a', 9, 'newer A'), team('b', 0, 'older B'), team('d', 3)], activeByRuleset: { gen9: 'd', gen5: 'x' } })),
      }),
    );
    const plan = planImport(local, backup, 'merge');
    const teams = JSON.parse(plan.writes['pokeplanner:teams']).state;
    expect(teams.teams.map((t: { name: string }) => t.name).sort()).toEqual(['c', 'd', 'local B', 'newer A']);
    // this browser's active team choices win; missing rulesets are filled in
    expect(teams.activeByRuleset).toEqual({ gen9: 'c', gen5: 'x' });
    expect(plan.summary[0]).toBe('1 new team, 1 updated');
  });

  it('keeps deleted teams deleted, unless edited after the deletion', () => {
    // this browser deleted "a" at t=10; the other side still has it (last edited t=5) and edited "b" at t=20
    const local = { 'pokeplanner:teams': store({ teams: [team('b', 1)], activeByRuleset: {}, deleted: { a: 10, b: 15 } }) };
    const backup = createBackup(fakeStorage({ 'pokeplanner:teams': JSON.stringify(store({ teams: [team('a', 5), team('b', 20, 'edited later')] })) }));
    const merged = JSON.parse(planImport(local, backup, 'merge').writes['pokeplanner:teams']).state;
    expect(merged.teams.map((t: { name: string }) => t.name)).toEqual(['edited later']);
    expect(merged.deleted).toEqual({ a: 10, b: 15 });
    // and a deletion made elsewhere removes the team here
    const other = createBackup(fakeStorage({ 'pokeplanner:teams': JSON.stringify(store({ teams: [], deleted: { b: 30 } })) }));
    const after = JSON.parse(planImport({ 'pokeplanner:teams': store({ teams: [team('b', 20)] }) }, other, 'merge').writes['pokeplanner:teams']).state;
    expect(after.teams).toEqual([]);
  });

  it('keeps the quiz progress with more answers and fills in missing settings', () => {
    const local = {
      'pokeplanner:quiz': store({ byRuleset: { gen9: { answered: 50 }, gen5: { answered: 2 } } }),
      'pokeplanner:playthrough': store({ byRuleset: { gen9: { mode: 'playthrough', game: 'scarlet', checkpoint: 3 } } }),
      'pokeplanner:ruleset': store({ rulesetId: 'gen9' }),
    };
    const backup = createBackup(
      fakeStorage({
        'pokeplanner:quiz': JSON.stringify(store({ byRuleset: { gen9: { answered: 10 }, gen5: { answered: 20 } } })),
        'pokeplanner:playthrough': JSON.stringify(store({ byRuleset: { gen9: { checkpoint: 0 }, unbound: { checkpoint: 4 } } })),
        'pokeplanner:ruleset': JSON.stringify(store({ rulesetId: 'unbound' })),
      }),
    );
    const { writes } = planImport(local, backup, 'merge');
    expect(JSON.parse(writes['pokeplanner:quiz']).state.byRuleset).toEqual({ gen9: { answered: 50 }, gen5: { answered: 20 } });
    expect(JSON.parse(writes['pokeplanner:playthrough']).state.byRuleset.gen9.checkpoint).toBe(3);
    expect(JSON.parse(writes['pokeplanner:playthrough']).state.byRuleset.unbound.checkpoint).toBe(4);
    expect(writes['pokeplanner:ruleset']).toBeUndefined();
  });

  it('merges PC mons like teams: by id, newer edit wins, releases stick', () => {
    const mon = (id: string, updatedAt: number, species = id) => ({ id, rulesetId: 'gen9', game: 'sv', set: { species }, createdAt: 0, updatedAt });
    const local = { 'pokeplanner:box': store({ mons: [mon('a', 5, 'Machop'), mon('b', 1, 'Eevee'), mon('gone', 1)], deleted: {} }) };
    const backup = createBackup(
      fakeStorage({
        'pokeplanner:box': JSON.stringify(store({ mons: [mon('a', 9, 'Machoke'), mon('b', 0, 'Vaporeon'), mon('c', 3)], deleted: { gone: 2 } })),
      }),
    );
    const plan = planImport(local, backup, 'merge');
    const box = JSON.parse(plan.writes['pokeplanner:box']).state;
    expect(box.mons.map((m: { set: { species: string } }) => m.set.species).sort()).toEqual(['Eevee', 'Machoke', 'c']);
    expect(box.deleted).toEqual({ gone: 2 });
    expect(plan.summary).toContain('PC: 1 new, 1 updated, 1 deleted');
  });

  it('merges TCG decks and collection entries by id, keeping removals', () => {
    const deck = (id: string, updatedAt: number, name = id) => ({ id, name, format: 'standard', cards: [], createdAt: 0, updatedAt });
    const owned = (cardId: string, qty: number, updatedAt: number) => ({ id: `${cardId}|normal`, cardId, variant: 'normal', qty, updatedAt });
    const local = {
      'pokeplanner:tcg-decks': store({ decks: [deck('a', 5, 'Mine'), deck('old', 1)], deleted: {} }),
      'pokeplanner:tcg-collection': store({ cards: [owned('sv01-196', 2, 5), owned('sv01-001', 1, 1)], deleted: {} }),
    };
    const backup = createBackup(
      fakeStorage({
        'pokeplanner:tcg-decks': JSON.stringify(store({ decks: [deck('a', 3, 'Theirs'), deck('b', 2)], deleted: { old: 4 } })),
        'pokeplanner:tcg-collection': JSON.stringify(store({ cards: [owned('sv01-196', 4, 9)], deleted: { 'sv01-001|normal': 2 } })),
      }),
    );
    const plan = planImport(local, backup, 'merge');
    const decks = JSON.parse(plan.writes['pokeplanner:tcg-decks']).state.decks;
    expect(decks.map((d: { name: string }) => d.name).sort()).toEqual(['Mine', 'b']);
    const cards = JSON.parse(plan.writes['pokeplanner:tcg-collection']).state.cards;
    expect(cards).toEqual([owned('sv01-196', 4, 9)]);
    expect(plan.summary).toContain('TCG decks: 1 new, 0 updated, 1 deleted');
    expect(plan.summary).toContain('TCG collection: 0 new, 1 updated, 1 deleted');
  });

  it('replace makes this browser match the backup, removing stores it lacks', () => {
    const local = { 'pokeplanner:teams': store({ teams: [team('a', 1)] }), 'pokeplanner:quiz': store({ byRuleset: {} }) };
    const backup = createBackup(fakeStorage({ 'pokeplanner:teams': JSON.stringify(store({ teams: [team('z', 1)] })) }));
    const { writes } = planImport(local, backup, 'replace');
    expect(JSON.parse(writes['pokeplanner:teams']).state.teams.map((t: { id: string }) => t.id)).toEqual(['z']);
    expect(writes['pokeplanner:quiz']).toBe('');
  });
});
