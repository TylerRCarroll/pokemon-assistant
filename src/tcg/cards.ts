import bansJson from '../../data-src/tcg/bans.json';
import setsJson from '../../data-src/tcg/sets.json';
import type { FormatId } from './formats';
import type { MetaFile } from './meta';
import { setOfId } from './rows';
import type { IndexRow, TcgBans, TcgCard, TcgIndex, TcgSet } from './types';

// the pure helpers live in rows.ts (usable from Node scripts); re-exported here for the app
export * from './rows';

/** Every set, newest first */
export const SETS = setsJson as TcgSet[];
export const BANS = bansJson as TcgBans;
const setById = new Map(SETS.map((s) => [s.id, s]));
export const getSet = (id: string) => setById.get(id);

let index: Promise<TcgIndex> | undefined;
/** The search index (~21k rows), loaded once */
export function loadIndex(): Promise<TcgIndex> {
  index ??= import('../../data-src/tcg/index.json').then((m) => m.default as TcgIndex);
  return index;
}

// One lazy chunk per set, so a card page only downloads its own set
const setLoaders = import.meta.glob<TcgCard[]>('../../data-src/tcg/cards/*.json', { import: 'default' });
const setCache = new Map<string, Promise<TcgCard[]>>();

export function loadSet(setId: string): Promise<TcgCard[]> {
  const load = setLoaders[`../../data-src/tcg/cards/${setId}.json`];
  if (!load) return Promise.resolve([]);
  let p = setCache.get(setId);
  if (!p) {
    p = load();
    setCache.set(setId, p);
  }
  return p;
}


export async function getCard(id: string): Promise<TcgCard | undefined> {
  return (await loadSet(setOfId(id))).find((c) => c.id === id);
}

/** TCGdex's scan of a card; "low" is ~245px wide, "high" ~600px */
export function cardImage(card: { set: string; number: string } | IndexRow, size: 'low' | 'high' = 'low'): string | undefined {
  const [setId, number] = 'i' in card ? [card.s, card.no] : [card.set, card.number];
  const set = setById.get(setId);
  return set && `https://assets.tcgdex.net/en/${set.series}/${setId}/${number}/${size}.webp`;
}

const LIMITLESS = 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci';

/**
 * Limitless's copy of the official scan, the backup when TCGdex's image server is down or has no scan yet. Found
 * by printed set code and number: main sets from Black & White (2011) on, Scarlet & Violet and Mega Evolution
 * promos, and gallery subsets ("CRZ:GG" card GG01 is CRZ_GG1). Older sets, McDonald's promos and trainer kits
 * aren't there; those 404 and fall through to the text stand-in.
 */
export function limitlessImage(card: { set: string; number: string } | IndexRow, size: 'low' | 'high' = 'low'): string | undefined {
  const [setId, number] = 'i' in card ? [card.s, card.no] : [card.set, card.number];
  const code = setById.get(setId)?.code?.split(':')[0];
  const m = /^([A-Za-z]*)0*(\d+)$/.exec(number);
  if (!code || !m) return undefined;
  const no = m[1] ? `${m[1].toUpperCase()}${m[2]}` : m[2].padStart(3, '0');
  return `${LIMITLESS}/${code}/${code}_${no}_R_EN_${size === 'high' ? 'LG' : 'SM'}.png`;
}

// Popular decks, one lazy chunk per format (scripts/fetch-meta.ts)
const metaLoaders = import.meta.glob<MetaFile>('../../data-src/tcg/meta/*.json', { import: 'default' });

export function loadMeta(format: FormatId): Promise<MetaFile | undefined> {
  const load = metaLoaders[`../../data-src/tcg/meta/${format}.json`];
  return load ? load() : Promise.resolve(undefined);
}
