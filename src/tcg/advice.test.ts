import { describe, expect, it } from 'vitest';
import indexJson from '../../data-src/tcg/index.json';
import standardMeta from '../../data-src/tcg/meta/standard.json';
import { advise, compareToArchetype, matchArchetypes, popularity, type PoolCard } from './advice';
import { getCard } from './cards';
import { normName } from './decklist';
import type { DeckEntry } from './deck';
import type { MetaFile } from './meta';
import type { TcgIndex } from './types';

const rows = new Map((indexJson as TcgIndex).cards.map((r) => [r.i, r]));
const meta = standardMeta as MetaFile;
const dragapult = meta.archetypes.find((a) => a.id === 'dragapult-ex')!;

async function toEntries(cards: { id: string; count: number }[]): Promise<DeckEntry[]> {
  return Promise.all(cards.map(async (c) => ({ row: rows.get(c.id)!, count: c.count, card: await getCard(c.id) })));
}

/** The format's tournament cards, the pool suggestions come from */
async function metaPool(): Promise<PoolCard[]> {
  const ids = [...new Set(meta.archetypes.flatMap((a) => a.cards.map((c) => c.id)))];
  const cards = await Promise.all(ids.map((id) => getCard(id)));
  return ids.flatMap((id, i) => (cards[i] ? [{ row: rows.get(id)!, card: cards[i]! }] : []));
}

describe('archetype matching', () => {
  it('recognises a tournament list as its own archetype', async () => {
    const deck = await toEntries(dragapult.samples[0].cards);
    const [best] = matchArchetypes(deck, meta);
    expect(best.arch.id).toBe('dragapult-ex');
    expect(best.similarity).toBeGreaterThan(0.8);
  });
  it('reports core cards a list is missing, and cards it plays more of', async () => {
    const sample = dragapult.samples[0].cards;
    const core = dragapult.cards.find((c) => c.inclusion >= 0.95 && c.c === 'T')!;
    const without = sample.filter((c) => rows.get(c.id)?.n !== core.name);
    const deck = await toEntries([...without, { id: 'mee-002', count: 8 }]);
    const items = compareToArchetype(deck, dragapult);
    expect(items.find((i) => i.name === core.name)).toMatchObject({ kind: 'missing', have: 0 });
    expect(items.find((i) => i.name === 'Fire Energy')).toBeUndefined(); // Basic Energy isn't flagged as unusual
  });
  it('treats "Basic Fire Energy" and "Fire Energy" as the same card', async () => {
    const sample = dragapult.samples[0].cards;
    const fire = dragapult.cards.find((c) => /Fire Energy$/.test(c.name))!;
    const swapped = sample.map((c) => (rows.get(c.id)?.n === fire.name ? { id: fire.name.startsWith('Basic') ? 'mee-002' : 'mee-010', count: c.count } : c));
    const deck = await toEntries(swapped);
    expect(compareToArchetype(deck, dragapult).some((i) => i.name === fire.name)).toBe(false);
  });
});

describe('advise', () => {
  it('suggests draw cards the format plays when a deck has too few', async () => {
    const pool = await metaPool();
    // Pokémon and Energy only: no Trainers at all
    const deck = await toEntries([
      ...dragapult.samples[0].cards.filter((c) => rows.get(c.id)?.c === 'P'),
      { id: 'mee-005', count: 30 },
    ]);
    const advice = advise({ entries: deck, format: 'standard', meta, pool });
    const draw = advice.fills.find((f) => f.role === 'draw');
    expect(draw?.options.length).toBeGreaterThan(0);
    expect(draw!.options.every((o) => o.row.c === 'T')).toBe(true);
    // the most-played Supporter of the format comes first
    const pop = popularity(meta);
    expect(pop.get(normName(draw!.options[0].row.n))).toBeGreaterThan(0.2);
  });

  it('replaces a rotated Trainer with a legal one that does the same job, owned first', async () => {
    const pool = await metaPool();
    const deck = await toEntries([
      ...dragapult.samples[0].cards.filter((c) => rows.get(c.id)?.n !== "Lillie's Determination"),
      { id: 'sv10.5b-085', count: 4 }, // Professor's Research: G mark, rotated
    ]);
    const owned = (name: string) => (name === "Lillie's Determination" ? 4 : 0);
    const advice = advise({ entries: deck, format: 'standard', meta, pool, owned });
    const rep = advice.replacements.find((r) => r.out.row.n === "Professor's Research")!;
    expect(rep.why).toBe('not legal in this format');
    expect(rep.options[0].row.n).toBe("Lillie's Determination");
    expect(rep.options[0].reasons).toContain('you own 4');
    expect(rep.options.every((o) => o.row.st === 'Supporter')).toBe(true);
  });

  it('can be pointed at a different archetype', async () => {
    const deck = await toEntries(dragapult.samples[0].cards);
    const other = meta.archetypes[1];
    const advice = advise({ entries: deck, format: 'standard', meta, pool: [], archetypeId: other.id });
    expect(advice.match?.arch.id).toBe(other.id);
    expect(advice.match!.similarity).toBeLessThan(0.8);
  });
});
