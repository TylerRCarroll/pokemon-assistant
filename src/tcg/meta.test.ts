import { describe, expect, it } from 'vitest';
import indexJson from '../../data-src/tcg/index.json';
import setsJson from '../../data-src/tcg/sets.json';
import { DeckResolver } from './decklist';
import { aggregateMeta, type RawEntry } from './meta';
import type { TcgIndex, TcgSet } from './types';

const index = indexJson as TcgIndex;
const rows = new Map(index.cards.map((r) => [r.i, r]));
const resolver = new DeckResolver(index.cards, setsJson as TcgSet[]);

const event = (id: string, players: number) => ({ id, name: `Cup ${id}`, date: '2026-11-20T10:00:00.000Z', players });
const zard = (bossCount: number, extra: RawEntry['decklist']['trainer'] = []): RawEntry['decklist'] => ({
  pokemon: [
    { count: 4, name: 'Charmander', set: 'PFL', number: '11' },
    { count: 3, name: 'Charizard ex', set: 'OBF', number: '125' },
  ],
  trainer: [{ count: bossCount, name: "Boss's Orders", set: 'MEG', number: '114' }, ...extra],
  energy: [{ count: 10, name: 'Basic {R} Energy', set: 'MEE', number: '2' }],
});

const entries: RawEntry[] = [
  { event: event('a', 64), placing: 1, record: { wins: 8, losses: 1, ties: 0 }, deck: { id: 'charizard', name: 'Charizard ex', icons: ['charizard'] }, decklist: zard(2) },
  { event: event('a', 64), placing: 20, record: { wins: 4, losses: 4, ties: 1 }, deck: { id: 'charizard', name: 'Charizard ex', icons: ['charizard'] }, decklist: zard(3, [{ count: 1, name: 'Fake Card', set: 'ZZZ', number: '1' }]) },
  { event: event('b', 12), placing: 3, record: { wins: 3, losses: 1, ties: 0 }, deck: { id: 'charizard', name: 'Charizard ex', icons: ['charizard'] }, decklist: zard(2) },
  { event: event('b', 12), placing: 5, record: { wins: 2, losses: 2, ties: 0 }, deck: { id: 'rogue', name: 'Rogue', icons: [] }, decklist: zard(1) },
  { event: event('b', 12), placing: 6, record: { wins: 0, losses: 0, ties: 0 }, decklist: {} },
];

describe('aggregateMeta', () => {
  const meta = aggregateMeta(entries, resolver, rows, 'standard', { fetchedAt: '2026-11-28' });
  const arch = meta.archetypes[0];

  it('groups lists by archetype and leaves tiny ones in “other”', () => {
    expect(meta.lists).toBe(4); // the empty decklist is skipped
    expect(meta.events).toBe(2);
    expect(meta.archetypes.map((a) => a.id)).toEqual(['charizard']);
    expect(meta.otherLists).toBe(1);
    expect(arch.share).toBe(0.75);
  });
  it('totals records, win rate and top cuts', () => {
    expect([arch.wins, arch.losses, arch.ties]).toEqual([15, 6, 1]);
    expect(arch.winRate).toBeCloseTo(15.5 / 22, 3);
    // 1st of 64 and 3rd of 12 (top 4 at small events); 20th of 64 isn't
    expect(arch.topCuts).toBe(2);
  });
  it('reports how often each card is played, and how many copies', () => {
    const boss = arch.cards.find((c) => c.name === "Boss's Orders")!;
    expect(boss.inclusion).toBe(1);
    expect(boss.avg).toBeCloseTo(7 / 3, 2);
    expect(boss.usual).toBe(2);
    expect(arch.cards[0].c).toBe('P');
    expect(meta.unmatched).toBe(1);
  });
  it('picks the best complete lists as samples', () => {
    expect(arch.samples.map((s) => s.placing)).toEqual([1, 3, 20]);
    expect(arch.samples[0].cards.reduce((n, c) => n + c.count, 0)).toBe(19);
  });
  it('names unlabelled GLC lists by their Pokémon type', () => {
    const glc = aggregateMeta(
      [entries[4], { ...entries[0], deck: undefined }, { ...entries[2], deck: undefined }],
      resolver,
      rows,
      'glc',
      { fetchedAt: '2026-11-28' },
    );
    expect(glc.archetypes[0]).toMatchObject({ id: 'glc-fire', name: 'Fire box', lists: 2 });
  });
});
