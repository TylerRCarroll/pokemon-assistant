// Popular decks from Limitless TCG (play.limitlesstcg.com): recent online tournaments' standings and decklists for
// Standard, Expanded and Gym Leader Challenge, grouped by archetype. Writes data-src/tcg/meta/<format>.json.
// Run after fetch:tcg: npm run fetch:meta   (finished tournaments are cached for good in node_modules/.cache/limitless)
//
// No key needed for tournament data. Without one Limitless allows 50 requests per 5 minutes, so this paces itself
// by the RateLimit header: a cold run (~100 requests) takes about ten minutes; later runs only fetch new events.
// Player names aren't kept, only placings, records and lists.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { DeckResolver } from '../src/tcg/decklist';
import type { FormatId } from '../src/tcg/formats';
import { aggregateMeta, type RawEntry } from '../src/tcg/meta';
import type { TcgIndex, TcgSet } from '../src/tcg/types';

const API = 'https://play.limitlesstcg.com/api';
const CACHE = 'node_modules/.cache/limitless';
const OUT = 'data-src/tcg/meta';
const HEADERS = { 'User-Agent': 'PokePlanner/0.1 (personal non-commercial project)' };
const DAY = 24 * 60 * 60 * 1000;

/** Which Limitless formats feed each of ours, how far back to look, and how many events to read */
const FORMATS: { id: FormatId; limitless: string[]; days: number; minPlayers: number; maxEvents: number }[] = [
  { id: 'standard', limitless: ['STANDARD'], days: 14, minPlayers: 16, maxEvents: 45 },
  // TCG Live's Expanded (Sun & Moon on) is the same card pool minus older sets
  { id: 'expanded', limitless: ['EXPANDED', 'SUMON'], days: 120, minPlayers: 8, maxEvents: 25 },
  { id: 'glc', limitless: ['GLC'], days: 120, minPlayers: 8, maxEvents: 25 },
];

let remaining: number | undefined;
let resetIn = 0;
let requests = 0;

async function request(url: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    if (remaining !== undefined && remaining <= 2) {
      console.log(`  rate limit: waiting ${resetIn + 2}s`);
      await new Promise((r) => setTimeout(r, (resetIn + 2) * 1000));
      remaining = undefined;
    }
    const res = await fetch(url, { headers: HEADERS });
    requests++;
    // RateLimit: "50-in-5min"; r=47; t=230
    const header = res.headers.get('ratelimit') ?? '';
    const r = header.match(/\br=(\d+)/);
    const t = header.match(/\bt=(\d+)/);
    if (r) remaining = Number(r[1]);
    if (t) resetIn = Number(t[1]);
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < 3) {
      remaining = 0;
      continue;
    }
    if (attempt >= 2 || res.status === 404) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function cached(key: string, keep: boolean, load: () => Promise<unknown>): Promise<unknown> {
  const file = `${CACHE}/${createHash('sha1').update(key).digest('hex')}.json`;
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    // not cached
  }
  const data = await load();
  if (keep) {
    await mkdir(CACHE, { recursive: true });
    await writeFile(file, JSON.stringify(data));
  }
  return data;
}

const tournament = z.object({ id: z.string(), name: z.string(), date: z.string(), format: z.string().nullish(), players: z.number() });
const card = z.object({ count: z.number(), name: z.string(), set: z.string().nullish(), number: z.union([z.string(), z.number()]).nullish() });
const standing = z.object({
  placing: z.number().nullish(),
  record: z.object({ wins: z.number(), losses: z.number(), ties: z.number() }).nullish(),
  // some events send an empty object for an unlabelled deck
  deck: z.object({ id: z.string().nullish(), name: z.string().nullish(), icons: z.array(z.string()).nullish() }).nullish(),
  decklist: z
    .object({ pokemon: z.array(card).nullish(), trainer: z.array(card).nullish(), energy: z.array(card).nullish() })
    .passthrough()
    .nullish(),
});

async function tournamentsFor(format: string, since: number, until: number) {
  const out: z.infer<typeof tournament>[] = [];
  for (let page = 1; page <= 10; page++) {
    const list = z.array(tournament).parse(await request(`${API}/tournaments?game=PTCG&format=${format}&limit=100&page=${page}`));
    out.push(...list.filter((t) => Date.parse(t.date) >= since && Date.parse(t.date) <= until));
    if (list.length < 100 || list.some((t) => Date.parse(t.date) < since)) break;
  }
  return out;
}

async function main() {
  const only = process.argv.slice(2);
  const sets = JSON.parse(await readFile('data-src/tcg/sets.json', 'utf8')) as TcgSet[];
  const index = JSON.parse(await readFile('data-src/tcg/index.json', 'utf8')) as TcgIndex;
  const rows = new Map(index.cards.map((r) => [r.i, r]));
  const resolver = new DeckResolver(index.cards, sets);
  const now = Date.now();
  // events from the last day may still be running
  const until = now - DAY;
  await mkdir(OUT, { recursive: true });

  for (const f of FORMATS.filter((f) => !only.length || only.includes(f.id))) {
    const since = now - f.days * DAY;
    const events = (await Promise.all(f.limitless.map((l) => tournamentsFor(l, since, until))))
      .flat()
      .filter((t) => t.players >= f.minPlayers)
      // biggest events first: more lists, and deeper fields
      .sort((a, b) => b.players - a.players)
      .slice(0, f.maxEvents);
    console.log(`${f.id}: ${events.length} events`);

    const entries: RawEntry[] = [];
    let withLists = 0;
    for (const t of events) {
      const raw = await cached(`standings:${t.id}`, true, () => request(`${API}/tournaments/${t.id}/standings`));
      const parsed = z.array(standing).safeParse(raw);
      if (!parsed.success) {
        console.warn(`  ${t.name}: standings didn't parse (${parsed.error.issues[0]?.message})`);
        continue;
      }
      const lists = parsed.data.filter((s) => s.decklist && (s.decklist.pokemon?.length || s.decklist.trainer?.length));
      if (lists.length) withLists++;
      for (const s of lists) {
        const section = (k: 'pokemon' | 'trainer' | 'energy') =>
          (s.decklist?.[k] ?? []).map((c) => ({ count: c.count, name: c.name, set: c.set ?? undefined, number: c.number != null ? String(c.number) : undefined }));
        entries.push({
          event: { id: t.id, name: t.name, date: t.date, players: t.players },
          placing: s.placing ?? null,
          record: s.record ?? { wins: 0, losses: 0, ties: 0 },
          // Limitless's catch-all "other" isn't an archetype: those lists get grouped by their own cards
          deck: s.deck?.id && s.deck.id !== 'other' ? { id: s.deck.id, name: s.deck.name ?? s.deck.id, icons: s.deck.icons ?? [] } : undefined,
          decklist: { pokemon: section('pokemon'), trainer: section('trainer'), energy: section('energy') },
        });
      }
    }

    const meta = aggregateMeta(entries, resolver, rows, f.id, { fetchedAt: new Date().toISOString().slice(0, 10) });
    await writeFile(`${OUT}/${f.id}.json`, JSON.stringify(meta));
    const top = meta.archetypes.slice(0, 6).map((a) => `${a.name} ${(a.share * 100).toFixed(1)}%`);
    console.log(`  ${withLists} events with decklists, ${meta.lists} lists, ${meta.archetypes.length} archetypes, ${meta.unmatched} unmatched lines`);
    console.log(`  top: ${top.join(', ')}`);
  }
  console.log(`${requests} requests to Limitless`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
