// Deck suggestions: how a deck compares to its archetype's tournament lists, which roles it's short on, and
// same-role replacements for cards that are illegal, unowned or expensive. The TCG counterpart of
// src/lib/teamAdvice.ts: plain-language reasons, ranked options, one-tap fixes.
import type { DeckEntry } from './deck';
import { normName } from './decklist';
import { isBasicEnergy, isBasicPokemon } from './deck';
import type { FormatId } from './formats';
import type { Archetype, MetaFile } from './meta';
import { ROLE_LABEL, rolesOf, type Role } from './roles';
import { legalIn } from './rows';
import type { IndexRow, TcgCard } from './types';

export interface PoolCard {
  row: IndexRow;
  card: TcgCard;
}

export interface AdviceInput {
  entries: DeckEntry[];
  format: FormatId;
  meta?: MetaFile;
  /** cards replacements and fills may suggest (the format's tournament cards, plus what you own) */
  pool: PoolCard[];
  /** copies you own of a card by name (Pokémon by name too: close enough for ranking) */
  owned?: (name: string) => number;
  /** price of one copy, USD */
  price?: (id: string) => number | undefined;
  /** compare against this archetype instead of the closest one */
  archetypeId?: string;
}

export interface ArchetypeMatch {
  arch: Archetype;
  /** 0–1: how much of the archetype's usual list the deck shares */
  similarity: number;
}

export type CompareKind = 'missing' | 'fewer' | 'more' | 'unusual';

export interface CompareItem {
  kind: CompareKind;
  name: string;
  /** the print to add, for missing and fewer */
  id: string;
  have: number;
  usual: number;
  inclusion: number;
  text: string;
}

export interface Option {
  row: IndexRow;
  /** why it's a good fit, shortest first */
  reasons: string[];
  owned: number;
  price?: number;
  popularity: number;
  score: number;
}

export interface Replacement {
  out: DeckEntry;
  why: string;
  options: Option[];
}

export interface Fill {
  role: Role;
  have: number;
  want: number;
  text: string;
  options: Option[];
}

export interface Advice {
  match?: ArchetypeMatch;
  /** the closest few, for picking another */
  candidates: ArchetypeMatch[];
  compare: CompareItem[];
  fills: Fill[];
  replacements: Replacement[];
}

/** Cards are compared by loose name: "Basic Fire Energy" and "Fire Energy" are the same card */
const key = normName;

const nameCounts = (entries: DeckEntry[]) => {
  const m = new Map<string, number>();
  for (const e of entries) m.set(key(e.row.n), (m.get(key(e.row.n)) ?? 0) + e.count);
  return m;
};

/** Similarity to an archetype: the inclusion-weighted share of its cards the deck plays (Pokémon count double) */
function similarity(deck: Map<string, number>, arch: Archetype): number {
  let total = 0;
  let shared = 0;
  for (const c of arch.cards) {
    if (c.inclusion < 0.25) continue;
    const w = c.inclusion * (c.c === 'P' ? 2 : 1);
    total += w;
    if (deck.has(key(c.name))) shared += w;
  }
  return total ? shared / total : 0;
}

export function matchArchetypes(entries: DeckEntry[], meta: MetaFile): ArchetypeMatch[] {
  const deck = nameCounts(entries);
  return meta.archetypes
    .map((arch) => ({ arch, similarity: Math.round(similarity(deck, arch) * 100) / 100 }))
    .filter((m) => m.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity || b.arch.lists - a.arch.lists);
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The deck against its archetype's lists: core cards it lacks or plays fewer of, and cards those lists rarely play */
export function compareToArchetype(entries: DeckEntry[], arch: Archetype): CompareItem[] {
  const deck = nameCounts(entries);
  const items: CompareItem[] = [];
  for (const c of arch.cards) {
    const have = deck.get(key(c.name)) ?? 0;
    if (c.inclusion >= 0.6 && have === 0) {
      items.push({ kind: 'missing', name: c.name, id: c.id, have, usual: c.usual, inclusion: c.inclusion, text: `${pct(c.inclusion)} of lists play ${c.name} (usually ${c.usual}); you have none.` });
    } else if (c.inclusion >= 0.6 && have < c.usual) {
      items.push({ kind: 'fewer', name: c.name, id: c.id, have, usual: c.usual, inclusion: c.inclusion, text: `Most lists play ${c.usual} ${c.name}; you have ${have}.` });
    } else if (have > c.usual + 1 && c.inclusion >= 0.25) {
      items.push({ kind: 'more', name: c.name, id: c.id, have, usual: c.usual, inclusion: c.inclusion, text: `You play ${have} ${c.name}; lists that play it usually run ${c.usual}.` });
    }
  }
  const known = new Set(arch.cards.map((c) => key(c.name)));
  for (const e of entries) {
    if (isBasicEnergy(e.row) || known.has(key(e.row.n))) continue;
    if (items.some((i) => i.kind === 'unusual' && i.name === e.row.n)) continue;
    items.push({
      kind: 'unusual',
      name: e.row.n,
      id: e.row.i,
      have: deck.get(key(e.row.n)) ?? e.count,
      usual: 0,
      inclusion: 0,
      text: `Under 10% of ${arch.name} lists play ${e.row.n}. Fine as a personal choice, but it’s a slot to check.`,
    });
  }
  const order: Record<CompareKind, number> = { missing: 0, fewer: 1, more: 2, unusual: 3 };
  return items.sort((a, b) => order[a.kind] - order[b.kind] || b.inclusion - a.inclusion);
}

/** How much of the format's lists play each card name: Σ archetype share × inclusion */
export function popularity(meta: MetaFile | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of meta?.archetypes ?? []) for (const c of a.cards) m.set(key(c.name), (m.get(key(c.name)) ?? 0) + a.share * c.inclusion);
  return m;
}

/** The roles that matter for swapping (attacker/support are too broad to match on) */
const KEY_ROLES: Role[] = ['draw', 'pokemonSearch', 'trainerSearch', 'energySearch', 'switch', 'gust', 'recovery', 'energyAccel', 'disruption', 'healing'];
const keyRoles = (card: TcgCard) => rolesOf(card).filter((r) => KEY_ROLES.includes(r));

function rank(input: AdviceInput, candidates: PoolCard[], pop: Map<string, number>, wanted: Role[], archPop?: Map<string, number>): Option[] {
  const { owned, price } = input;
  const out: Option[] = [];
  for (const { row, card } of candidates) {
    const roles = keyRoles(card);
    const shared = wanted.filter((r) => roles.includes(r));
    if (wanted.length && !shared.length) continue;
    const have = owned?.(row.n) ?? 0;
    const cost = price?.(row.i);
    const p = Math.max(pop.get(key(row.n)) ?? 0, archPop?.get(key(row.n)) ?? 0);
    const reasons = [
      shared.length ? shared.map((r) => ROLE_LABEL[r]).join(' + ') : undefined,
      have ? `you own ${have}` : undefined,
      p >= 0.01 ? `in ${pct(p)} of lists` : undefined,
      cost !== undefined ? `≈ $${cost.toFixed(2)}` : undefined,
    ].filter((x): x is string => !!x);
    // owned beats popular beats cheap; matching more of the wanted roles helps a little
    const score = (have ? 3 : 0) + p * 4 + shared.length * 0.5 - Math.min(cost ?? 1, 50) / 25;
    out.push({ row, reasons, owned: have, price: cost, popularity: p, score });
  }
  // one print per name, the best-scoring
  const best = new Map<string, Option>();
  for (const o of out) if (!best.has(key(o.row.n)) || best.get(key(o.row.n))!.score < o.score) best.set(key(o.row.n), o);
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 4);
}

/** Rules of thumb for how many cards of each role a 60-card deck wants */
const ROLE_TARGETS: { role: Role; want: number; supporterOnly?: boolean; text: (have: number, want: number) => string }[] = [
  { role: 'draw', want: 8, text: (h, w) => `${h} draw cards; most decks play ${w} or more so they don’t run out of things to do.` },
  { role: 'pokemonSearch', want: 6, text: (h, w) => `${h} Pokémon search cards; ${w} or more finds your attackers reliably.` },
  { role: 'switch', want: 2, text: (h) => `${h ? `Only ${h}` : 'No'} switching cards: a stuck or Paralyzed Active has to pay its full Retreat Cost.` },
  { role: 'gust', want: 2, text: (h) => `${h ? `Only ${h}` : 'No'} gust cards to pull up your opponent’s Benched Pokémon.` },
];

export function advise(input: AdviceInput): Advice {
  const { entries, format, meta, pool, owned, price, archetypeId } = input;
  const candidates = meta ? matchArchetypes(entries, meta).slice(0, 5) : [];
  const forced = archetypeId ? meta?.archetypes.find((a) => a.id === archetypeId) : undefined;
  const match = forced
    ? { arch: forced, similarity: matchArchetypes(entries, { ...meta!, archetypes: [forced] })[0]?.similarity ?? 0 }
    : candidates[0] && candidates[0].similarity >= 0.35
      ? candidates[0]
      : undefined;
  const compare = match ? compareToArchetype(entries, match.arch) : [];
  const pop = popularity(meta);
  const archPop = match ? new Map(match.arch.cards.map((c) => [key(c.name), c.inclusion])) : undefined;
  const inDeck = new Set(entries.map((e) => key(e.row.n)));
  const legalPool = pool.filter((p) => legalIn(p.row, format) && !inDeck.has(key(p.row.n)));

  // roles the deck is short on
  const fills: Fill[] = [];
  const size = entries.reduce((n, e) => n + e.count, 0);
  if (size >= 40) {
    for (const t of ROLE_TARGETS) {
      const have = entries.reduce((n, e) => n + (e.card && rolesOf(e.card).includes(t.role) && (t.role !== 'draw' || e.row.c === 'P' || e.row.st === 'Supporter') ? e.count : 0), 0);
      if (have >= t.want) continue;
      const options = rank(input, legalPool.filter((p) => p.row.c === 'T'), pop, [t.role], archPop);
      if (options.length) fills.push({ role: t.role, have, want: t.want, text: t.text(have, t.want), options });
    }
  }

  // cards worth replacing: illegal here, not owned (when tracking a collection), or pricey for what they do
  const replacements: Replacement[] = [];
  for (const e of entries) {
    if (isBasicEnergy(e.row) || !e.card) continue;
    const roles = keyRoles(e.card);
    const legal = legalIn(e.row, format);
    const have = owned?.(e.row.n);
    const cost = price?.(e.row.i);
    const why = !legal
      ? 'not legal in this format'
      : have !== undefined && have < e.count && e.row.c === 'T'
        ? have
          ? `you own ${have} of ${e.count}`
          : 'you don’t own it'
        : cost !== undefined && cost >= 10 && e.row.c === 'T'
          ? `≈ $${cost.toFixed(2)} a copy`
          : undefined;
    if (!why) continue;
    // Pokémon define the deck: only replace an illegal one, with a legal Pokémon of the same name
    const options =
      e.row.c === 'P'
        ? rank(input, pool.filter((p) => key(p.row.n) === key(e.row.n) && p.row.c === 'P' && legalIn(p.row, format)), pop, [], archPop)
        : rank(
            input,
            legalPool.filter((p) => p.row.c === e.row.c && p.row.st === e.row.st),
            pop,
            roles,
            archPop,
          ).filter((o) => !(why.startsWith('≈') && (o.price ?? 0) >= (cost ?? 0)));
    if (options.length) replacements.push({ out: e, why, options });
  }

  return { match, candidates, compare, fills, replacements };
}

/** For the UI: a deck has enough Basics and the start of a list before advice is worth showing */
export const adviceReady = (entries: DeckEntry[]) => entries.some((e) => isBasicPokemon(e.row)) && entries.reduce((n, e) => n + e.count, 0) >= 20;
