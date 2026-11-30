// Moving cards around: drawing, benching, discarding, Prize cards, and finding Pokémon by spot
import { cardOf, isBasicPokemon, top } from './cards';
import { ACTIVE, ROTATING } from './types';
import type { Condition, Db, GameState, Player, Slot, Spot, Uid } from './types';

export const other = (p: Player): Player => (p === 0 ? 1 : 0);

export function log(s: GameState, text: string, player?: Player): void {
  if (s.silent) return;
  s.log.push({ turn: s.turn, player, text });
}

/** A card's name, for the log */
export const nameOf = (s: GameState, db: Db, uid: Uid) => cardOf(s, db, uid).name;

export function slotAt(s: GameState, player: Player, spot: Spot): Slot | undefined {
  const p = s.players[player];
  return spot === ACTIVE ? p.active : p.bench[spot];
}

/** Every Pokémon a player has in play, with its spot */
export function inPlay(s: GameState, player: Player): { slot: Slot; spot: Spot }[] {
  const p = s.players[player];
  return [...(p.active ? [{ slot: p.active, spot: ACTIVE }] : []), ...p.bench.map((slot, i) => ({ slot, spot: i }))];
}

/** Draw up to n cards; returns how many were drawn */
export function draw(s: GameState, player: Player, n: number): number {
  const p = s.players[player];
  const k = Math.min(n, p.deck.length);
  p.hand.push(...p.deck.splice(0, k));
  return k;
}

export function removeFrom(list: Uid[], uid: Uid): boolean {
  const i = list.indexOf(uid);
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

export const newSlot = (uid: Uid, turn: number): Slot => ({ stack: [uid], energy: [], damage: 0, conditions: [], since: turn });

/** Put a Basic Pokémon from the hand onto the Bench */
export function benchFromHand(s: GameState, player: Player, uid: Uid): void {
  const p = s.players[player];
  removeFrom(p.hand, uid);
  p.bench.push(newSlot(uid, s.turn));
}

/** Every card in a slot, for discarding it */
export const slotCards = (slot: Slot): Uid[] => [...slot.stack, ...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : [])];

/** Take a Pokémon out of play (knocked out, or scooped up) and leave the spot empty */
export function removeSlot(s: GameState, player: Player, spot: Spot): Slot | undefined {
  const p = s.players[player];
  if (spot === ACTIVE) {
    const slot = p.active;
    p.active = undefined;
    return slot;
  }
  return p.bench.splice(spot, 1)[0];
}

export function addCondition(slot: Slot, c: Condition): void {
  if (ROTATING.includes(c)) slot.conditions = slot.conditions.filter((x) => !ROTATING.includes(x));
  if (!slot.conditions.includes(c)) slot.conditions.push(c);
}

/** Switch the Active Pokémon with a Benched one; the one leaving the Active Spot loses its Special Conditions */
export function switchActive(s: GameState, player: Player, benchIndex: number): void {
  const p = s.players[player];
  const incoming = p.bench[benchIndex];
  if (!incoming) return;
  if (p.active) {
    p.active.conditions = [];
    p.bench[benchIndex] = p.active;
  } else p.bench.splice(benchIndex, 1);
  p.active = incoming;
  incoming.movedUp = s.turn;
}

export const hasBasic = (s: GameState, db: Db, cards: Uid[]) => cards.some((u) => isBasicPokemon(cardOf(s, db, u)));

/** Damage counters' worth of HP left */
export const hpLeft = (s: GameState, db: Db, slot: Slot) => (cardOf(s, db, top(slot)).hp ?? 10) - slot.damage;
