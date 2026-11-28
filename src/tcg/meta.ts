// Popular decks: tournament decklists from Limitless (play.limitlesstcg.com) grouped by archetype, with how often
// each card shows up. Built by scripts/fetch-meta.ts into data-src/tcg/meta/<format>.json.
import type { DeckCard, DeckResolver } from './decklist';
import type { FormatId } from './formats';
import type { EnergyType, IndexRow } from './types';

/** One player's result as Limitless reports it */
export interface RawEntry {
  event: { id: string; name: string; date: string; players: number };
  placing: number | null;
  record: { wins: number; losses: number; ties: number };
  deck?: { id: string; name: string; icons?: string[] };
  decklist: Partial<Record<'pokemon' | 'trainer' | 'energy', { count: number; name: string; set?: string; number?: string }[]>>;
}

export interface MetaCard {
  id: string;
  name: string;
  c: IndexRow['c'];
  /** share of the archetype's lists that play it */
  inclusion: number;
  /** average copies, in lists that play it */
  avg: number;
  /** most common copy count */
  usual: number;
}

export interface MetaList {
  placing: number | null;
  players: number;
  event: string;
  eventId: string;
  date: string;
  record: { wins: number; losses: number; ties: number };
  cards: DeckCard[];
}

export interface Archetype {
  id: string;
  name: string;
  icons: string[];
  lists: number;
  share: number;
  wins: number;
  losses: number;
  ties: number;
  /** (wins + ties/2) / games */
  winRate: number;
  /** finishes in the top 8 (top 4 at events under 16 players) */
  topCuts: number;
  cards: MetaCard[];
  samples: MetaList[];
}

export interface MetaFile {
  format: FormatId;
  fetchedAt: string;
  from: string;
  to: string;
  events: number;
  lists: number;
  /** decklist lines that matched no card (all events together) */
  unmatched: number;
  archetypes: Archetype[];
  /** lists in archetypes too small to show */
  otherLists: number;
}

const topCut = (placing: number | null, players: number) => placing !== null && placing <= (players >= 16 ? 8 : 4);

/** An archetype for lists Limitless didn't label: GLC decks by their type, others by their most-played Pokémon */
function guessArchetype(cards: DeckCard[], rows: Map<string, IndexRow>, format: FormatId): { id: string; name: string; icons: string[] } {
  const pokemon = cards.flatMap((c) => {
    const r = rows.get(c.id);
    return r?.c === 'P' ? [{ r, count: c.count }] : [];
  });
  if (format === 'glc') {
    const types = new Map<EnergyType, number>();
    for (const { r, count } of pokemon) for (const t of r.t ?? []) types.set(t, (types.get(t) ?? 0) + count);
    const type = [...types].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Colorless';
    return { id: `glc-${type.toLowerCase()}`, name: `${type} box`, icons: [] };
  }
  const top = [...pokemon].sort((a, b) => b.count - a.count || (b.r.hp ?? 0) - (a.r.hp ?? 0))[0];
  const name = top?.r.n ?? 'Unknown';
  return { id: `x-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, icons: [] };
}

export function aggregateMeta(
  entries: RawEntry[],
  resolver: DeckResolver,
  rows: Map<string, IndexRow>,
  format: FormatId,
  opts: { fetchedAt: string; minLists?: number; samples?: number; minInclusion?: number },
): MetaFile {
  const { fetchedAt, minLists = 2, samples = 5, minInclusion = 0.1 } = opts;
  let unmatched = 0;
  type Resolved = { entry: RawEntry; cards: DeckCard[]; complete: boolean; arch: { id: string; name: string; icons: string[] } };
  const resolved: Resolved[] = [];
  for (const entry of entries) {
    const lines = (['pokemon', 'trainer', 'energy'] as const).flatMap((k) => entry.decklist[k] ?? []);
    if (!lines.length) continue;
    // a set and number only help when the number is one ("Fairy Energy TEU Y" goes by name)
    const text = lines.map((l) => `${l.count} ${l.name}${l.set && /\d/.test(l.number ?? '') ? ` ${l.set} ${l.number}` : ''}`).join('\n');
    const parsed = resolver.parse(text, format);
    unmatched += parsed.unmatched.length;
    const total = parsed.cards.reduce((n, c) => n + c.count, 0);
    const arch = entry.deck?.id ? { id: entry.deck.id, name: entry.deck.name, icons: entry.deck.icons ?? [] } : guessArchetype(parsed.cards, rows, format);
    resolved.push({ entry, cards: parsed.cards, complete: !parsed.unmatched.length && total === 60, arch });
  }

  const byArch = new Map<string, Resolved[]>();
  for (const r of resolved) byArch.set(r.arch.id, [...(byArch.get(r.arch.id) ?? []), r]);

  const archetypes: Archetype[] = [];
  let otherLists = 0;
  for (const [id, lists] of byArch) {
    if (lists.length < minLists) {
      otherLists += lists.length;
      continue;
    }
    const wins = lists.reduce((n, l) => n + l.entry.record.wins, 0);
    const losses = lists.reduce((n, l) => n + l.entry.record.losses, 0);
    const ties = lists.reduce((n, l) => n + l.entry.record.ties, 0);
    const games = wins + losses + ties;

    // card stats by name (prints vary between lists), shown with the most common print
    const stats = new Map<string, { counts: number[]; prints: Map<string, number> }>();
    for (const l of lists) {
      const perName = new Map<string, number>();
      for (const c of l.cards) {
        const name = rows.get(c.id)?.n;
        if (!name) continue;
        perName.set(name, (perName.get(name) ?? 0) + c.count);
        const s = stats.get(name) ?? { counts: [], prints: new Map() };
        s.prints.set(c.id, (s.prints.get(c.id) ?? 0) + 1);
        stats.set(name, s);
      }
      for (const [name, n] of perName) stats.get(name)!.counts.push(n);
    }
    const cards: MetaCard[] = [];
    for (const [name, s] of stats) {
      const inclusion = s.counts.length / lists.length;
      if (inclusion < minInclusion) continue;
      const tally = new Map<number, number>();
      for (const n of s.counts) tally.set(n, (tally.get(n) ?? 0) + 1);
      const usual = [...tally].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
      const print = [...s.prints].sort((a, b) => b[1] - a[1])[0][0];
      cards.push({
        id: print,
        name,
        c: rows.get(print)!.c,
        inclusion: Math.round(inclusion * 1000) / 1000,
        avg: Math.round((s.counts.reduce((a, b) => a + b, 0) / s.counts.length) * 100) / 100,
        usual,
      });
    }
    const order = { P: 0, T: 1, E: 2 };
    cards.sort((a, b) => order[a.c] - order[b.c] || b.inclusion - a.inclusion || b.avg - a.avg);

    // the best finishes, complete lists first, bigger events breaking ties
    const best = [...lists]
      .sort(
        (a, b) =>
          Number(b.complete) - Number(a.complete) ||
          (a.entry.placing ?? 1e9) - (b.entry.placing ?? 1e9) ||
          b.entry.event.players - a.entry.event.players,
      )
      .slice(0, samples)
      .map((l) => ({
        placing: l.entry.placing,
        players: l.entry.event.players,
        event: l.entry.event.name,
        eventId: l.entry.event.id,
        date: l.entry.event.date.slice(0, 10),
        record: l.entry.record,
        cards: l.cards,
      }));

    archetypes.push({
      id,
      name: lists[0].arch.name,
      icons: lists[0].arch.icons,
      lists: lists.length,
      share: Math.round((lists.length / resolved.length) * 10000) / 10000,
      wins,
      losses,
      ties,
      winRate: games ? Math.round(((wins + ties / 2) / games) * 1000) / 1000 : 0,
      topCuts: lists.filter((l) => topCut(l.entry.placing, l.entry.event.players)).length,
      cards,
      samples: best,
    });
  }
  archetypes.sort((a, b) => b.lists - a.lists || b.winRate - a.winRate);

  const dates = resolved.map((r) => r.entry.event.date.slice(0, 10)).sort();
  return {
    format,
    fetchedAt,
    from: dates[0] ?? fetchedAt,
    to: dates[dates.length - 1] ?? fetchedAt,
    events: new Set(resolved.map((r) => r.entry.event.id)).size,
    lists: resolved.length,
    unmatched,
    archetypes,
    otherLists,
  };
}
