// Questions the rules ask that cards in play can change: HP, Retreat Cost, what Energy provides, whether Abilities
// and Tools work. Each looks at every passive effect in play (see Passive in effects/registry.ts).
import { cardOf, pokemonOf, top } from './cards';
import { effectsOf, type Passive, type Q, type Source, type Target } from './effects/registry';
import { inPlay, slotAt } from './zones';
import { ACTIVE } from './types';
import type { Db, GameState, Player, Slot, Spot, Uid, Unit } from './types';
import type { EnergyType, TypeMod } from '../types';

type Live = Source & { passive: Passive };

/**
 * While a read-only question is being answered (listing actions, scoring a position), the effects in play can't
 * change, so they're worked out once and reused. Only `frozen` turns this on; anything that changes the game
 * runs without it.
 */
let memo: { s: GameState; live?: Live[]; raw?: Live[] } | undefined;
export function frozen<T>(s: GameState, fn: () => T): T {
  if (memo?.s === s) return fn();
  const outer = memo;
  memo = { s };
  try {
    return fn();
  } finally {
    memo = outer;
  }
}

/** Every passive effect in play. `raw` skips the checks for Abilities and Tools being turned off. */
export function sources(s: GameState, db: Db, raw = false): Live[] {
  if (memo?.s === s) {
    const key = raw ? 'raw' : 'live';
    return (memo[key] ??= collect(s, db, raw));
  }
  return collect(s, db, raw);
}

function collect(s: GameState, db: Db, raw: boolean): Live[] {
  const out: Live[] = [];
  // Hex Maniac: no Abilities at all for a while
  const hexed = !raw && s.lasting.some((l) => l.kind === 'noAbilities');
  // Temple of Sinnoh: Special Energy has no effect
  const temple = !!s.stadium && cardOf(s, db, s.stadium.uid).name === 'Temple of Sinnoh';
  // Abilities and Tools turned off: decided once from the raw list, not once per Pokémon
  const blockers = raw ? [] : collect(s, db, true).filter((src) => src.passive.noAbilities || src.passive.noTools);
  const add = (src: Source) => {
    const passive = effectsOf(src.name)?.passive;
    if (passive) out.push({ ...src, passive });
  };
  if (s.stadium) add({ kind: 'stadium', name: cardOf(s, db, s.stadium.uid).name, uid: s.stadium.uid, owner: s.stadium.owner });
  for (const owner of [0, 1] as Player[]) {
    for (const { slot, spot } of inPlay(s, owner)) {
      const card = pokemonOf(s, db, slot);
      const t = { slot, owner, spot };
      const ability = card.abilities?.[0]?.name;
      if (ability && !hexed && (raw || !blockers.some((src) => src.passive.noAbilities?.({ s, db, src }, t, ability))))
        add({ kind: 'ability', name: card.name, uid: top(slot), owner, slot, spot });
      if (slot.tool !== undefined && (raw || !blockers.some((src) => src.passive.noTools?.({ s, db, src }, t))))
        add({ kind: 'tool', name: cardOf(s, db, slot.tool).name, uid: slot.tool, owner, slot, spot });
      for (const e of slot.energy) if (!temple || cardOf(s, db, e).basicEnergy) add({ kind: 'energy', name: cardOf(s, db, e).name, uid: e, owner, slot, spot });
    }
  }
  return out;
}

export function abilityOff(s: GameState, db: Db, t: Target, ability: string): boolean {
  if (s.lasting.some((l) => l.kind === 'noAbilities')) return true;
  // Canceling Cologne: the opponent's Active Pokémon, this turn
  if (t.spot === ACTIVE && s.lasting.some((l) => l.kind === 'noAbilitiesActive' && l.player === t.owner)) return true;
  return sources(s, db, true).some((src) => src.passive.noAbilities?.({ s, db, src }, t, ability));
}

export function toolsOff(s: GameState, db: Db, t: Target): boolean {
  return sources(s, db, true).some((src) => src.passive.noTools?.({ s, db, src }, t));
}

export function targetAt(s: GameState, owner: Player, spot: Spot): Target | undefined {
  const slot = slotAt(s, owner, spot);
  return slot && { slot, owner, spot };
}

/** Find where a slot is now */
export function targetOf(s: GameState, slot: Slot): Target | undefined {
  for (const owner of [0, 1] as Player[]) for (const x of inPlay(s, owner)) if (x.slot === slot) return { slot, owner, spot: x.spot };
  return undefined;
}

const each = (s: GameState, db: Db, fn: (q: Q, p: Passive) => void) => {
  for (const src of sources(s, db)) fn({ s, db, src }, src.passive);
};

export function maxHp(s: GameState, db: Db, t: Target): number {
  let hp = pokemonOf(s, db, t.slot).hp ?? 10;
  each(s, db, (q, p) => (hp += p.hp?.(q, t) ?? 0));
  return Math.max(10, hp);
}

export const hpLeftOf = (s: GameState, db: Db, t: Target) => maxHp(s, db, t) - t.slot.damage;

export function retreatCostOf(s: GameState, db: Db, t: Target): number {
  let cost = pokemonOf(s, db, t.slot).retreat ?? 0;
  each(s, db, (q, p) => (cost += p.retreat?.(q, t) ?? 0));
  for (const l of s.lasting) if (l.kind === 'retreat' && l.player === t.owner) cost += l.amount ?? 0;
  return Math.max(0, cost);
}

/** What one attached Energy card provides */
export function providesOf(s: GameState, db: Db, t: Target, energy: Uid): Unit[] {
  const card = cardOf(s, db, energy);
  if (!card.basicEnergy && s.stadium && cardOf(s, db, s.stadium.uid).name === 'Temple of Sinnoh') return ['Colorless'];
  const usual = card.provides ?? ['Colorless'];
  let out = usual;
  each(s, db, (q, p) => {
    const changed = p.provides?.(q, t, energy, usual);
    if (changed) out = changed;
  });
  return out;
}

export function unitsOf(s: GameState, db: Db, t: Target): Unit[] {
  return t.slot.energy.flatMap((e) => providesOf(s, db, t, e));
}

/** How many Energy (units) are attached, counting cards that provide more than one */
export const energyCount = (s: GameState, db: Db, t: Target) => unitsOf(s, db, t).length;

export function weaknessOf(s: GameState, db: Db, t: Target): TypeMod[] {
  const printed = pokemonOf(s, db, t.slot).weaknesses ?? [];
  let out = printed;
  each(s, db, (q, p) => {
    const changed = p.weakness?.(q, t, printed);
    if (changed) out = changed;
  });
  return out;
}

export function costOf(s: GameState, db: Db, t: Target, attack: string): EnergyType[] {
  const printed = pokemonOf(s, db, t.slot).attacks?.find((a) => a.name === attack)?.cost ?? [];
  let out = printed;
  each(s, db, (q, p) => {
    const changed = p.cost?.(q, t, attack, printed);
    if (changed) out = changed;
  });
  return out;
}

/** How many Pokémon a player may have on their Bench: 8 with Area Zero Underdepths and a Tera Pokémon in play */
export function benchMax(s: GameState, db: Db, player: Player): number {
  const stadium = s.stadium && cardOf(s, db, s.stadium.uid).name;
  if (stadium === 'Collapsed Stadium') return 4;
  // Eternatus VMAX's Eternal Zone: all Darkness Pokémon, up to 8 on the Bench
  const all = inPlay(s, player).map((x) => pokemonOf(s, db, x.slot));
  if (all.some((c) => c.name === 'Eternatus VMAX') && all.every((c) => c.types?.includes('Darkness'))) return 8;
  if (stadium === 'Area Zero Underdepths' && inPlay(s, player).some((x) => pokemonOf(s, db, x.slot).tera)) return 8;
  return 5;
}
export const benchRoom = (s: GameState, db: Db, player: Player) => Math.max(0, benchMax(s, db, player) - s.players[player].bench.length);

export function noConditions(s: GameState, db: Db, t: Target): boolean {
  return sources(s, db).some((src) => src.passive.noConditions?.({ s, db, src }, t));
}

export function noEffects(s: GameState, db: Db, t: Target, by: 'attack' | 'ability' = 'attack'): boolean {
  return sources(s, db).some((src) => src.passive.noEffects?.({ s, db, src }, t, by));
}
