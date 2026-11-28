// Deck checks: the format's rules (errors) and the shape of the deck (warnings and rules of thumb).
import { illegalReason, isAceSpec, isPresumed, isRadiant, prizeCount } from './rows';
import { allPrized, mulliganChance, openingChance } from './consistency';
import { formatInfo, type FormatId } from './formats';
import { rolesOf, type Role } from './roles';
import type { EnergyType, IndexRow, TcgCard } from './types';

export interface DeckEntry {
  row: IndexRow;
  count: number;
  /** full card text, when loaded (needed for roles, evolution lines and Energy checks) */
  card?: TcgCard;
}

export interface DeckIssue {
  level: 'error' | 'warning' | 'info';
  text: string;
  /** the cards it's about, to highlight in the list */
  ids?: string[];
  /** a rules guide topic that explains it */
  topic?: string;
}

export const isBasicPokemon = (r: IndexRow) => r.c === 'P' && (r.st === 'Basic' || r.st === 'Baby');
export const isBasicEnergy = (r: IndexRow) => r.c === 'E' && r.st === 'Normal';
const total = (entries: DeckEntry[], pick: (e: DeckEntry) => boolean = () => true) =>
  entries.reduce((n, e) => n + (pick(e) ? e.count : 0), 0);

/** The format's deck-building rules. Errors mean the deck can't be played in that format. */
export function validateDeck(entries: DeckEntry[], format: FormatId): DeckIssue[] {
  const issues: DeckIssue[] = [];
  const info = formatInfo(format);
  const size = total(entries);
  if (size !== 60) {
    issues.push({ level: 'error', text: `${size} cards: a deck needs exactly 60 (${size < 60 ? `${60 - size} to add` : `${size - 60} to cut`}).`, topic: 'deck-building' });
  }
  if (size && !entries.some((e) => isBasicPokemon(e.row))) {
    issues.push({ level: 'error', text: 'No Basic Pokémon, so you could never start a game.', topic: 'setup' });
  }

  // copy limits are by name, across prints
  const byName = new Map<string, DeckEntry[]>();
  for (const e of entries) if (!isBasicEnergy(e.row)) byName.set(e.row.n, [...(byName.get(e.row.n) ?? []), e]);
  for (const [name, list] of byName) {
    const n = total(list);
    if (n > info.maxCopies) {
      issues.push({
        level: 'error',
        text:
          info.maxCopies === 1
            ? `${n} copies of ${name}: ${info.name} allows one of each card.`
            : `${n} copies of ${name}: at most ${info.maxCopies} of a name${list.length > 1 ? ' (its prints count together)' : ''}.`,
        ids: list.map((e) => e.row.i),
        topic: 'deck-building',
      });
    }
  }

  const aces = entries.filter((e) => isAceSpec(e.row));
  if (format !== 'glc' && total(aces) > 1) {
    issues.push({ level: 'error', text: `${total(aces)} ACE SPEC cards: only one is allowed in a deck.`, ids: aces.map((e) => e.row.i), topic: 'trainers' });
  }
  const radiants = entries.filter((e) => isRadiant(e.row));
  if (total(radiants) > 1) {
    issues.push({ level: 'error', text: `${total(radiants)} Radiant Pokémon: only one is allowed in a deck.`, ids: radiants.map((e) => e.row.i), topic: 'rule-box' });
  }

  // cards the format doesn't allow, grouped by reason
  const reasons = new Map<string, DeckEntry[]>();
  for (const e of entries) {
    const why = illegalReason(e.row, format);
    if (why) reasons.set(why, [...(reasons.get(why) ?? []), e]);
  }
  for (const [why, list] of reasons) {
    const names = [...new Set(list.map((e) => e.row.n))];
    issues.push({ level: 'error', text: `${why}: ${names.join(', ')}.`, ids: list.map((e) => e.row.i), topic: 'deck-building' });
  }

  if (format === 'glc') {
    const pokemon = entries.filter((e) => e.row.c === 'P');
    let common: Set<EnergyType> | undefined;
    for (const e of pokemon) {
      const types = new Set(e.row.t ?? []);
      common = common ? new Set([...common].filter((t) => types.has(t))) : types;
    }
    if (pokemon.length && common && !common.size) {
      const all = [...new Set(pokemon.flatMap((e) => e.row.t ?? []))];
      issues.push({ level: 'error', text: `GLC decks use one Pokémon type; this one has ${all.join(', ')}.`, topic: 'deck-building' });
    }
  }

  if (format === 'standard') {
    const presumed = entries.filter((e) => isPresumed(e.row));
    if (presumed.length) {
      issues.push({
        level: 'info',
        text: `Counted as Standard legal because they're from the newest set (no regulation marks in the data yet): ${[...new Set(presumed.map((e) => e.row.n))].join(', ')}.`,
        ids: presumed.map((e) => e.row.i),
      });
    }
  }
  return issues;
}

export interface DeckAnalysis {
  total: number;
  pokemon: number;
  trainers: number;
  energy: number;
  basics: number;
  trainerTypes: Record<string, number>;
  /** copies per role (a card with two roles counts for both) */
  roles: Partial<Record<Role, number>>;
  /** which cards fill each role */
  roleCards: Partial<Record<Role, string[]>>;
  basicEnergy: Partial<Record<EnergyType, number>>;
  specialEnergy: number;
  /** Pokémon by how many Prizes they give up */
  prizeLiability: { one: number; two: number; three: number };
  /** copies of Pokémon weak to each type */
  weaknesses: Partial<Record<EnergyType, number>>;
  odds: {
    mulligan: number;
    /** a kept opening hand has a draw card (draw Supporter or draw Ability Pokémon) */
    openingDraw: number;
    /** at least one Pokémon search card in a kept opening hand */
    openingSearch: number;
    /** chance all copies of a card are prized, by copy count */
    prized: Record<number, number>;
  };
  issues: DeckIssue[];
}

const ROLE_ORDER: Role[] = ['draw', 'pokemonSearch', 'trainerSearch', 'energySearch', 'switch', 'gust', 'recovery', 'energyAccel', 'disruption', 'healing', 'attacker', 'support', 'stadium', 'tool'];

/** The deck's shape, plus warnings drawn from common deck-building rules of thumb */
export function analyzeDeck(entries: DeckEntry[]): DeckAnalysis {
  const issues: DeckIssue[] = [];
  const pokemon = entries.filter((e) => e.row.c === 'P');
  const trainers = entries.filter((e) => e.row.c === 'T');
  const energy = entries.filter((e) => e.row.c === 'E');
  const basics = total(entries, (e) => isBasicPokemon(e.row));

  const trainerTypes: Record<string, number> = {};
  for (const e of trainers) trainerTypes[e.row.st ?? 'Other'] = (trainerTypes[e.row.st ?? 'Other'] ?? 0) + e.count;

  const roles: DeckAnalysis['roles'] = {};
  const roleCards: DeckAnalysis['roleCards'] = {};
  for (const e of entries) {
    if (!e.card) continue;
    for (const r of rolesOf(e.card)) {
      roles[r] = (roles[r] ?? 0) + e.count;
      roleCards[r] = [...(roleCards[r] ?? []), e.row.i];
    }
  }

  const basicEnergy: DeckAnalysis['basicEnergy'] = {};
  for (const e of energy) {
    if (!isBasicEnergy(e.row)) continue;
    const type = (e.card?.types?.[0] ?? e.row.n.replace(/^Basic /, '').replace(/ Energy$/, '')) as EnergyType;
    basicEnergy[type] = (basicEnergy[type] ?? 0) + e.count;
  }
  const specialEnergy = total(energy, (e) => !isBasicEnergy(e.row));

  const prizeLiability = { one: 0, two: 0, three: 0 };
  const weaknesses: DeckAnalysis['weaknesses'] = {};
  for (const e of pokemon) {
    const prizes = prizeCount(e.card ?? { category: 'Pokemon', name: e.row.n, ruleBox: (e.row.f & 4) !== 0, suffix: e.row.x }) ?? 1;
    prizeLiability[prizes >= 3 ? 'three' : prizes === 2 ? 'two' : 'one'] += e.count;
    for (const w of e.card?.weaknesses ?? []) weaknesses[w.type] = (weaknesses[w.type] ?? 0) + e.count;
  }

  // evolution lines: every Stage 1 / Stage 2 needs what it evolves from (Rare Candy can stand in for a Stage 1)
  const names = new Set(entries.map((e) => e.row.n));
  const rareCandy = names.has('Rare Candy');
  for (const e of pokemon) {
    const from = e.card?.evolvesFrom;
    if (!from || names.has(from)) continue;
    if (e.row.st === 'Stage2' && rareCandy) {
      issues.push({ level: 'info', text: `No ${from} for ${e.row.n}: it can only come out with Rare Candy, on the Basic it evolves from.`, ids: [e.row.i], topic: 'evolution' });
    } else {
      issues.push({ level: 'warning', text: `${e.row.n} evolves from ${from}, which isn't in the deck.`, ids: [e.row.i], topic: 'evolution' });
    }
  }

  // Energy: types the attacks need that nothing in the deck provides
  const provided = new Set(Object.keys(basicEnergy));
  if (!specialEnergy) {
    const missing = new Map<string, string[]>();
    for (const e of pokemon) {
      for (const a of e.card?.attacks ?? []) {
        for (const t of a.cost ?? []) {
          if (t !== 'Colorless' && !provided.has(t)) missing.set(t, [...new Set([...(missing.get(t) ?? []), e.row.n])]);
        }
      }
    }
    for (const [t, who] of missing) {
      issues.push({ level: 'warning', text: `No ${t} Energy, but ${who.join(', ')} ${who.length === 1 ? 'has' : 'have'} attacks that need it.`, topic: 'energy' });
    }
  }

  const size = total(entries);
  const draw = total(entries, (e) => !!e.card && rolesOf(e.card).includes('draw') && (e.row.c === 'P' || e.row.st === 'Supporter'));
  const search = total(entries, (e) => e.row.c === 'T' && !!e.card && rolesOf(e.card).includes('pokemonSearch'));
  const mulligan = mulliganChance(basics);

  if (size >= 40) {
    // tournament lists often run ~10 Basics (about 26% mulligans) and lean on search; warn past that
    if (basics && mulligan >= 0.3) {
      let enough = basics;
      while (enough < 60 && mulliganChance(enough) >= 0.15) enough++;
      issues.push({
        level: 'warning',
        text: `${basics} Basic Pokémon: ${Math.round(mulligan * 100)}% of opening hands are mulligans. Most decks run 10 or more; ${enough} would get it under 15%.`,
        topic: 'setup',
      });
    }
    if (draw < 6) issues.push({ level: 'warning', text: `Only ${draw} draw cards. Most decks play 8 or more (draw Supporters, draw Abilities).`, topic: 'trainers' });
    if (search < 4) issues.push({ level: 'warning', text: `Only ${search} Pokémon search Items. Most decks play 6 or more to find their attackers.`, topic: 'trainers' });
    if (!roles.switch) issues.push({ level: 'info', text: 'No switching cards: a Paralyzed or stuck Active Pokémon has to pay its full Retreat Cost.', topic: 'retreat' });
    if (!roles.gust) issues.push({ level: 'info', text: 'No gust effects (Boss’s Orders and similar), so you can’t reach your opponent’s Bench.', topic: 'retreat' });
    const energyCount = total(energy);
    if (energyCount < 6) issues.push({ level: 'warning', text: `${energyCount} Energy is very few, unless the deck barely needs any.`, topic: 'energy' });
    if (energyCount > 16) issues.push({ level: 'warning', text: `${energyCount} Energy is a lot: most decks play 8–14.`, topic: 'energy' });
    if (!roles.attacker && pokemon.length) issues.push({ level: 'warning', text: 'No Pokémon with a real attack (60+ damage).', topic: 'attacking' });
  }

  const sortedRoles = Object.fromEntries(ROLE_ORDER.filter((r) => roles[r]).map((r) => [r, roles[r]])) as DeckAnalysis['roles'];
  return {
    total: size,
    pokemon: total(pokemon),
    trainers: total(trainers),
    energy: total(energy),
    basics,
    trainerTypes,
    roles: sortedRoles,
    roleCards,
    basicEnergy,
    specialEnergy,
    prizeLiability,
    weaknesses,
    odds: {
      mulligan,
      openingDraw: openingChance(draw, basics),
      openingSearch: openingChance(search, basics),
      prized: { 1: allPrized(1), 2: allPrized(2), 3: allPrized(3), 4: allPrized(4) },
    },
    issues,
  };
}
