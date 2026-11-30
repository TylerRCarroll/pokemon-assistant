// The building blocks card effects are made of
import { applyTypeMods, baseDamage } from '../damage';
import { cardOf, pokemonOf } from '../cards';
import { shuffle } from '../rng';
import { draw, log, other, slotAt } from '../zones';
import { ACTIVE } from '../types';
import type { Player, SimCard, Spot } from '../types';
import type { Ctx, Step } from './registry';

/** The answer to the step's question, if it has one; reading it clears it for the next question */
export function takePicks(ctx: Ctx): number[] | undefined {
  const picks = ctx.f.vars.picks as number[] | undefined;
  ctx.f.vars.picks = undefined;
  return picks;
}

/** Ask the effect's player to choose; the step runs again with the answer in takePicks */
export function ask(
  ctx: Ctx,
  q: { title: string; from: 'cards' | 'spots'; options: number[]; min: number; max: number; owner?: Player; player?: Player },
): 'wait' {
  ctx.s.pending = { kind: 'choose', player: q.player ?? ctx.f.player, ...q, frame: ctx.f };
  return 'wait';
}

/** Damage to a Pokémon from the effect's attack: Weakness and Resistance only for the Active Pokémon */
export function damageTo(ctx: Ctx, target: Player, spot: Spot, amount: number, typeMods = true): number {
  const { s, db, f } = ctx;
  const slot = slotAt(s, target, spot);
  const attacker = f.spot !== undefined ? slotAt(s, f.player, f.spot) : undefined;
  if (!slot || amount <= 0) return 0;
  let d = amount;
  if (typeMods && attacker) d = applyTypeMods(d, pokemonOf(s, db, attacker).types ?? [], pokemonOf(s, db, slot), spot === ACTIVE);
  // "takes N less damage" effects on the target
  for (const l of s.lasting) if (l.kind === 'reduce' && l.player === target && l.target === slot.stack[0]) d -= l.amount ?? 0;
  d = Math.max(0, d);
  slot.damage += d;
  return d;
}

/** The plain attack: its printed damage to the Defending Pokémon */
export const printedDamage =
  (printed?: string, extra?: (ctx: Ctx) => number): Step =>
  (ctx) => {
    const base = baseDamage(printed) + (extra?.(ctx) ?? 0);
    if (base > 0) {
      const done = damageTo(ctx, other(ctx.f.player), ACTIVE, base);
      log(ctx.s, `It did ${done} damage.`, ctx.f.player);
    }
    return 'next';
  };

export const drawCards =
  (n: number | ((ctx: Ctx) => number)): Step =>
  (ctx) => {
    const k = draw(ctx.s, ctx.f.player, typeof n === 'number' ? n : n(ctx));
    log(ctx.s, `Drew ${k} card${k === 1 ? '' : 's'}.`, ctx.f.player);
    return 'next';
  };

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

/**
 * Search the deck for up to `count` cards matching `match`, put them in the hand or onto the Bench, then shuffle.
 * You may always find fewer than asked (the deck is hidden), including none.
 */
export const searchDeck =
  (count: number, match: (c: SimCard) => boolean, to: 'hand' | 'bench', title: string): Step =>
  (ctx) => {
    const { s, db, f } = ctx;
    const p = s.players[f.player];
    const room = to === 'bench' ? 5 - p.bench.length : count;
    const max = Math.min(count, room);
    const picks = takePicks(ctx);
    if (!picks) {
      const options = p.deck.filter((u) => match(cardOf(s, db, u)));
      if (max > 0 && options.length) return ask(ctx, { title, from: 'cards', options, min: 0, max });
    }
    for (const uid of (picks ?? []).slice(0, max)) {
      const i = p.deck.indexOf(uid);
      if (i < 0) continue;
      p.deck.splice(i, 1);
      if (to === 'hand') p.hand.push(uid);
      else p.bench.push({ stack: [uid], energy: [], damage: 0, conditions: [], since: s.turn });
      log(s, `Put ${cardOf(s, db, uid).name} ${to === 'hand' ? 'into their hand' : 'onto the Bench'}.`, f.player);
    }
    shuffle(s, p.deck);
    return 'next';
  };
