// Moves that are really the same (two copies of one card in hand, or picking either copy from a search) share a key,
// so they're thought about once and a player's move can be matched to the AI's view of it
import type { Action, GameState } from '../types';

export function actionKey(s: GameState, a: Action): string {
  const cardsChosen = s.pending?.kind === 'choose' && s.pending.from === 'cards';
  return JSON.stringify(a, (k, v) => {
    if (k === 'card') return s.cards[v as number];
    if (k === 'picks' && cardsChosen) return (v as number[]).map((u) => s.cards[u]).sort();
    return v;
  });
}

export function distinct(s: GameState, options: Action[]): Action[] {
  const seen = new Set<string>();
  return options.filter((a) => {
    const key = actionKey(s, a);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
