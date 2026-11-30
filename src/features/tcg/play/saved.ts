// Finished games, kept on this device for review (the last 10). The key has no colon, so it stays out of the
// gist sync and backups: games are big and only useful where they were played.
import type { GameRecord, Player } from '../../../tcg/sim/types';

export interface SavedGame {
  id: string;
  date: number;
  record: GameRecord;
  names: [string, string];
  mode: 'practice' | 'computer' | 'hotseat';
  level?: 'casual' | 'smart';
  winner?: Player | 'draw';
  reason?: string;
  turns: number;
}

const KEY = 'pokeplanner-tcg-games';
const KEEP = 10;

export function loadGames(): SavedGame[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as SavedGame[];
  } catch {
    return [];
  }
}

export function saveGame(game: SavedGame): void {
  try {
    const games = [game, ...loadGames().filter((g) => g.id !== game.id)].slice(0, KEEP);
    localStorage.setItem(KEY, JSON.stringify(games));
  } catch {
    // storage full or blocked: the game just isn't kept
  }
}

export function deleteGame(id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(loadGames().filter((g) => g.id !== id)));
  } catch {
    // nothing to do
  }
}
