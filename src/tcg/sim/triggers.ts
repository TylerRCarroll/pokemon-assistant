// Effects that happen because of something else: "when you play this Pokémon from your hand onto your Bench /
// to evolve", or a Tool reacting to damage. They're queued as frames and run once the current action is done,
// so they can ask questions like any other effect.
import { pokemonOf, top } from './cards';
import { effectsOf, programName } from './effects/registry';
import { abilityOff, targetAt } from './mods';
import type { Db, Frame, GameState, Player, Spot } from './types';

export function enqueue(s: GameState, f: Frame): void {
  s.queue = [...(s.queue ?? []), f];
}

/**
 * A Pokémon was just played from the hand onto the Bench, or played from the hand to evolve: offer its
 * "when you play this Pokémon" Abilities right away ("Use Last-Ditch Catch?").
 */
export function played(s: GameState, db: Db, player: Player, spot: Spot, when: 'benched' | 'evolved'): void {
  const t = targetAt(s, player, spot);
  if (!t) return;
  const card = pokemonOf(s, db, t.slot);
  (card.abilities ?? []).forEach((a, index) => {
    const e = effectsOf(card.name)?.abilities?.[a.name];
    if (e?.when !== when || abilityOff(s, db, t, a.name)) return;
    if (e.oncePerName && s.flags.used.includes(`name:${a.name}`)) return;
    if (e.canUse && !e.canUse(s, db, player, spot)) return;
    s.flags.used.push(`${top(t.slot)}:${index}`, `name:${a.name}`);
    enqueue(s, { program: programName('ability', card.name, a.name), pc: 0, player, source: top(t.slot), spot, vars: { ask: a.name, after: 'ability' } });
  });
}
