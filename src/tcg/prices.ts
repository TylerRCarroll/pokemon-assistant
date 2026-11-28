// Card prices from more than one market, side by side and averaged.
//
// Sources (all free, no keys):
//   - TCGplayer (US, USD): live from TCGdex (updated hourly there), or the build-time tcgcsv snapshot
//   - Cardmarket (EU, EUR → USD at the ECB rate): live from TCGdex (updated daily there)
// More can be added as PriceSource entries (PriceCharting and eBay sold listings need paid or approved access).
import type { TcgCard } from './types';

export type Finish = 'normal' | 'reverse' | 'holo' | 'firstEdition';
export const FINISH_LABEL: Record<Finish, string> = { normal: 'Normal', reverse: 'Reverse holo', holo: 'Holo', firstEdition: '1st Edition' };

/** Snapshot row: TCGplayer product id and [market, low, mid] USD per finish */
export interface SnapshotPrice {
  p?: number;
  v: Partial<Record<Finish, [number, number, number]>>;
}

export interface PriceSnapshot {
  fetchedAt: string;
  source: string;
  usdPerEur: number;
  cards: Record<string, SnapshotPrice>;
}

export interface MarketPrices {
  market?: number;
  low?: number;
  mid?: number;
  high?: number;
}

export interface CardmarketPrices {
  trend?: number;
  avg?: number;
  low?: number;
  avg7?: number;
  avg30?: number;
}

/** What TCGdex knows about one card's prices right now */
export interface LivePrices {
  fetchedAt: number;
  tcgplayer?: { updated?: string; productId?: number; v: Partial<Record<Finish, MarketPrices>> };
  cardmarket?: { updated?: string; productId?: number; normal?: CardmarketPrices; foil?: CardmarketPrices };
}

export type SourceId = 'tcgplayer' | 'cardmarket';

export interface SourcePrice {
  id: SourceId;
  label: string;
  currency: 'USD' | 'EUR';
  /** in the source's own currency */
  value: number;
  usd: number;
  /** what the number is ("market price", "30-day average"...) and any extra figures */
  detail: string;
  asOf?: string;
  live: boolean;
  url?: string;
}

export interface PriceQuote {
  finish: Finish;
  /** the average of the sources' headline prices, in USD */
  usd?: number;
  low?: number;
  high?: number;
  sources: SourcePrice[];
}

let snapshot: Promise<PriceSnapshot> | undefined;
export function loadSnapshot(): Promise<PriceSnapshot> {
  snapshot ??= import('../../data-src/tcg/prices.json').then((m) => m.default as unknown as PriceSnapshot);
  return snapshot;
}

// ---- live prices from TCGdex -------------------------------------------------------------------------------

const TCGPLAYER_FINISH: Record<string, Finish> = {
  normal: 'normal',
  holofoil: 'holo',
  'reverse-holofoil': 'reverse',
  '1st-edition': 'firstEdition',
  '1st-edition-holofoil': 'firstEdition',
  '1st-edition-normal': 'firstEdition',
  'unlimited-holofoil': 'holo',
  unlimited: 'normal',
};

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** TCGdex's `pricing` block → our shape (missing or zero figures are dropped) */
export function parseTcgdexPricing(pricing: unknown, now = Date.now()): LivePrices {
  const p = (pricing ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const out: LivePrices = { fetchedAt: now };
  const tp = p.tcgplayer;
  if (tp) {
    const v: Partial<Record<Finish, MarketPrices>> = {};
    let productId: number | undefined;
    for (const [key, raw] of Object.entries(tp)) {
      const finish = TCGPLAYER_FINISH[key];
      if (!finish || !raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const prices = { market: num(r.marketPrice), low: num(r.lowPrice), mid: num(r.midPrice), high: num(r.highPrice) };
      if (prices.market || prices.mid || prices.low) v[finish] ??= prices;
      productId ??= num(r.productId);
    }
    if (Object.keys(v).length) out.tcgplayer = { updated: tp.updated as string | undefined, productId, v };
  }
  const cm = p.cardmarket;
  if (cm) {
    const pick = (suffix: string): CardmarketPrices | undefined => {
      const c = { trend: num(cm[`trend${suffix}`]), avg: num(cm[`avg${suffix}`]), low: num(cm[`low${suffix}`]), avg7: num(cm[`avg7${suffix}`]), avg30: num(cm[`avg30${suffix}`]) };
      return c.trend || c.avg || c.avg30 ? c : undefined;
    };
    const normal = pick('');
    const foil = pick('-holo');
    if (normal || foil) out.cardmarket = { updated: cm.updated as string | undefined, productId: num(cm.idProduct), normal, foil };
  }
  return out;
}

const CACHE_KEY = 'pokeplanner-tcg-prices'; // no colon: stays out of backups and sync
const TTL = 24 * 60 * 60 * 1000;
const MAX_CACHED = 2000;
let memory: Record<string, LivePrices> | undefined;

function cache(): Record<string, LivePrices> {
  if (memory) return memory;
  try {
    memory = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') as Record<string, LivePrices>;
  } catch {
    memory = {};
  }
  return memory;
}

function remember(id: string, prices: LivePrices) {
  const all = cache();
  all[id] = prices;
  const ids = Object.keys(all);
  if (ids.length > MAX_CACHED) {
    for (const old of ids.sort((a, b) => all[a].fetchedAt - all[b].fetchedAt).slice(0, ids.length - MAX_CACHED)) delete all[old];
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {
    // storage full or unavailable: the in-memory copy still works this session
  }
}

/** A cached live price, if it's fresh enough */
export function cachedLive(id: string): LivePrices | undefined {
  const hit = cache()[id];
  return hit && Date.now() - hit.fetchedAt < TTL ? hit : undefined;
}

const inFlight = new Map<string, Promise<LivePrices | undefined>>();
let running = 0;
const waiting: (() => void)[] = [];
const slot = async () => {
  if (running >= 6) await new Promise<void>((r) => waiting.push(r));
  running++;
};
const release = () => {
  running--;
  waiting.shift()?.();
};

/** Live prices for a card from TCGdex (cached a day); undefined when offline or TCGdex is down */
export function fetchLive(id: string): Promise<LivePrices | undefined> {
  const hit = cachedLive(id);
  if (hit) return Promise.resolve(hit);
  let p = inFlight.get(id);
  if (!p) {
    p = (async () => {
      await slot();
      try {
        const res = await fetch(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(id)}`);
        if (!res.ok) return cache()[id];
        const live = parseTcgdexPricing(((await res.json()) as { pricing?: unknown }).pricing);
        remember(id, live);
        return live;
      } catch {
        return cache()[id]; // stale beats nothing
      } finally {
        release();
        inFlight.delete(id);
      }
    })();
    inFlight.set(id, p);
  }
  return p;
}

// ---- combining sources ---------------------------------------------------------------------------------------

const round = (n: number) => Math.round(n * 100) / 100;
const money = (n: number, currency: 'USD' | 'EUR') => `${currency === 'USD' ? '$' : '€'}${n.toFixed(2)}`;

export const usd = (n: number | undefined) => (n === undefined ? '—' : n >= 1000 ? `$${Math.round(n).toLocaleString()}` : `$${n.toFixed(2)}`);

/**
 * Every source's price for one finish of a card, and their average. Cardmarket lists a card and its foil version:
 * its plain price is the card's base finish (normal, or holo for holo-only cards) and its foil price the reverse holo.
 */
export function aggregate(
  finish: Finish,
  opts: { live?: LivePrices; snap?: SnapshotPrice; snapDate?: string; usdPerEur: number; base: Finish; name?: string },
): PriceQuote {
  const { live, snap, snapDate, usdPerEur, base, name } = opts;
  const sources: SourcePrice[] = [];

  const tl = live?.tcgplayer?.v[finish];
  const ts = snap?.v[finish];
  const productId = live?.tcgplayer?.productId ?? snap?.p;
  const tcgUrl = productId ? `https://www.tcgplayer.com/product/${productId}` : undefined;
  if (tl?.market || tl?.mid) {
    const value = (tl.market ?? tl.mid)!;
    const extra = [tl.low && `low ${money(tl.low, 'USD')}`, tl.mid && tl.market && `mid ${money(tl.mid, 'USD')}`].filter(Boolean).join(', ');
    sources.push({ id: 'tcgplayer', label: 'TCGplayer', currency: 'USD', value, usd: value, detail: `${tl.market ? 'market price' : 'mid price'}${extra ? ` (${extra})` : ''}`, asOf: live?.tcgplayer?.updated?.slice(0, 10), live: true, url: tcgUrl });
  } else if (ts) {
    const [market, low, mid] = ts;
    sources.push({ id: 'tcgplayer', label: 'TCGplayer', currency: 'USD', value: market, usd: market, detail: `market price (low ${money(low, 'USD')}, mid ${money(mid, 'USD')})`, asOf: snapDate, live: false, url: tcgUrl });
  }

  const cm = live?.cardmarket;
  const cmPrices = finish === base ? cm?.normal : finish === 'reverse' ? cm?.foil : undefined;
  const cmValue = cmPrices?.trend ?? cmPrices?.avg30 ?? cmPrices?.avg;
  if (cmPrices && cmValue) {
    const what = cmPrices.trend ? 'price trend' : cmPrices.avg30 ? '30-day average' : 'average sale';
    const extra = [cmPrices.avg30 && cmPrices.trend && `30-day avg ${money(cmPrices.avg30, 'EUR')}`, cmPrices.low && `from ${money(cmPrices.low, 'EUR')}`].filter(Boolean).join(', ');
    sources.push({
      id: 'cardmarket',
      label: 'Cardmarket',
      currency: 'EUR',
      value: cmValue,
      usd: round(cmValue * usdPerEur),
      detail: `${what}${extra ? ` (${extra})` : ''}`,
      asOf: cm?.updated?.slice(0, 10),
      live: true,
      url: name ? `https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${encodeURIComponent(name)}` : undefined,
    });
  }

  if (!sources.length) return { finish, sources };
  const values = sources.map((s) => s.usd);
  return {
    finish,
    usd: round(values.reduce((a, b) => a + b, 0) / values.length),
    low: Math.min(...values),
    high: Math.max(...values),
    sources,
  };
}

const ORDER: Finish[] = ['normal', 'holo', 'reverse', 'firstEdition'];

/**
 * The finishes a card is sold in. TCGplayer's listings decide when there are any, since the card data and the
 * market sometimes disagree (TCGdex calls gold secret rares "normal"; TCGplayer sells them as holofoil).
 */
export function finishesOf(card: Pick<TcgCard, 'variants'> | undefined, snap?: SnapshotPrice, live?: LivePrices): Finish[] {
  const market = new Set<Finish>([...(Object.keys(live?.tcgplayer?.v ?? {}) as Finish[]), ...(Object.keys(snap?.v ?? {}) as Finish[])]);
  const has = market.size ? market : new Set<Finish>(ORDER.filter((f) => card?.variants[f]));
  if (!has.size) has.add('normal');
  return ORDER.filter((f) => has.has(f));
}

/** The finish you'd buy to play a card: its base print (normal, or holo when it only comes as a holo) */
export function playFinish(card: Pick<TcgCard, 'variants'> | undefined, snap?: SnapshotPrice, live?: LivePrices): Finish {
  const all = finishesOf(card, snap, live);
  return all.find((f) => f === 'normal' || f === 'holo') ?? all[0];
}
