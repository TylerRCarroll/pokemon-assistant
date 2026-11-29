// Decks you could build from your collection: each archetype's tournament lists, scored by how much of them you
// already own, then built from your own copies first. Optionally leaves alone the copies your other decks use.
import { isBasicEnergy } from './deck';
import type { DeckCard } from './decklist';
import type { FormatId } from './formats';
import type { Archetype, MetaFile, MetaList } from './meta';
import { legalIn } from './rows';
import type { IndexRow } from './types';

/** 'free': only copies no deck is using; 'all': every copy you own, even ones in other decks */
export type CollectionMode = 'free' | 'all';

export interface DeckUse {
  deckId: string;
  deckName: string;
  count: number;
}

export interface BuildLine {
  /** the card as the tournament list plays it */
  row: IndexRow;
  need: number;
  /** copies from your collection (summed over the prints used) */
  have: number;
  /** the prints the new deck uses: yours first, then the list's for the rest */
  cards: DeckCard[];
  /** your other decks that play this card */
  inDecks: DeckUse[];
  /** copies of yours left out because decks use them (free mode) */
  held: number;
  /** Basic Energy: assumed on hand rather than counted */
  assumed?: boolean;
}

export interface CollectionDeck {
  arch: Archetype;
  sample: MetaList;
  lines: BuildLine[];
  /** copies covered by your cards (Basic Energy counts as covered) */
  owned: number;
  total: number;
  /** cards you'd still need to get */
  missing: number;
  /** copies taken from cards your other decks use (all mode) */
  shared: number;
}

export interface CollectionInput {
  meta: MetaFile;
  format: FormatId;
  rows: Map<string, IndexRow>;
  owned: { cardId: string; qty: number }[];
  decks: { id: string; name: string; cards: DeckCard[] }[];
  mode: CollectionMode;
  /**
   * Which prints play as the same card. Trainers and Energy go by name; Pokémon need the same attacks and
   * Abilities too, which only the card text knows, so the caller supplies it. Defaults to the name.
   */
  playKey?: (row: IndexRow) => string;
}

export function decksFromCollection(input: CollectionInput, limit = 6): CollectionDeck[] {
  const { meta, format, rows, owned, decks, mode } = input;
  const keyOf = input.playKey ?? ((r: IndexRow) => r.n);

  // your copies by play key, each print kept apart so the deck can use the exact ones you have
  const mine = new Map<string, { id: string; qty: number }[]>();
  for (const o of owned) {
    const row = rows.get(o.cardId);
    if (!row || !legalIn(row, format)) continue;
    const k = keyOf(row);
    mine.set(k, [...(mine.get(k) ?? []), { id: o.cardId, qty: o.qty }]);
  }
  // what your decks play, by play key
  const uses = new Map<string, DeckUse[]>();
  for (const d of decks) {
    const counts = new Map<string, number>();
    for (const c of d.cards) {
      const row = rows.get(c.id);
      if (row) counts.set(keyOf(row), (counts.get(keyOf(row)) ?? 0) + c.count);
    }
    for (const [k, count] of counts) uses.set(k, [...(uses.get(k) ?? []), { deckId: d.id, deckName: d.name, count }]);
  }

  const build = (arch: Archetype, sample: MetaList): CollectionDeck => {
    // copies still free to use while this list is built (a list can play two prints of one card)
    const left = new Map<string, number>();
    const avail = (k: string) => {
      if (!left.has(k)) {
        const have = (mine.get(k) ?? []).reduce((n, p) => n + p.qty, 0);
        const used = (uses.get(k) ?? []).reduce((n, u) => n + u.count, 0);
        left.set(k, mode === 'free' ? Math.max(0, have - used) : have);
      }
      return left.get(k)!;
    };
    const taken = new Map<string, number>(); // per print id, so two lines don't use the same copies twice
    const lines: BuildLine[] = [];
    let ownedCount = 0;
    let shared = 0;
    for (const c of sample.cards) {
      const row = rows.get(c.id);
      if (!row) continue;
      if (isBasicEnergy(row)) {
        lines.push({ row, need: c.count, have: c.count, cards: [{ id: c.id, count: c.count }], inDecks: [], held: 0, assumed: true });
        ownedCount += c.count;
        continue;
      }
      const k = keyOf(row);
      const inDecks = uses.get(k) ?? [];
      const free = avail(k);
      const have = Math.min(c.count, free);
      left.set(k, free - have);
      // spend your copies: the list's own print first, then the others
      const prints = [...(mine.get(k) ?? [])].sort((a, b) => Number(b.id === c.id) - Number(a.id === c.id));
      const cards: DeckCard[] = [];
      let toPlace = have;
      for (const p of prints) {
        if (!toPlace) break;
        const n = Math.min(toPlace, p.qty - (taken.get(p.id) ?? 0));
        if (n <= 0) continue;
        taken.set(p.id, (taken.get(p.id) ?? 0) + n);
        cards.push({ id: p.id, count: n });
        toPlace -= n;
      }
      if (c.count > have) cards.push({ id: c.id, count: c.count - have });
      const mineTotal = (mine.get(k) ?? []).reduce((n, p) => n + p.qty, 0);
      const usedTotal = inDecks.reduce((n, u) => n + u.count, 0);
      // all mode: copies beyond the ones no deck uses come out of your decks
      if (mode === 'all') shared += Math.max(0, have - Math.max(0, mineTotal - usedTotal));
      const held = mode === 'free' ? Math.min(c.count - have, Math.min(mineTotal, usedTotal)) : 0;
      lines.push({ row, need: c.count, have, cards, inDecks, held });
      ownedCount += have;
    }
    const total = lines.reduce((n, l) => n + l.need, 0);
    return { arch, sample, lines, owned: ownedCount, total, missing: total - ownedCount, shared };
  };

  const best: CollectionDeck[] = [];
  for (const arch of meta.archetypes) {
    let top: CollectionDeck | undefined;
    for (const s of arch.samples) {
      const d = build(arch, s);
      if (!top || d.missing < top.missing) top = d;
    }
    // worth showing only if your cards cover more than the Basic Energy
    if (top && top.lines.some((l) => !l.assumed && l.have > 0)) best.push(top);
  }
  return best.sort((a, b) => a.missing - b.missing || b.arch.share - a.arch.share).slice(0, limit);
}

/** The new deck's list: your prints plus the list's prints for what's missing, merged by id */
export function deckCards(d: CollectionDeck): DeckCard[] {
  const m = new Map<string, number>();
  for (const l of d.lines) for (const c of l.cards) m.set(c.id, (m.get(c.id) ?? 0) + c.count);
  return [...m].map(([id, count]) => ({ id, count }));
}
