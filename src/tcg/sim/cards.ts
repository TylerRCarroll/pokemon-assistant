// Turning TcgCard data into the simulator's SimCard, and the questions the rules ask about cards
import type { EnergyType, TcgCard } from '../types';
import { ENERGY_TYPES } from '../types';
import type { Db, GameState, SimCard, Slot, Uid } from './types';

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
export function specialProvides(effect = ''): (EnergyType | 'Any')[] {
  if (/every type of Energy|Energy of every type/i.test(effect)) return ['Any'];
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

/** The Energy units attached to a Pokémon */
export function energyUnits(s: GameState, db: Db, slot: Slot): (EnergyType | 'Any')[] {
  return slot.energy.flatMap((e) => cardOf(s, db, e).provides ?? ['Colorless']);
}

/** Whether these Energy units pay for a cost: typed costs first, then Colorless from whatever's left */
export function pays(units: (EnergyType | 'Any')[], cost: EnergyType[] = []): boolean {
  if (units.length < cost.length) return false;
  const have = new Map<string, number>();
  for (const u of units) have.set(u, (have.get(u) ?? 0) + 1);
  let any = have.get('Any') ?? 0;
  for (const t of cost) {
    if (t === 'Colorless') continue;
    const n = have.get(t) ?? 0;
    if (n > 0) have.set(t, n - 1);
    else if (any > 0) any--;
    else return false;
  }
  return true;
}

/** Energy cards to discard to pay a retreat cost, keeping what the Pokémon's attacks need where possible */
export function retreatEnergy(s: GameState, db: Db, slot: Slot, cost: number): Uid[] | undefined {
  if (cost <= 0) return [];
  const needed = new Set((pokemonOf(s, db, slot).attacks ?? []).flatMap((a) => a.cost ?? []));
  // cheapest to lose first: types no attack needs, then basic Energy, then the rest
  const order = [...slot.energy].sort((a, b) => keep(a) - keep(b));
  function keep(uid: Uid): number {
    const c = cardOf(s, db, uid);
    const useful = (c.provides ?? []).some((t) => t !== 'Colorless' && needed.has(t as EnergyType));
    return (useful ? 2 : 0) + (c.basicEnergy ? 0 : 1);
  }
  const out: Uid[] = [];
  let paid = 0;
  for (const uid of order) {
    if (paid >= cost) break;
    out.push(uid);
    paid += (cardOf(s, db, uid).provides ?? ['Colorless']).length;
  }
  return paid >= cost ? out : undefined;
}

/** Build the simulator's card list from full card data */
export function buildDb(cards: Iterable<TcgCard>): Db {
  const db: Db = {};
  for (const c of cards) db[c.id] = simCard(c);
  return db;
}
