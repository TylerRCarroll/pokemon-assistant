// Turning TcgCard data into the simulator's SimCard, and the questions the rules ask about cards
import type { EnergyType, TcgCard } from '../types';
import { ENERGY_TYPES } from '../types';
import teraJson from '../../../data-src/tcg/tera.json';
import type { Db, GameState, SimCard, Slot, Uid, Unit } from './types';

const TERA = new Set((teraJson as { tera: string[] }).tera);

const SYMBOL: Record<string, EnergyType> = {
  G: 'Grass',
  R: 'Fire',
  W: 'Water',
  L: 'Lightning',
  P: 'Psychic',
  F: 'Fighting',
  D: 'Darkness',
  M: 'Metal',
  Y: 'Fairy',
  N: 'Dragon',
  C: 'Colorless',
};

/** "Basic Fire Energy", "Fire Energy" -> Fire */
function basicEnergyType(name: string): EnergyType | undefined {
  return ENERGY_TYPES.find((t) => name === `${t} Energy` || name === `Basic ${t} Energy`);
}

/**
 * What a Special Energy provides, from "provides {C} Energy", "provides ColorlessColorless Energy",
 * "provides every type of Energy". Unknown wording counts as one Colorless.
 */
export function specialProvides(effect = ''): Unit[] {
  if (/every type of Energy|Energy of every type/i.test(effect)) return ['Any'];
  const pair = /provides 2 in any combination of (\w+) Energy and (\w+) Energy/.exec(effect);
  if (pair) return [`${pair[1]}|${pair[2]}` as Unit, `${pair[1]}|${pair[2]}` as Unit];
  const m = /provides? ((?:\{[A-Z]\}|Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy|Dragon|Colorless|\s)+?) Energy/.exec(effect);
  if (!m) return ['Colorless'];
  const units: EnergyType[] = [];
  for (const t of m[1].matchAll(/\{([A-Z])\}|(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy|Dragon|Colorless)/g)) {
    const type = t[1] ? SYMBOL[t[1]] : (t[2] as EnergyType);
    if (type) units.push(type);
  }
  return units.length ? units : ['Colorless'];
}

function stageOf(c: TcgCard): SimCard['stage'] {
  if (c.stage === 'Basic' || c.stage === 'Stage1' || c.stage === 'Stage2') return c.stage;
  if (!c.stage && !c.evolvesFrom) return 'Basic';
  if (c.evolvesFrom) return c.stage === 'Stage2' ? 'Stage2' : 'Stage1';
  return 'Other';
}

function prizesOf(c: TcgCard): number {
  if (c.stage === 'VMAX' || c.stage === 'V-UNION') return 3;
  if (c.suffix === 'ex' && c.name.startsWith('Mega ')) return 3;
  return c.ruleBox ? 2 : 1;
}

export function simCard(c: TcgCard): SimCard {
  const base: SimCard = { id: c.id, name: c.name, category: c.category };
  if (c.category === 'Pokemon') {
    return {
      ...base,
      stage: stageOf(c),
      hp: c.hp ?? 10,
      types: c.types ?? ['Colorless'],
      evolvesFrom: c.evolvesFrom,
      attacks: c.attacks ?? [],
      abilities: c.abilities ?? [],
      weaknesses: c.weaknesses,
      resistances: c.resistances,
      retreat: c.retreat ?? 0,
      prizes: prizesOf(c),
      ruleBox: c.ruleBox,
      suffix: c.suffix ?? / (GX|EX|ex|V|VMAX|VSTAR|V-UNION)$/.exec(c.name)?.[1] ?? (c.stage === 'VMAX' || c.stage === 'VSTAR' ? c.stage : undefined),
      tera: TERA.has(c.id) || undefined,
    };
  }
  if (c.category === 'Trainer') {
    const t = c.trainerType;
    const trainerType = t === 'Item' || t === 'Supporter' || t === 'Stadium' || t === 'Tool' ? t : 'Other';
    return { ...base, trainerType, aceSpec: c.aceSpec, effect: c.effect };
  }
  const basic = c.energyType !== 'Special' ? basicEnergyType(c.name) : undefined;
  return basic
    ? { ...base, basicEnergy: true, provides: [basic] }
    : { ...base, basicEnergy: false, provides: specialProvides(c.effect), effect: c.effect, aceSpec: c.aceSpec };
}

export const cardOf = (s: GameState, db: Db, uid: Uid): SimCard => {
  const card = db[s.cards[uid]];
  if (!card) throw new Error(`Card ${s.cards[uid]} isn't in the simulator's card list`);
  return card;
};

/** The Pokémon a slot is: its top card */
export const top = (slot: Slot): Uid => slot.stack[slot.stack.length - 1];
export const pokemonOf = (s: GameState, db: Db, slot: Slot) => cardOf(s, db, top(slot));

export const isBasicPokemon = (c: SimCard) => c.category === 'Pokemon' && c.stage === 'Basic';

export function maxHp(s: GameState, db: Db, slot: Slot): number {
  return pokemonOf(s, db, slot).hp ?? 10;
}

/** Whether a unit of Energy counts as a type */
const fits = (u: Unit, t: EnergyType) => u === t || u === 'Any' || (u.includes('|') && u.split('|').includes(t));

/**
 * Whether these Energy units pay for a cost: each typed cost needs its own fitting unit (tried every way, since
 * "Any" and two-type units can go either way), then Colorless takes whatever's left.
 */
export function pays(units: Unit[], cost: EnergyType[] = []): boolean {
  if (units.length < cost.length) return false;
  const typed = cost.filter((t) => t !== 'Colorless');
  // plain units first, flexible ones last, so the search rarely backtracks
  const pool = [...units].sort((a, b) => flex(a) - flex(b));
  const used = pool.map(() => false);
  const assign = (i: number): boolean => {
    if (i === typed.length) return true;
    for (let k = 0; k < pool.length; k++) {
      if (used[k] || !fits(pool[k], typed[i])) continue;
      used[k] = true;
      if (assign(i + 1)) return true;
      used[k] = false;
    }
    return false;
  };
  return assign(0);
}
const flex = (u: Unit) => (u === 'Any' ? 2 : u.includes('|') ? 1 : 0);

/** Energy cards to discard to pay a retreat cost, keeping what the Pokémon's attacks need where possible */
/** `units`: how much Energy each attached card provides in play right now (see providesOf); by default its printed amount */
export function retreatEnergy(s: GameState, db: Db, slot: Slot, cost: number, units = (uid: Uid) => (cardOf(s, db, uid).provides ?? ['Colorless']).length): Uid[] | undefined {
  if (cost <= 0) return [];
  const needed = new Set((pokemonOf(s, db, slot).attacks ?? []).flatMap((a) => a.cost ?? []));
  // cheapest to lose first: types no attack needs, then basic Energy, then the rest
  const order = [...slot.energy].sort((a, b) => keep(a) - keep(b));
  function keep(uid: Uid): number {
    const c = cardOf(s, db, uid);
    const useful = (c.provides ?? []).some((t) => t !== 'Colorless' && [...needed].some((n) => fits(t, n)));
    return (useful ? 2 : 0) + (c.basicEnergy ? 0 : 1);
  }
  const out: Uid[] = [];
  let paid = 0;
  for (const uid of order) {
    if (paid >= cost) break;
    const n = units(uid);
    if (!n) continue;
    out.push(uid);
    paid += n;
  }
  return paid >= cost ? out : undefined;
}

/** Build the simulator's card list from full card data */
export function buildDb(cards: Iterable<TcgCard>): Db {
  const db: Db = {};
  for (const c of cards) db[c.id] = simCard(c);
  return db;
}
