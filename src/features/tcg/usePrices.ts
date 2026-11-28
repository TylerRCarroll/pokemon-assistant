import { usePromise } from '../../lib/usePromise';
import { getCard, legalIn } from '../../tcg/cards';
import type { FormatId } from '../../tcg/formats';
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

/** Snapshot price of one copy of a print, in the finish you'd play */
export function snapUnit(snap: PriceSnapshot, id: string): number | undefined {
  const s = snap.cards[id];
  return s && s.v[playFinish(undefined, s)]?.[0];
}

/**
 * For each deck line, a cheaper print that plays the same (snapshot prices): any print of a Trainer or Energy with
 * that name, and for Pokémon a print with the same name, attacks and Abilities. Saves at least 25¢ a copy, and with
 * a format, only prints legal in it.
 */
export async function findCheaperPrints(
  entries: DeckEntry[],
  tcg: TcgData,
  snap: PriceSnapshot,
  format?: FormatId,
): Promise<Map<string, CheaperPrint>> {
  const out = new Map<string, CheaperPrint>();
  for (const e of entries) {
    const price = snapUnit(snap, e.row.i);
    if (price === undefined || price < 0.5) continue;
    const others = tcg.rows.filter((r) => r.n === e.row.n && r.i !== e.row.i && snap.cards[r.i] && (!format || legalIn(r, format)));
    let best: CheaperPrint | undefined;
    for (const r of others) {
      const usd = snapUnit(snap, r.i);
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
}

export function useCheaperPrints(entries: DeckEntry[] | undefined, tcg: TcgData | undefined, snap: PriceSnapshot | undefined) {
  const { data } = usePromise(
    async () => (entries && tcg && snap ? findCheaperPrints(entries, tcg, snap) : new Map<string, CheaperPrint>()),
    [entries, tcg, snap],
  );
  return data;
}
