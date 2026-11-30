// How good a position looks for one player, as a single number (higher is better for them). The AI compares the
// positions its moves lead to with this; it reads only what's on the board, not hidden cards.
import { baseDamage, applyTypeMods } from '../damage';
import { pays, pokemonOf } from '../cards';
import { costOf, frozen, maxHp, unitsOf, weaknessOf } from '../mods';
import { inPlay, other } from '../zones';
import { ACTIVE } from '../types';
import type { Db, GameState, Player, Slot } from '../types';

export const WIN = 10_000;

/** The most damage a Pokémon's attacks could do to a target, if it had `extra` more Energy attached */
function bestHit(s: GameState, db: Db, attacker: { slot: Slot; owner: Player }, defender: { slot: Slot; owner: Player }, extra: number): number {
  const a = { ...attacker, spot: ACTIVE };
  const card = pokemonOf(s, db, attacker.slot);
  const units = unitsOf(s, db, a);
  const padded = [...units, ...Array(extra).fill('Any')];
  let best = 0;
  for (const atk of card.attacks ?? []) {
    if (!pays(padded, costOf(s, db, a, atk.name))) continue;
    const d = { slot: defender.slot, owner: defender.owner, spot: ACTIVE };
    const dmg = applyTypeMods(baseDamage(atk.damage), card.types ?? [], { weaknesses: weaknessOf(s, db, d), resistances: pokemonOf(s, db, defender.slot).resistances }, true);
    best = Math.max(best, dmg);
  }
  return best;
}

/** One side's board: Pokémon in play, their health, Energy where it's needed, attackers ready to go */
function board(s: GameState, db: Db, player: Player): number {
  let score = 0;
  for (const { slot, spot } of inPlay(s, player)) {
    const t = { slot, owner: player, spot };
    const card = pokemonOf(s, db, slot);
    const hp = maxHp(s, db, t);
    const prizes = card.prizes ?? 1;
    // having Pokémon at all, evolved ones more, and keeping them healthy (big ones matter more)
    score += 8 + 7 * (slot.stack.length - 1);
    score += 10 * prizes * (Math.max(0, hp - slot.damage) / hp);
    // Energy counts up to what its attacks need
    const need = Math.max(0, ...(card.attacks ?? []).map((a) => costOf(s, db, t, a.name).length));
    const have = unitsOf(s, db, t).length;
    score += 5 * Math.min(have, need) + 0.5 * Math.max(0, have - need);
    if ((card.attacks ?? []).some((a) => pays(unitsOf(s, db, t), costOf(s, db, t, a.name)))) score += spot === ACTIVE ? 12 : 6;
    score -= 4 * slot.conditions.length;
  }
  return score;
}

/** How good the position is for `player` */
export function evaluate(s: GameState, db: Db, player: Player): number {
  if (s.phase === 'over') return s.winner === 'draw' ? 0 : s.winner === player ? WIN : -WIN;
  return frozen(s, () => {
    const me = s.players[player];
    const them = s.players[other(player)];
    let score = 120 * (them.prizes.length - me.prizes.length);
    score += board(s, db, player) - board(s, db, other(player));
    // threats: can either Active Pokémon knock out the other next turn (with one more Energy)?
    if (me.active && them.active) {
      const theirHp = maxHp(s, db, { slot: them.active, owner: other(player), spot: ACTIVE }) - them.active.damage;
      const myHp = maxHp(s, db, { slot: me.active, owner: player, spot: ACTIVE }) - me.active.damage;
      const mine = bestHit(s, db, { slot: me.active, owner: player }, { slot: them.active, owner: other(player) }, 1);
      const theirs = bestHit(s, db, { slot: them.active, owner: other(player) }, { slot: me.active, owner: player }, 1);
      const theirPrize = pokemonOf(s, db, them.active).prizes ?? 1;
      const myPrize = pokemonOf(s, db, me.active).prizes ?? 1;
      if (mine >= theirHp) score += 35 * theirPrize;
      else score += 15 * theirPrize * (mine / Math.max(1, theirHp));
      if (theirs >= myHp) score -= 35 * myPrize;
      else score -= 15 * myPrize * (theirs / Math.max(1, myHp));
    }
    // cards to play with, and not running out of deck
    score += 1.5 * Math.min(me.hand.length, 8) - 1.5 * Math.min(them.hand.length, 8);
    if (me.deck.length < 6) score -= 12 * (6 - me.deck.length);
    if (!me.active && me.bench.length === 0) score -= WIN / 2;
    return score;
  });
}
