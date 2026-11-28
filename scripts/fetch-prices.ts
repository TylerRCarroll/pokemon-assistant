// A snapshot of TCGplayer prices for every card, from tcgcsv.com (a public daily mirror of TCGplayer's own price
// feed), plus the ECB's EUR→USD rate for converting Cardmarket prices. Writes data-src/tcg/prices.json.
// Run after fetch:tcg: npm run fetch:prices   (responses are cached for the day in node_modules/.cache/tcgcsv)
//
// The app fetches live prices (TCGplayer and Cardmarket, via TCGdex) for the cards you open; this snapshot is the
// instant, offline estimate behind deck costs and collection value. tcgcsv asks for polite use: one run is ~450
// requests, and its data only changes once a day.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { PriceSnapshot, SnapshotPrice } from '../src/tcg/prices';
import type { IndexRow, TcgIndex, TcgSet } from '../src/tcg/types';

const OUT = 'data-src/tcg/prices.json';
const CACHE = 'node_modules/.cache/tcgcsv';
const TCGCSV = 'https://tcgcsv.com/tcgplayer/3';
const HEADERS = { 'User-Agent': 'PokePlanner/0.1 (personal non-commercial project)' };
const today = new Date().toISOString().slice(0, 10);
const warnings: string[] = [];

async function getJson(url: string): Promise<unknown> {
  // cached per day: tcgcsv updates once a day, so a rerun the same day costs nothing
  const file = `${CACHE}/${today}-${createHash('sha1').update(url).digest('hex')}.json`;
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    // not cached today
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: HEADERS });
    if (res.ok) {
      const text = await res.text();
      await mkdir(CACHE, { recursive: true });
      await writeFile(file, text);
      return JSON.parse(text);
    }
    if (attempt >= 2 || res.status === 404) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

async function pooled<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

const group = z.object({ groupId: z.number(), name: z.string(), abbreviation: z.string().nullish(), publishedOn: z.string().nullish() });
const product = z.object({
  productId: z.number(),
  name: z.string(),
  extendedData: z.array(z.object({ name: z.string(), value: z.string() })).nullish(),
});
const price = z.object({
  productId: z.number(),
  lowPrice: z.number().nullish(),
  midPrice: z.number().nullish(),
  marketPrice: z.number().nullish(),
  subTypeName: z.string(),
});
const results = <T extends z.ZodTypeAny>(item: T) => z.object({ results: z.array(item) });

/** TCGplayer's printing names → our finishes */
const VARIANT: Record<string, keyof SnapshotPrice['v']> = {
  Normal: 'normal',
  Holofoil: 'holo',
  'Reverse Holofoil': 'reverse',
  '1st Edition': 'firstEdition',
  '1st Edition Normal': 'firstEdition',
  '1st Edition Holofoil': 'firstEdition',
  'Unlimited Holofoil': 'holo',
  Unlimited: 'normal',
};

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const normNo = (no: string) => no.toUpperCase().replace(/^([A-Z]*)0*(\d+)([A-Z]*)$/, '$1$2$3');
/** "SV03: Obsidian Flames" → "obsidianflames"; "SWSH11: Lost Origin Trainer Gallery" → "lostorigintrainergallery" */
const groupName = (name: string) => norm(name.replace(/^[A-Z0-9]+[a-z]?:\s*/, ''));

/** TCGplayer groups named unlike their TCGdex sets (trainer kits pair two decks with clashing numbers: skipped) */
const GROUP_SET: Record<string, string> = {
  'SWSH01: Sword & Shield Base Set': 'swsh1',
  'SWSH: Sword & Shield Promo Cards': 'swshp',
  'SM Base Set': 'sm1',
  'XY Promos': 'xyp',
  'Black and White Promos': 'bwp',
  'HGSS Promos': 'hgssp',
  'Diamond and Pearl Promos': 'dpp',
  'Nintendo Promos': 'np',
  'Best of Promos': 'bog',
  Rumble: 'ru1',
  "McDonald's 25th Anniversary Promos": '2021swsh',
};

function setsForGroup(g: z.infer<typeof group>, sets: TcgSet[]): TcgSet[] {
  const alias = GROUP_SET[g.name];
  if (alias) return sets.filter((s) => s.id === alias);
  // "McDonald's Promos 2019" is TCGdex's "McDonald's Collection 2019"; "SM - Team Up" is "Team Up"
  const renamed = g.name.replace(/^McDonald's Promos (\d{4})$/, "McDonald's Collection $1").replace(/^SM - /, '');
  if (renamed !== g.name) {
    const hit = sets.filter((s) => norm(s.name) === norm(renamed));
    if (hit.length) return hit;
  }
  const abbr = (g.abbreviation ?? '').toUpperCase();
  const byName = sets.filter((s) => norm(s.name) === groupName(g.name));
  if (byName.length) return byName;
  const byCode = sets.filter((s) => abbr && s.code?.split(':')[0].toUpperCase() === abbr);
  if (byCode.length === 1) return byCode;
  // several sets share the code (a set and its gallery): the gallery's cards have letter-prefixed numbers anyway
  return byCode;
}

async function main() {
  const sets = JSON.parse(await readFile('data-src/tcg/sets.json', 'utf8')) as TcgSet[];
  const index = JSON.parse(await readFile('data-src/tcg/index.json', 'utf8')) as TcgIndex;
  const bySet = new Map<string, IndexRow[]>();
  for (const r of index.cards) bySet.set(r.s, [...(bySet.get(r.s) ?? []), r]);

  const groups = results(group).parse(await getJson(`${TCGCSV}/groups`)).results;
  const cards: PriceSnapshot['cards'] = {};
  let unmatchedGroups = 0;
  let unmatchedCards = 0;

  await pooled(groups, 4, async (g) => {
    const targets = setsForGroup(g, sets);
    if (!targets.length) {
      unmatchedGroups++;
      return;
    }
    const [products, prices] = await Promise.all([
      getJson(`${TCGCSV}/${g.groupId}/products`).then((r) => results(product).parse(r).results),
      getJson(`${TCGCSV}/${g.groupId}/prices`).then((r) => results(price).parse(r).results),
    ]);
    const rows = targets.flatMap((s) => bySet.get(s.id) ?? []);
    const byProduct = new Map<number, IndexRow>();
    for (const p of products) {
      const number = p.extendedData?.find((e) => e.name === 'Number')?.value;
      if (!number) continue; // sealed products, code cards
      const no = normNo(number.split('/')[0].trim());
      const raw = p.name.replace(/\s*-\s*[\w/]+$/, '').replace(/\s*\(.*\)$/, '');
      const name = norm(raw);
      // the number must point at a card with the same name (some groups hold other products' cards with clashing
      // numbers); "Unit Energy GRW" / "Powerful C Energy" abbreviate, so a shared first word is enough
      const sameCard = (r: IndexRow) => {
        const n = norm(r.n);
        return n.includes(name) || name.includes(n) || norm(r.n.split(' ')[0]) === norm(raw.split(' ')[0]);
      };
      const hits = rows.filter((r) => normNo(r.no) === no && sameCard(r));
      const row = hits.find((r) => norm(r.n) === name) ?? hits[0];
      if (row) byProduct.set(p.productId, row);
      else unmatchedCards++;
    }
    for (const pr of prices) {
      const row = byProduct.get(pr.productId);
      const variant = VARIANT[pr.subTypeName];
      if (!row || !variant || pr.marketPrice == null) continue;
      const entry = (cards[row.i] ??= { p: pr.productId, v: {} });
      // a card can have more than one TCGplayer product (staff/stamped versions): keep the first, cheapest-looking one
      if (entry.v[variant] && entry.v[variant]![0] <= pr.marketPrice) continue;
      entry.v[variant] = [pr.marketPrice, pr.lowPrice ?? pr.marketPrice, pr.midPrice ?? pr.marketPrice];
    }
  });

  // ECB reference rate via frankfurter.app (free, no key)
  let usdPerEur = 1.08;
  try {
    const fx = z.object({ rates: z.object({ USD: z.number() }) }).parse(await getJson('https://api.frankfurter.app/latest?from=EUR&to=USD'));
    usdPerEur = fx.rates.USD;
  } catch (e) {
    warnings.push(`EUR→USD rate unavailable (${(e as Error).message}); using ${usdPerEur}`);
  }

  const snapshot: PriceSnapshot = { fetchedAt: today, source: 'tcgcsv.com (TCGplayer)', usdPerEur, cards };
  await writeFile(OUT, JSON.stringify(snapshot));
  const priced = Object.keys(cards).length;
  console.log(`${priced} of ${index.cards.length} cards priced; ${unmatchedGroups} TCGplayer groups and ${unmatchedCards} card products didn't match`);
  console.log(`EUR→USD ${usdPerEur}`);
  if (warnings.length) console.warn(warnings.join('\n'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
