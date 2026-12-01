// The building blocks card effects are made of. Choices are steps that store their answer in a named variable
// (f.vars[name]); later steps read it. Coin flips are stored the same way, so a step that runs again after a
// choice sees the same result.
import { applyTypeMods, baseDamage } from '../damage';
import { cardOf, isBasicPokemon, pokemonOf, top } from '../cards';
import { benchRoom, maxHp, noConditions, noEffects, sources, targetAt, unitsOf, weaknessOf } from '../mods';
import { flip, shuffle } from '../rng';
import { addCondition, draw, inPlay, log, other, removeFrom, slotAt, switchActive } from '../zones';
import { ACTIVE } from '../types';
import type { Condition, Lasting, Player, PlayerState, SimCard, Slot, Spot, Uid } from '../types';
import type { Ctx, Step, Target } from './registry';

type N = number | ((ctx: Ctx) => number);
const num = (ctx: Ctx, n: N) => (typeof n === 'number' ? n : n(ctx));

export const me = (ctx: Ctx): PlayerState => ctx.s.players[ctx.f.player];
export const opp = (ctx: Ctx): PlayerState => ctx.s.players[other(ctx.f.player)];
export const foe = (ctx: Ctx): Player => other(ctx.f.player);
export const card = (ctx: Ctx, uid: Uid): SimCard => cardOf(ctx.s, ctx.db, uid);
export const picked = (ctx: Ctx, name: string): number[] => (ctx.f.vars[name] as number[] | undefined) ?? [];
/** The Pokémon using the attack or Ability */
export const self = (ctx: Ctx): Target | undefined => (ctx.f.spot === undefined ? undefined : targetAt(ctx.s, ctx.f.player, ctx.f.spot));
export const selfSlot = (ctx: Ctx): Slot | undefined => self(ctx)?.slot;

/** Run a step only when `pred` holds (checked each time it runs, so base it on stored values) */
export const when =
  (pred: (ctx: Ctx) => boolean, ...steps: Step[]): Step =>
  (ctx) => {
    if (!pred(ctx)) return 'next';
    // several steps: keep our place inside them in a variable
    const key = `when${ctx.f.pc}`;
    let i = (ctx.f.vars[key] as number | undefined) ?? 0;
    while (i < steps.length) {
      const r = steps[i](ctx);
      if (r === 'wait') {
        ctx.f.vars[key] = i;
        return 'wait';
      }
      if (r === 'stop') return 'stop';
      i++;
    }
    ctx.f.vars[key] = undefined;
    return 'next';
  };

/** Do something with plain code (no choices) */
export const act =
  (fn: (ctx: Ctx) => void): Step =>
  (ctx) => {
    fn(ctx);
    return 'next';
  };

/** End the effect here when `pred` holds ("if you don't, ...") */
/** The player's turn ends once this effect is done (Lumiose City) */
export const endsTurn: Step = (ctx) => {
  ctx.f.vars.endTurn = true;
  return 'next';
};

export const stopIf =
  (pred: (ctx: Ctx) => boolean): Step =>
  (ctx) =>
    pred(ctx) ? 'stop' : 'next';

// ---------------------------------------------------------------------------------------------------------------
// Choosing

interface Pick {
  title: string;
  min?: N;
  max?: N;
  /** who chooses: the effect's player (default) or their opponent */
  by?: 'me' | 'opp';
}

/** Choose cards from a list (a zone, or part of one); the uids go in vars[name] */
export const chooseCards =
  (name: string, from: (ctx: Ctx) => Uid[], q: Pick & { seen?: (ctx: Ctx) => Uid[] }): Step =>
  (ctx) => {
    if (ctx.f.vars[name] !== undefined) return 'next';
    // a copy: `from` may hand back a live zone that the next steps change
    const options = [...from(ctx)];
    const max = Math.min(num(ctx, q.max ?? 1), options.length);
    const min = Math.min(num(ctx, q.min ?? 0), max);
    if (max <= 0) {
      ctx.f.vars[name] = [];
      return 'next';
    }
    // one way to choose: no need to ask
    if (min === options.length) {
      ctx.f.vars[name] = options;
      return 'next';
    }
    ctx.s.pending = {
      kind: 'choose',
      player: q.by === 'opp' ? foe(ctx) : ctx.f.player,
      title: q.title,
      from: 'cards',
      options,
      seen: q.seen && [...q.seen(ctx)],
      min,
      max,
      frame: ctx.f,
      // the answer arrives in vars.picks; see answered()
    };
    ctx.f.vars.answer = name;
    return 'wait';
  };

/** Choose Pokémon in play; the spots go in vars[name] */
export const chooseSpots =
  (name: string, whose: 'me' | 'opp', q: Pick & { filter?: (ctx: Ctx, t: Target) => boolean }): Step =>
  (ctx) => {
    if (ctx.f.vars[name] !== undefined) return 'next';
    const owner = whose === 'me' ? ctx.f.player : foe(ctx);
    const options = inPlay(ctx.s, owner)
      .filter(({ slot, spot }) => !q.filter || q.filter(ctx, { slot, owner, spot }))
      .map((x) => x.spot);
    const max = Math.min(num(ctx, q.max ?? 1), options.length);
    const min = Math.min(num(ctx, q.min ?? 1), max);
    if (max <= 0) {
      ctx.f.vars[name] = [];
      return 'next';
    }
    if (min === options.length) {
      ctx.f.vars[name] = options;
      return 'next';
    }
    ctx.s.pending = { kind: 'choose', player: q.by === 'opp' ? foe(ctx) : ctx.f.player, title: q.title, from: 'spots', owner, options, min, max, frame: ctx.f };
    ctx.f.vars.answer = name;
    return 'wait';
  };

/** "Choose 1:" between labelled options; the index goes in vars[name] */
export const chooseOption =
  (name: string, title: string, labelsOf: string[] | ((ctx: Ctx) => string[]), allowed?: (ctx: Ctx, i: number) => boolean): Step =>
  (ctx) => {
    if (ctx.f.vars[name] !== undefined) return 'next';
    const labels = typeof labelsOf === 'function' ? labelsOf(ctx) : labelsOf;
    const options = labels.map((_, i) => i).filter((i) => !allowed || allowed(ctx, i));
    if (options.length <= 1) {
      ctx.f.vars[name] = options;
      return 'next';
    }
    ctx.s.pending = { kind: 'choose', player: ctx.f.player, title, from: 'options', labels, options, min: 1, max: 1, frame: ctx.f };
    ctx.f.vars.answer = name;
    return 'wait';
  };

/** "You may": a yes/no choice stored as [1] or [0] */
export const may = (name: string, title: string) => chooseOption(name, title, ['Yes', 'No']);
export const yes = (ctx: Ctx, name: string) => picked(ctx, name)[0] === 0;

/** Called by the game when a prompt is answered: file the answer under the name the step asked for */
export function answered(f: Ctx['f'], picks: number[]): void {
  const name = f.vars.answer as string | undefined;
  if (name) f.vars[name] = picks;
  f.vars.answer = undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Cards

export const matching = (zone: (ctx: Ctx) => Uid[], test: (c: SimCard, ctx: Ctx) => boolean) => (ctx: Ctx) =>
  zone(ctx).filter((u) => test(card(ctx, u), ctx));
export const deckOf = (ctx: Ctx) => me(ctx).deck;
export const handOf = (ctx: Ctx) => me(ctx).hand;
export const discardOf = (ctx: Ctx) => me(ctx).discard;

/** Move chosen cards (by var) from one of my zones to another */
export const moveCards =
  (name: string, from: 'deck' | 'hand' | 'discard', to: 'hand' | 'discard' | 'deck' | 'deckBottom' | 'bench' | 'lostZone'): Step =>
  (ctx) => {
    const p = me(ctx);
    const uids = picked(ctx, name);
    for (const uid of uids) {
      if (!removeFrom(p[from], uid)) continue;
      if (to === 'bench') {
        if (benchRoom(ctx.s, ctx.db, ctx.f.player) <= 0) {
          p[from].push(uid);
          continue;
        }
        p.bench.push({ stack: [uid], energy: [], damage: 0, conditions: [], since: ctx.s.turn });
      } else if (to === 'deckBottom') p.deck.push(uid);
      else if (to === 'deck') p.deck.push(uid);
      else p[to].push(uid);
    }
    if (uids.length) {
      const names = uids.map((u) => card(ctx, u).name).join(', ');
      const where = { hand: 'into their hand', discard: 'in the discard pile', deck: 'into their deck', deckBottom: 'on the bottom of their deck', bench: 'onto the Bench', lostZone: 'in the Lost Zone' }[to];
      log(ctx.s, `Put ${names} ${where}.`, ctx.f.player);
    } else if (from === 'deck' && (to === 'hand' || to === 'bench')) log(ctx.s, 'Took nothing from the deck.', ctx.f.player);
    if (to === 'deck') shuffle(ctx.s, p.deck);
    return 'next';
  };

/** Search the deck: choose up to `max` matching cards and put them somewhere, then shuffle */
export function search(name: string, title: string, test: (c: SimCard, ctx: Ctx) => boolean, max: N, to: 'hand' | 'bench'): Step[] {
  return [
    chooseCards(name, matching(deckOf, test), {
      title,
      max: to === 'bench' ? (ctx) => Math.min(num(ctx, max), benchRoom(ctx.s, ctx.db, ctx.f.player)) : max,
      seen: deckOf,
    }),
    moveCards(name, 'deck', to),
    shuffleDeck,
  ];
}

export const drawCards =
  (n: N): Step =>
  (ctx) => {
    const k = draw(ctx.s, ctx.f.player, num(ctx, n));
    log(ctx.s, `Drew ${k} card${k === 1 ? '' : 's'}.`, ctx.f.player);
    return 'next';
  };

/** Draw until the hand has n cards */
export const drawUpTo = (n: N): Step => drawCards((ctx) => Math.max(0, num(ctx, n) - me(ctx).hand.length));

export const discardHand: Step = ({ s, f }) => {
  const p = s.players[f.player];
  p.discard.push(...p.hand);
  p.hand = [];
  return 'next';
};

export const shuffleDeck: Step = ({ s, f }) => {
  shuffle(s, s.players[f.player].deck);
  return 'next';
};

/** Shuffle a player's hand into their deck (or onto its bottom, like Iono) */
export function handIntoDeck(ctx: Ctx, player: Player, bottom = false): number {
  const p = ctx.s.players[player];
  const n = p.hand.length;
  if (bottom) {
    const hand = [...p.hand];
    shuffle(ctx.s, hand);
    p.deck.push(...hand);
  } else {
    p.deck.push(...p.hand);
    shuffle(ctx.s, p.deck);
  }
  p.hand = [];
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Pokémon

/** A Pokémon in play matching a card test */
export const isPokemon = (ctx: Ctx, t: Target, test: (c: SimCard) => boolean) => test(pokemonOf(ctx.s, ctx.db, t.slot));
export const isEx = (c: SimCard) => / ex$/.test(c.name);
export const isEvolution = (c: SimCard) => c.category === 'Pokemon' && c.stage !== 'Basic';
export const ofType = (type: string) => (c: SimCard) => !!c.types?.includes(type as never);
export const basicEnergy = (type?: string) => (c: SimCard) => !!c.basicEnergy && (!type || c.provides?.[0] === type);
export const basic = isBasicPokemon;

/** Switch in one of the opponent's Benched Pokémon (spot from vars[name]) */
export const gust =
  (name: string): Step =>
  (ctx) => {
    const [spot] = picked(ctx, name);
    if (spot !== undefined && spot >= 0) {
      switchActive(ctx.s, foe(ctx), spot);
      log(ctx.s, `Switched in ${pokemonOf(ctx.s, ctx.db, opp(ctx).active!).name}.`, ctx.f.player);
    }
    return 'next';
  };

/** Switch my Active Pokémon with a Benched one (spot from vars[name]) */
export const switchMine =
  (name: string, player: 'me' | 'opp' = 'me'): Step =>
  (ctx) => {
    const [spot] = picked(ctx, name);
    const who = player === 'me' ? ctx.f.player : foe(ctx);
    if (spot !== undefined && spot >= 0) {
      switchActive(ctx.s, who, spot);
      // a Pokémon using the effect from the Active Spot moved
      if (who === ctx.f.player && ctx.f.spot === ACTIVE) ctx.f.spot = spot;
      else if (who === ctx.f.player && ctx.f.spot === spot) ctx.f.spot = ACTIVE;
    }
    return 'next';
  };

/** Steps: I choose one of my Benched Pokémon and switch it in */
export const switchSteps = (name = 'switch', title = 'Choose a Benched Pokémon to switch in') => [
  chooseSpots(name, 'me', { title, filter: (_c, t) => t.spot !== ACTIVE }),
  switchMine(name),
];

/** Steps: the opponent chooses which of their Benched Pokémon comes in ("switch out your opponent's Active") */
export const forceSwitchSteps = (name = 'out') => [
  chooseSpots(name, 'opp', { title: 'Choose your new Active Pokémon', by: 'opp', filter: (_c, t) => t.spot !== ACTIVE }),
  switchMine(name, 'opp'),
];

export const heal = (_ctx: Ctx, t: Target | undefined, n: number) => {
  if (t) t.slot.damage = Math.max(0, t.slot.damage - n);
};

/** Attach chosen cards (vars[cards]) from a zone to a Pokémon (vars[to] spot, or the effect's own Pokémon) */
export const attachCards =
  (cards: string, from: 'deck' | 'hand' | 'discard', to: string | 'self'): Step =>
  (ctx) => {
    const spot = to === 'self' ? ctx.f.spot : picked(ctx, to)[0];
    const slot = spot === undefined ? undefined : slotAt(ctx.s, ctx.f.player, spot);
    if (!slot) return 'next';
    for (const uid of picked(ctx, cards)) {
      if (!removeFrom(me(ctx)[from], uid)) continue;
      slot.energy.push(uid);
      log(ctx.s, `Attached ${card(ctx, uid).name} to ${pokemonOf(ctx.s, ctx.db, slot).name}.`, ctx.f.player);
    }
    return 'next';
  };

/** Discard Energy cards (uids in vars[name]) from wherever they're attached */
export const discardEnergy =
  (name: string, to: 'discard' | 'hand' | 'deck' = 'discard'): Step =>
  (ctx) => {
    for (const uid of picked(ctx, name)) {
      for (const owner of [0, 1] as Player[]) {
        for (const { slot } of inPlay(ctx.s, owner)) {
          // Boomerang Energy discarded by its own Pokémon's attack comes straight back
          if (to === 'discard' && slot === selfSlot(ctx) && ctx.f.vars.after === 'attack' && card(ctx, uid).name === 'Boomerang Energy') continue;
          if (!removeFrom(slot.energy, uid)) continue;
          const p = ctx.s.players[owner];
          if (to === 'deck') {
            p.deck.push(uid);
            shuffle(ctx.s, p.deck);
          } else p[to].push(uid);
        }
      }
    }
    return 'next';
  };

/** Energy attached to the effect's Pokémon, optionally of a type */
export const selfEnergy = (ctx: Ctx, test?: (c: SimCard) => boolean) => (selfSlot(ctx)?.energy ?? []).filter((u) => !test || test(card(ctx, u)));

// ---------------------------------------------------------------------------------------------------------------
// Damage

function lastingBonus(ctx: Ctx, defender: Target): number {
  const d = pokemonOf(ctx.s, ctx.db, defender.slot);
  let n = 0;
  for (const l of ctx.s.lasting) {
    if (l.player !== ctx.f.player || defender.spot !== ACTIVE) continue;
    if (l.kind === 'bonus') n += l.amount ?? 0;
    else if (l.kind === 'bonusEx' && isEx(d)) n += l.amount ?? 0;
    else if (l.kind === 'bonusExV' && (isEx(d) || / V(STAR|MAX)?$/.test(d.name))) n += l.amount ?? 0;
    else if (l.kind.startsWith('bonusType:')) {
      const a = selfSlot(ctx);
      if (a && pokemonOf(ctx.s, ctx.db, a).types?.includes(l.kind.slice(10) as never)) n += l.amount ?? 0;
    } else if (l.kind === 'bonusNoRuleBox') {
      const a = selfSlot(ctx);
      if (a && !pokemonOf(ctx.s, ctx.db, a).ruleBox) n += l.amount ?? 0;
    }
  }
  return n;
}

/**
 * Damage from the effect's attack to a Pokémon: + bonuses, then Weakness and Resistance (Active only), then
 * reductions, then prevention. Returns the damage done.
 */
export function damageTo(
  ctx: Ctx,
  target: Player,
  spot: Spot,
  amount: number,
  opts: { typeMods?: boolean; modifiers?: boolean; noWeakness?: boolean; noResistance?: boolean } = {},
): number {
  const { s, db, f } = ctx;
  const defender = targetAt(s, target, spot);
  const attacker = self(ctx);
  if (!defender || amount <= 0) return 0;
  const typeMods = opts.typeMods ?? spot === ACTIVE;
  const modifiers = opts.modifiers ?? true;
  let d = amount;
  if (modifiers && attacker) {
    for (const src of sources(s, db)) d += src.passive.dealt?.({ s, db, src }, attacker, defender) ?? 0;
    d += lastingBonus(ctx, defender);
    for (const l of s.lasting) if (l.kind === 'weaken' && l.player === f.player && l.target === attacker.slot.stack[0]) d -= l.amount ?? 0;
  }
  if (typeMods && attacker && spot === ACTIVE) {
    const weaknesses = opts.noWeakness ? [] : weaknessOf(s, db, defender);
    const resistances = opts.noResistance ? [] : pokemonOf(s, db, defender.slot).resistances;
    d = applyTypeMods(d, pokemonOf(s, db, attacker.slot).types ?? [], { weaknesses, resistances }, true);
  }
  if (modifiers && attacker) {
    for (const src of sources(s, db)) d -= src.passive.taken?.({ s, db, src }, defender, attacker) ?? 0;
    for (const l of s.lasting) if (l.kind === 'reduce' && l.player === target && l.target === defender.slot.stack[0]) d -= l.amount ?? 0;
    if (s.lasting.some((l) => l.kind === 'protect' && l.player === target && l.target === defender.slot.stack[0])) d = 0;
    if (isEx(pokemonOf(s, db, attacker.slot)) && s.lasting.some((l) => l.kind === 'protectFromEx' && l.player === target && l.target === defender.slot.stack[0])) d = 0;
    // Cobalion's Quick Guard: no damage from Basic Pokémon
    if (attacker.slot.stack.length === 1 && pokemonOf(s, db, attacker.slot).stage === 'Basic' && s.lasting.some((l) => l.kind === 'protectFromBasic' && l.player === target && l.target === defender.slot.stack[0])) d = 0;
    // Terapagos ex's Crown Opal: no damage from Basic non-Colorless Pokémon
    const a = pokemonOf(s, db, attacker.slot);
    if (a.stage === 'Basic' && !a.types?.includes('Colorless') && s.lasting.some((l) => l.kind === 'protectBasicNonColorless' && l.player === target && l.target === defender.slot.stack[0])) d = 0;
    if (attacker && sources(s, db).some((src) => src.passive.prevent?.({ s, db, src }, defender, attacker))) d = 0;
  }
  // Tera Pokémon take no damage from attacks while on the Bench
  if (spot !== ACTIVE && pokemonOf(s, db, defender.slot).tera) d = 0;
  d = Math.max(0, d);
  defender.slot.damage += d;
  if (d > 0 && attacker && defender.owner !== attacker.owner) for (const src of sources(s, db)) src.passive.damaged?.({ s, db, src }, defender, attacker);
  return d;
}

/** Put damage counters (not damage: no Weakness, Resistance or reductions) */
export function putCounters(ctx: Ctx, target: Player, spot: Spot, counters: number): number {
  const { s, db } = ctx;
  const t = targetAt(s, target, spot);
  if (!t || counters <= 0) return 0;
  if (sources(s, db).some((src) => src.passive.noCounters?.({ s, db, src }, t, ctx.f.player))) return 0;
  // counters put by an effect are an effect: things that block the opponent's effects block them
  if (target !== ctx.f.player && noEffects(s, db, t, ctx.f.program.startsWith('ability|') ? 'ability' : 'attack')) return 0;
  if (target !== ctx.f.player && s.lasting.some((l) => l.kind === 'protect' && l.player === target && l.target === t.slot.stack[0])) return 0;
  t.slot.damage += counters * 10;
  return counters;
}

/** The plain attack: its printed damage (plus `extra`) to the Defending Pokémon */
export const printedDamage =
  (printed?: string, extra?: (ctx: Ctx) => number): Step =>
  (ctx) => {
    const base = baseDamage(printed) + (extra?.(ctx) ?? 0);
    if (base > 0) {
      const done = damageTo(ctx, foe(ctx), ACTIVE, base);
      log(ctx.s, `It did ${done} damage.`, ctx.f.player);
    }
    return 'next';
  };

/** An attack's damage worked out from the game ("60 for each ...") */
export const damage = (amount: N, opts?: { typeMods?: boolean }): Step => (ctx) => {
  const n = num(ctx, amount);
  if (n > 0) log(ctx.s, `It did ${damageTo(ctx, foe(ctx), ACTIVE, n, opts)} damage.`, ctx.f.player);
  return 'next';
};

/** Damage to opponent's Pokémon chosen in vars[name] (Bench damage skips Weakness and Resistance) */
export const damageChosen =
  (name: string, amount: N): Step =>
  (ctx) => {
    for (const spot of picked(ctx, name)) {
      const done = damageTo(ctx, foe(ctx), spot, num(ctx, amount));
      log(ctx.s, `It did ${done} damage to ${pokemonOf(ctx.s, ctx.db, slotAt(ctx.s, foe(ctx), spot)!).name}.`, ctx.f.player);
    }
    return 'next';
  };

/** Damage to the attacking Pokémon itself */
export const recoil = (n: number): Step => act((ctx) => selfSlot(ctx) && (selfSlot(ctx)!.damage += n));

/** Coin flips, stored in vars[name] as the number of heads ("until tails" when n is 'tails') */
export const flipCoins =
  (name: string, n: N | 'tails'): Step =>
  (ctx) => {
    if (ctx.f.vars[name] !== undefined) return 'next';
    let heads = 0;
    if (n === 'tails') while (flip(ctx.s) && heads < 50) heads++;
    else for (let i = num(ctx, n); i > 0; i--) if (flip(ctx.s)) heads++;
    ctx.f.vars[name] = heads;
    log(ctx.s, n === 'tails' ? `Flipped ${heads} heads before tails.` : `Flipped ${heads} heads out of ${num(ctx, n)}.`, ctx.f.player);
    return 'next';
  };
export const heads = (ctx: Ctx, name = 'coin') => (ctx.f.vars[name] as number | undefined) ?? 0;

/** A Special Condition on the opponent's Active Pokémon (unless something prevents attack effects on it) */
export const inflict =
  (...conditions: Condition[]): Step =>
  (ctx) => {
    const t = targetAt(ctx.s, foe(ctx), ACTIVE);
    if (!t || noEffects(ctx.s, ctx.db, t) || noConditions(ctx.s, ctx.db, t)) return 'next';
    for (const c of conditions) addCondition(t.slot, c);
    log(ctx.s, `${pokemonOf(ctx.s, ctx.db, t.slot).name} is now ${conditions.map((c) => c[0].toUpperCase() + c.slice(1)).join(' and ')}.`, ctx.f.player);
    return 'next';
  };

/** A lasting effect. `on`: the effect's own Pokémon, the opponent's Active, or no Pokémon (the player) */
export const lasting =
  (kind: string, until: 'thisTurn' | 'oppNextTurn' | 'myNextTurn', on: 'self' | 'defender' | 'player' | 'opponent', amount?: number): Step =>
  (ctx) => {
    const { s } = ctx;
    const turns = { thisTurn: 0, oppNextTurn: 1, myNextTurn: 2 }[until];
    const l: Lasting = { kind, player: ctx.f.player, until: s.turn + turns, amount };
    if (on === 'self') l.target = selfSlot(ctx)?.stack[0];
    if (on === 'defender' || on === 'opponent') l.player = foe(ctx);
    if (on === 'defender') {
      const t = targetAt(s, foe(ctx), ACTIVE);
      if (!t || noEffects(s, ctx.db, t)) return 'next';
      l.target = t.slot.stack[0];
    }
    s.lasting.push(l);
    return 'next';
  };

// ---------------------------------------------------------------------------------------------------------------
// Counting, for "N damage for each ..."

export const benchCount = (ctx: Ctx, who: 'me' | 'opp' | 'both') =>
  (who !== 'opp' ? me(ctx).bench.length : 0) + (who !== 'me' ? opp(ctx).bench.length : 0);
export const prizesTaken = (ctx: Ctx, who: 'me' | 'opp') => 6 - (who === 'me' ? me(ctx) : opp(ctx)).prizes.length;
export const energyOn = (ctx: Ctx, t: Target | undefined) => (t ? unitsOf(ctx.s, ctx.db, t).length : 0);
export const damageCounters = (t: Target | undefined) => (t ? t.slot.damage / 10 : 0);
export const hpOf = (ctx: Ctx, t: Target) => maxHp(ctx.s, ctx.db, t);
export const topOf = (slot: Slot) => top(slot);
