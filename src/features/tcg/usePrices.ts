import { usePromise } from '../../lib/usePromise';
import { getCard } from '../../tcg/cards';
import type { DeckEntry } from '../../tcg/deck';
import { aggregate, cachedLive, fetchLive, loadSnapshot, playFinish, type LivePrices, type PriceQuote, type PriceSnapshot } from '../../tcg/prices';
import type { IndexRow, TcgCard } from '../../tcg/types';
import { playKey, type TcgData } from './useTcg';

export const useSnapshot = () => usePromise(loadSnapshot, []).data;

/** Live prices for a few cards (a card page, a deck); cached ones show at once, the rest fill in */
export function useLivePrices(ids: string[]): Map<string, LivePrices> | undefined {
  const key = [...new Set(ids)].sort().join(',');
  const { data } = usePromise(async () => {
    const list = key ? key.split(',') : [];
    const got = await Promise.all(list.map((id) => fetchLive(id)));
    return new Map(list.flatMap((id, i) => (got[i] ? [[id, got[i]!] as const] : [])));
  }, [key]);
  if (data) return data;
  // before the fetches land, whatever's already cached
  const cached = new Map<string, LivePrices>();
  for (const id of key ? key.split(',') : []) {
    const hit = cachedLive(id);
    if (hit) cached.set(id, hit);
  }
  return cached;
}

/** The price to play a card: its plain finish, from every source we have */
export function quoteFor(row: IndexRow, card: TcgCard | undefined, snap: PriceSnapshot, live?: LivePrices): PriceQuote {
  const entry = snap.cards[row.i];
  const base = playFinish(card, entry, live);
  return aggregate(base, { live, snap: entry, snapDate: snap.fetchedAt, usdPerEur: snap.usdPerEur, base, name: row.n });
}

export interface CheaperPrint {
  row: IndexRow;
  usd: number;
  saves: number;
}

/**
 * For each deck line, a cheaper print that plays the same (snapshot prices): any print of a Trainer or Energy with
 * that name, and for Pokémon a print with the same name, attacks and Abilities. Saves at least 25¢ a copy.
 */
export function useCheaperPrints(entries: DeckEntry[] | undefined, tcg: TcgData | undefined, snap: PriceSnapshot | undefined) {
  const { data } = usePromise(async () => {
    const out = new Map<string, CheaperPrint>();
    if (!entries || !tcg || !snap) return out;
    for (const e of entries) {
      const mine = snap.cards[e.row.i];
      const price = mine?.v[playFinish(e.card, mine)]?.[0];
      if (price === undefined || price < 0.5) continue;
      const others = tcg.rows.filter((r) => r.n === e.row.n && r.i !== e.row.i && snap.cards[r.i]);
      let best: CheaperPrint | undefined;
      for (const r of others) {
        const s = snap.cards[r.i];
        const usd = s.v[playFinish(undefined, s)]?.[0];
        if (usd === undefined || usd > price - 0.25 || (best && usd >= best.usd)) continue;
        if (e.row.c === 'P') {
          const card = await getCard(r.i);
          if (!card || !e.card || playKey({ row: r, count: 1, card }) !== playKey(e)) continue;
        }
        best = { row: r, usd, saves: Math.round((price - usd) * 100) / 100 };
      }
      if (best) out.set(e.row.i, best);
    }
    return out;
  }, [entries, tcg, snap]);
  return data;
}
