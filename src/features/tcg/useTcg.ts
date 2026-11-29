import { usePromise } from '../../lib/usePromise';
import { useCollectionStore, type OwnedCard } from '../../state/tcg';
import { getCard, loadIndex, SETS } from '../../tcg/cards';
import type { DeckEntry } from '../../tcg/deck';
import { DeckResolver, type DeckCard } from '../../tcg/decklist';
import type { IndexRow, TcgCard } from '../../tcg/types';

export interface TcgData {
  rows: IndexRow[];
  byId: Map<string, IndexRow>;
  resolver: DeckResolver;
  fetchedAt: string;
}

let data: Promise<TcgData> | undefined;
/** The card index plus lookups built from it, once per session */
export function loadTcg(): Promise<TcgData> {
  data ??= loadIndex().then((index) => ({
    rows: index.cards,
    byId: new Map(index.cards.map((r) => [r.i, r])),
    resolver: new DeckResolver(index.cards, SETS),
    fetchedAt: index.fetchedAt,
  }));
  return data;
}

export const useTcg = () => usePromise(loadTcg, []).data;

/** A deck's cards with their index rows and full text */
export function useDeckEntries(cards: DeckCard[] | undefined, tcg: TcgData | undefined): DeckEntry[] | undefined {
  const key = (cards ?? []).map((c) => `${c.id}:${c.count}`).join(',');
  const { data: entries } = usePromise(async () => {
    if (!cards || !tcg) return undefined;
    const loaded = await Promise.all(cards.map((c) => getCard(c.id)));
    return cards.flatMap((c, i): DeckEntry[] => {
      const row = tcg.byId.get(c.id);
      return row ? [{ row, count: c.count, card: loaded[i] }] : [];
    });
  }, [key, tcg]);
  return entries;
}

/** What makes two Pokémon prints the same card for play: name plus attacks and Abilities */
export const signature = (c: TcgCard) =>
  `${c.name}|${[...(c.attacks ?? []), ...(c.abilities ?? [])]
    .map((a) => a.name)
    .join(',')
    .toLowerCase()}`;

/** Deck lines that play as the same card share a key: the name for Trainers/Energy, name + moves for Pokémon */
export const playKey = (e: DeckEntry) => (e.row.c === 'P' && e.card ? signature(e.card) : e.row.n);

/**
 * Copies you own of each deck card (by playKey), counting any print that plays the same: any print of a Trainer
 * or Energy with that name, and for Pokémon, prints with the same name, attacks and Abilities.
 */
export function useOwnedForDeck(entries: DeckEntry[] | undefined, tcg: TcgData | undefined): Map<string, number> | undefined {
  const owned = useCollectionStore((s) => s.cards);
  const { data } = usePromise(async () => {
    if (!entries || !tcg) return undefined;
    const byName = new Map<string, OwnedCard[]>();
    for (const o of owned) {
      const name = tcg.byId.get(o.cardId)?.n;
      if (name) byName.set(name, [...(byName.get(name) ?? []), o]);
    }
    const out = new Map<string, number>();
    for (const e of entries) {
      const key = playKey(e);
      if (out.has(key)) continue;
      const mine = byName.get(e.row.n) ?? [];
      if (e.row.c !== 'P' || !e.card) {
        out.set(key, mine.reduce((n, o) => n + o.qty, 0));
        continue;
      }
      let n = 0;
      for (const o of mine) {
        const c = o.cardId === e.row.i ? e.card : await getCard(o.cardId);
        if (c && signature(c) === key) n += o.qty;
      }
      out.set(key, n);
    }
    return out;
  }, [entries, tcg, owned]);
  return data;
}
