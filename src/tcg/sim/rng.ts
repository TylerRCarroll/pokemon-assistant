// Seeded randomness kept in the game state, so a game replays exactly from its seed and actions
import type { GameState } from './types';

/** Next number in [0, 1), advancing state.rng (mulberry32) */
export function random(s: GameState): number {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const flip = (s: GameState): boolean => random(s) < 0.5;

export function shuffle<T>(s: GameState, list: T[]): void {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random(s) * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
}
