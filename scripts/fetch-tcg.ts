// Fetches the English Pokémon TCG card pool from TCGdex (https://tcgdex.dev; free, no key) and writes:
//   data-src/tcg/sets.json          every set (newest first)
//   data-src/tcg/index.json         a compact row per card for search, always loaded by the TCG pages
//   data-src/tcg/cards/<set>.json   full card text, one lazy chunk per set
// Run: npm run fetch:tcg   (responses are cached in node_modules/.cache/tcgdex; --fresh refetches)
//
// TCG Pocket sets (series "tcgp") are left out: it's a different game with its own rules.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { BASIC_ENERGY, markInStandard, STANDARD } from '../src/tcg/formats';
import {
  FLAG_ACE_SPEC,
  FLAG_BANNED_EXPANDED,
  FLAG_BANNED_GLC,
  FLAG_EXPANDED,
  FLAG_PRESUMED,
  FLAG_RADIANT,
  FLAG_RULE_BOX,
  FLAG_STANDARD,
  type BannedCard,
  type IndexRow,
  type TcgBans,
  type TcgCard,
  type TcgIndex,
  type TcgSet,
} from '../src/tcg/types';

const OUT = 'data-src/tcg';
const CACHE = 'node_modules/.cache/tcgdex';
const FRESH = process.argv.includes('--fresh');
const API = 'https://api.tcgdex.net/v2';
const BULBAPEDIA = 'https://bulbapedia.bulbagarden.net/w/api.php';
const BAN_SOURCES = {
  expanded: 'https://bulbapedia.bulbagarden.net/wiki/Expanded_format_(TCG)#Banned_cards',
  glc: 'https://bulbapedia.bulbagarden.net/wiki/Category:Banned_cards_in_the_Gym_Leader_Challenge_format',
};
const HEADERS = { 'User-Agent': 'PokePlanner/0.1 (personal non-commercial project)', 'Content-Type': 'application/json' };
const SKIP_SERIES = new Set(['tcgp']);
const warnings: string[] = [];

/** Black & White's ACE SPECs are printed "ACE SPEC" but TCGdex rates them plain "Rare" */
const BW_ACE_SPECS = new Set([
  'Computer Search',
  'Crystal Edge',
  'Crystal Wall',
  'Dowsing Machine',
  'G Booster',
  'G Scope',
  'Gold Potion',
  'Life Dew',
  'Master Ball',
  'Rock Guard',
  'Scoop Up Cyclone',
  'Scramble Switch',
  'Victory Piece',
]);
/** Suffixes whose cards carry a Rule Box (more Prizes when Knocked Out, banned in GLC) */
// (TCGdex spells them ex, EX, GX, TAG TEAM-GX, V; VMAX/VSTAR/V-UNION only appear in the name)
const RULE_BOX = new Set(['ex', 'EX', 'GX', 'TAG TEAM-GX', 'V', 'VMAX', 'VSTAR', 'V-UNION']);

async function cached(key: string, load: () => Promise<string>): Promise<unknown> {
  const file = `${CACHE}/${createHash('sha1').update(key).digest('hex')}.json`;
  if (!FRESH) {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch {
      // not cached yet
    }
  }
  const text = await load();
  await mkdir(CACHE, { recursive: true });
  await writeFile(file, text);
  return JSON.parse(text);
}

async function request(url: string, init?: RequestInit): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...init, headers: HEADERS });
    if (res.ok) return res.text();
    if (attempt >= 2 || res.status === 404) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
}

const getJson = (path: string) => cached(path, () => request(`${API}/en${path}`));

/** Run `fn` over `items` a few at a time, to stay polite to TCGdex */
async function pooled<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

const legal = z.object({ standard: z.boolean().nullish(), expanded: z.boolean().nullish() }).nullish();
const setBrief = z.object({ id: z.string(), name: z.string() });
const setFull = z.object({
  id: z.string(),
  name: z.string(),
  releaseDate: z.string().nullish(),
  serie: z.object({ id: z.string(), name: z.string() }),
  abbreviation: z.object({ official: z.string().nullish() }).nullish(),
  cardCount: z.object({ total: z.number(), official: z.number() }),
  logo: z.string().nullish(),
  symbol: z.string().nullish(),
  legal,
  cards: z.array(z.object({ id: z.string() })).nullish(),
});
const typeMod = z.object({ type: z.string(), value: z.string().nullish() });
// REST gives numbers where GraphQL gives strings; old cards have holes (null entries, unnamed attacks)
const text = z.union([z.string(), z.number()]).nullish().transform((v) => (v === null || v === undefined ? undefined : String(v)));
const list = <T extends z.ZodTypeAny>(item: T) =>
  z.array(item.nullable()).nullish().transform((v) => v?.filter((x): x is NonNullable<z.infer<T>> => x !== null && x !== undefined));
const gqlCard = z.object({
  id: z.string(),
  localId: z.string(),
  name: z.string(),
  category: z.string(),
  image: z.string().nullish(),
  illustrator: z.string().nullish(),
  rarity: z.string().nullish(),
  hp: z.number().nullish(),
  types: list(z.string()),
  stage: z.string().nullish(),
  suffix: z.string().nullish(),
  evolveFrom: z.string().nullish(),
  trainerType: z.string().nullish(),
  energyType: z.string().nullish(),
  regulationMark: z.string().nullish(),
  retreat: z.number().nullish(),
  legal,
  attacks: list(z.object({ name: z.string().nullish(), cost: list(z.string()), damage: text, effect: z.string().nullish() })),
  abilities: list(z.object({ type: z.string().nullish(), name: z.string().nullish(), effect: z.string().nullish() })),
  weaknesses: list(typeMod),
  resistances: list(typeMod),
  effect: z.string().nullish(),
  variants: z
    .object({ normal: z.boolean().nullish(), reverse: z.boolean().nullish(), holo: z.boolean().nullish(), firstEdition: z.boolean().nullish() })
    .nullish(),
  set: z.object({ id: z.string() }),
});
type GqlCard = z.infer<typeof gqlCard>;

const CARD_FIELDS = `id localId name category image illustrator rarity hp types stage suffix evolveFrom trainerType energyType
  regulationMark retreat legal { standard expanded } attacks { name cost damage effect } abilities { type name effect }
  weaknesses { type value } resistances { type value } effect variants { normal reverse holo firstEdition } set { id }`;

async function setCards(setId: string, listed?: string[]): Promise<GqlCard[]> {
  // the id filter is a substring match ("sv1-" would also hit "csv1-"), so results are checked against the set
  const query = `{ cards(filters: {id: "${setId}-"}, pagination: {page: 1, itemsPerPage: 1000}) { ${CARD_FIELDS} } }`;
  const raw = (await cached(`gql:${query}`, () =>
    request(`${API}/graphql`, { method: 'POST', body: JSON.stringify({ query }) }),
  )) as { data?: { cards?: unknown[] }; errors?: { message: string }[] };
    const parse = (c: unknown, from: string) => {
    const parsed = gqlCard.safeParse(c);
    if (!parsed.success) warnings.push(`${from}: skipped a card that didn't parse (${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message})`);
    return parsed.success ? parsed.data : undefined;
  };
  const got = (raw.data?.cards ?? []).flatMap((c) => {
    const card = c ? parse(c, setId) : undefined;
    return card && card.set.id === setId ? [card] : [];
  });
  // GraphQL drops a whole card when an old one has a null where it wants a value; REST still has it.
  // Some sets' card ids don't start with the set id either ("rc" → "bw11-RC1"); the set's own list catches those.
  const have = new Set(got.map((c) => c.id));
  const missing = (listed ?? []).filter((id) => !have.has(id));
  const rest = await pooled(missing, 6, async (id) => {
    try {
      return parse(await getJson(`/cards/${encodeURIComponent(id)}`), id);
    } catch (e) {
      warnings.push(`${id}: ${(e as Error).message}`);
      return undefined;
    }
  });
  return [...got, ...rest.filter((c): c is GqlCard => !!c)];
}

const clean = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length))) as T;

function toCard(c: GqlCard, set: TcgSet): TcgCard {
  const category = c.category === 'Pokemon' || c.category === 'Trainer' || c.category === 'Energy' ? c.category : 'Trainer';
  if (category !== c.category) warnings.push(`${c.id}: unknown category "${c.category}"`);
  const suffix = c.suffix ?? undefined;
  // old Pokémon-EX/GX sometimes only say so in the name
  const nameSuffix = c.name.match(/\b(ex|EX|GX|V|VMAX|VSTAR|V-UNION)$/)?.[1];
  const ruleBox = category === 'Pokemon' && (RULE_BOX.has(suffix ?? '') || RULE_BOX.has(nameSuffix ?? ''));
  const aceSpec = /ACE SPEC/i.test(c.rarity ?? '') || (set.series === 'bw' && category === 'Trainer' && BW_ACE_SPECS.has(c.name));
  const radiant = category === 'Pokemon' && c.name.startsWith('Radiant ');
  return clean({
    id: c.id,
    set: set.id,
    number: c.localId,
    name: c.name,
    category,
    rarity: c.rarity ?? undefined,
    regulationMark: c.regulationMark ?? undefined,
    legal: { standard: !!c.legal?.standard, expanded: !!c.legal?.expanded },
    hasImage: c.image ? true : undefined,
    illustrator: c.illustrator ?? undefined,
    variants: {
      normal: !!c.variants?.normal,
      reverse: !!c.variants?.reverse,
      holo: !!c.variants?.holo,
      firstEdition: !!c.variants?.firstEdition,
    },
    hp: c.hp ?? undefined,
    types: (c.types ?? undefined) as TcgCard['types'],
    stage: c.stage ?? undefined,
    suffix,
    evolvesFrom: c.evolveFrom ?? undefined,
    attacks: c.attacks?.map((a) =>
      clean({ name: a.name ?? '', cost: (a.cost ?? []) as NonNullable<TcgCard['attacks']>[number]['cost'], damage: a.damage ?? undefined, effect: a.effect ?? undefined }),
    ),
    abilities: c.abilities?.map((a) => ({ type: a.type ?? 'Ability', name: a.name ?? '', effect: a.effect ?? '' })),
    weaknesses: c.weaknesses?.map((w) => ({ type: w.type as NonNullable<TcgCard['weaknesses']>[number]['type'], value: w.value ?? '' })),
    resistances: c.resistances?.map((w) => ({ type: w.type as NonNullable<TcgCard['resistances']>[number]['type'], value: w.value ?? '' })),
    retreat: c.retreat ?? undefined,
    trainerType: c.trainerType ?? undefined,
    energyType: category !== 'Energy' ? undefined : c.energyType === 'Special' ? 'Special' : c.energyType === 'Normal' || BASIC_ENERGY.test(c.name) ? 'Normal' : 'Special',
    effect: c.effect ?? undefined,
    ruleBox: ruleBox || undefined,
    aceSpec: aceSpec || undefined,
    radiant: radiant || undefined,
  });
}

function toRow(card: TcgCard): IndexRow {
  const f =
    (card.legal.standard ? FLAG_STANDARD : 0) |
    (card.legal.expanded ? FLAG_EXPANDED : 0) |
    (card.ruleBox ? FLAG_RULE_BOX : 0) |
    (card.aceSpec ? FLAG_ACE_SPEC : 0) |
    (card.radiant ? FLAG_RADIANT : 0) |
    (card.presumed ? FLAG_PRESUMED : 0) |
    (card.banned?.expanded ? FLAG_BANNED_EXPANDED : 0) |
    (card.banned?.glc ? FLAG_BANNED_GLC : 0);
  return clean({
    i: card.id,
    n: card.name,
    s: card.set,
    no: card.number,
    c: card.category[0] as IndexRow['c'],
    st: card.category === 'Pokemon' ? card.stage : card.category === 'Trainer' ? card.trainerType : card.energyType,
    t: card.types,
    hp: card.hp,
    rm: card.regulationMark,
    r: card.rarity,
    x: card.suffix,
    f,
    img: card.hasImage ? 1 : undefined,
  } as IndexRow);
}

/**
 * Standard: regulation mark H or later; Basic Energy always; and an older print of a Trainer or Energy is legal
 * when a same-name print with a legal mark exists (Pokémon don't get this). TCGdex's own flag is kept as well,
 * and the newest set, which has no marks in the data yet, is presumed legal.
 */
function applyStandard(cards: TcgCard[], sets: Map<string, TcgSet>) {
  const reprinted = new Set(cards.filter((c) => c.category !== 'Pokemon' && markInStandard(c.regulationMark)).map((c) => c.name));
  for (const c of cards) {
    const basic = c.category === 'Energy' && (c.energyType === 'Normal' || BASIC_ENERGY.test(c.name));
    const fresh = (sets.get(c.set)?.releaseDate ?? '') >= STANDARD.rotation && !c.regulationMark;
    const byRule = basic || markInStandard(c.regulationMark) || (c.category !== 'Pokemon' && reprinted.has(c.name));
    if (fresh && !byRule && !c.legal.standard) c.presumed = true;
    c.legal = { standard: byRule || fresh || c.legal.standard, expanded: c.legal.expanded || basic || fresh };
  }
}

async function wiki(params: Record<string, string>): Promise<unknown> {
  const url = `${BULBAPEDIA}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
  return cached(url, () => request(url));
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

/** "Name (Set 12)" titles and {{TCG ID|Set|Name|12}} templates → banned prints */
async function fetchBans(): Promise<Omit<TcgBans, 'checked' | 'source'>> {
  const page = (await wiki({ action: 'parse', page: 'Expanded_format_(TCG)', prop: 'wikitext' })) as { parse: { wikitext: string } };
  const text = page.parse.wikitext;
  const start = text.indexOf('==Banned cards==');
  const end = start < 0 ? -1 : text.indexOf('\n==', start + 16);
  const section = start < 0 ? '' : text.slice(start, end < 0 ? undefined : end);
  const expanded: BannedCard[] = [];
  for (const m of section.matchAll(/\{\{TCG ID\|([^|}]+)\|([^|}]+)\|([^|}]+)\}\}/g)) expanded.push({ set: m[1], name: m[2], number: m[3] });
  // cards with a symbol after the name are written as plain links: [[Shaymin-EX (Roaring Skies 77)|Shaymin]]{{EX}}
  for (const m of section.matchAll(/\[\[([^\]|(]+?) \(([^)\]]+?) (\w+)\)\|/g)) expanded.push({ name: m[1], set: m[2], number: m[3] });
  if (!expanded.length) warnings.push('Expanded banlist: nothing found on Bulbapedia (page layout changed?)');

  const cat = (await wiki({
    action: 'query',
    list: 'categorymembers',
    cmtitle: 'Category:Banned_cards_in_the_Gym_Leader_Challenge_format',
    cmlimit: '200',
  })) as { query: { categorymembers: { title: string }[] } };
  const glc = cat.query.categorymembers.flatMap((m) => {
    const t = m.title.match(/^(.+) \((.+) (\w+)\)$/);
    return t ? [{ name: t[1], set: t[2], number: t[3] }] : [];
  });
  if (!glc.length) warnings.push('GLC banlist: nothing found on Bulbapedia');
  return { expanded, glc };
}

/** A banned print bans every print of that card: same name for Trainers/Energy, same name and moves for Pokémon */
function applyBans(cards: TcgCard[], sets: TcgSet[], bans: Omit<TcgBans, 'checked' | 'source'>) {
  const setByName = new Map(sets.map((s) => [norm(s.name), s.id]));
  const byPrint = new Map(cards.map((c) => [`${c.set}|${c.number.replace(/^0+/, '')}`, c]));
  const signature = (c: TcgCard) =>
    c.category === 'Pokemon' ? `${norm(c.name)}|${[...(c.attacks ?? []), ...(c.abilities ?? [])].map((a) => norm(a.name)).join(',')}` : norm(c.name);
  for (const format of ['expanded', 'glc'] as const) {
    const sigs = new Set<string>();
    for (const b of bans[format]) {
      const setId = setByName.get(norm(b.set));
      const print = setId ? byPrint.get(`${setId}|${b.number.replace(/^0+/, '')}`) : undefined;
      if (print) {
        b.id = print.id;
        sigs.add(signature(print));
      } else {
        // the print isn't in the data (or the set name differs): fall back to banning the name
        warnings.push(`${format} ban: no print for ${b.name} (${b.set} ${b.number}); banning by name`);
        sigs.add(norm(b.name));
      }
    }
    for (const c of cards) if (sigs.has(signature(c))) c.banned = { ...c.banned, [format]: true };
  }
}

async function main() {
  const briefs = z.array(setBrief).parse(await getJson('/sets'));
  const fulls = await pooled(briefs, 6, async (b) => setFull.parse(await getJson(`/sets/${b.id}`)));
  const listed = new Map(fulls.map((s) => [s.id, s.cards?.map((c) => c.id) ?? []]));
  const sets: TcgSet[] = fulls
    .filter((s) => !SKIP_SERIES.has(s.serie.id))
    .map((s) =>
      clean({
        id: s.id,
        name: s.name,
        series: s.serie.id,
        seriesName: s.serie.name,
        releaseDate: s.releaseDate ?? '',
        code: s.abbreviation?.official ?? undefined,
        total: s.cardCount.total,
        official: s.cardCount.official,
        logo: s.logo ?? undefined,
        symbol: s.symbol ?? undefined,
        legal: { standard: !!s.legal?.standard, expanded: !!s.legal?.expanded },
      }),
    )
    .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate) || a.id.localeCompare(b.id));

  const bySet = await pooled(sets, 4, async (set) => {
    const cards = (await setCards(set.id, listed.get(set.id))).map((c) => toCard(c, set));
    if (cards.length < set.total) warnings.push(`${set.id}: ${cards.length} of ${set.total} cards`);
    return { set, cards };
  });

  const all = bySet.flatMap((b) => b.cards);
  applyStandard(all, new Map(sets.map((s) => [s.id, s])));
  // Bulbapedia turns away some hosts (GitHub's runners get a 403): then keep the last banlists we had
  let checked = new Date().toISOString().slice(0, 10);
  let bans: Omit<TcgBans, 'checked' | 'source'>;
  try {
    bans = await fetchBans();
  } catch (e) {
    const previous = JSON.parse(await readFile(`${OUT}/bans.json`, 'utf8')) as TcgBans;
    warnings.push(`banlists: Bulbapedia unavailable (${(e as Error).message.slice(-40)}); kept the ones checked ${previous.checked}`);
    checked = previous.checked;
    bans = { expanded: previous.expanded, glc: previous.glc };
  }
  applyBans(all, sets, bans);
  const banFile: TcgBans = { checked, source: BAN_SOURCES, ...bans };
  await mkdir(OUT, { recursive: true });
  await writeFile(`${OUT}/bans.json`, JSON.stringify(banFile, null, 1));

  await rm(`${OUT}/cards`, { recursive: true, force: true });
  await mkdir(`${OUT}/cards`, { recursive: true });
  const rows: IndexRow[] = [];
  const suffixes = new Map<string, number>();
  for (const { set, cards } of bySet) {
    if (!cards.length) continue;
    const numbered = cards.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
    await writeFile(`${OUT}/cards/${set.id}.json`, JSON.stringify(numbered));
    rows.push(...numbered.map(toRow));
    for (const c of numbered) if (c.suffix) suffixes.set(c.suffix, (suffixes.get(c.suffix) ?? 0) + 1);
  }
  const kept = sets.filter((s) => bySet.find((b) => b.set.id === s.id)?.cards.length);
  const index: TcgIndex = { fetchedAt: new Date().toISOString().slice(0, 10), cards: rows };
  await writeFile(`${OUT}/sets.json`, JSON.stringify(kept, null, 1));
  await writeFile(`${OUT}/index.json`, JSON.stringify(index));

  console.log(`${kept.length} sets, ${rows.length} cards`);
  console.log(`suffixes: ${[...suffixes].map(([s, n]) => `${s} ${n}`).join(', ')}`);
  console.log(`Standard ${rows.filter((r) => r.f & FLAG_STANDARD).length} (presumed ${rows.filter((r) => r.f & FLAG_PRESUMED).length}), Expanded ${rows.filter((r) => r.f & FLAG_EXPANDED).length}`);
  console.log(`banned: Expanded ${bans.expanded.length} cards -> ${rows.filter((r) => r.f & FLAG_BANNED_EXPANDED).length} prints, GLC ${bans.glc.length} -> ${rows.filter((r) => r.f & FLAG_BANNED_GLC).length}`);
  console.log(`no set code: ${kept.filter((s) => !s.code).map((s) => s.id).join(' ')}`);
  if (warnings.length) console.warn(`${warnings.length} warnings:\n  ${warnings.slice(0, 40).join('\n  ')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
