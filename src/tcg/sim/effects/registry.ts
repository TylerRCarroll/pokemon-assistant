// Card effects as small step programs. A step runs, then says to go on, wait for a choice, or stop. A game in the
// middle of an effect stores only { program, pc, vars } (a Frame), so it stays plain JSON and replays exactly.
import type { Db, Frame, GameState, Player, Uid } from '../types';

export type StepResult = 'next' | 'wait' | 'stop';
export interface Ctx {
  s: GameState;
  db: Db;
  f: Frame;
}
export type Step = (ctx: Ctx) => StepResult;

export interface TrainerEffect {
  steps: Step[];
  /** extra conditions to play it (a target to search for, a Pokémon to evolve...) */
  canPlay?: (s: GameState, db: Db, player: Player, uid: Uid) => boolean;
}

export interface AbilityEffect {
  steps: Step[];
  /** "Once during your turn" (the usual): can't be used again this turn by the same Pokémon */
  once?: boolean;
  canUse?: (s: GameState, db: Db, player: Player, spot: number) => boolean;
}

export interface CardEffects {
  trainer?: TrainerEffect;
  /** by attack name; replaces the plain "deal the printed damage" program */
  attacks?: Record<string, Step[]>;
  abilities?: Record<string, AbilityEffect>;
}

const REGISTRY = new Map<string, CardEffects>();

/** Give a card (by name, so every print shares it) its effects */
export function register(name: string, effects: CardEffects): void {
  const had = REGISTRY.get(name) ?? {};
  REGISTRY.set(name, {
    trainer: effects.trainer ?? had.trainer,
    attacks: { ...had.attacks, ...effects.attacks },
    abilities: { ...had.abilities, ...effects.abilities },
  });
}

export const effectsOf = (name: string): CardEffects | undefined => REGISTRY.get(name);

/** Program names stored in frames: "attack|Charizard ex|Burning Darkness" */
export const programName = (kind: 'attack' | 'trainer' | 'ability', card: string, key = '') => `${kind}|${card}|${key}`;
