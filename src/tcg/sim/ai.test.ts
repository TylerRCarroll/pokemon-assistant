// The AI on real tournament lists: legal moves only, games that finish, guesses that don't peek
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MetaFile } from '../meta';
import type { TcgCard } from '../types';
import { casualMove, guess, quickMove, smartMove, type Rng } from './ai/players';
import { evaluate } from './ai/evaluate';
import { buildDb } from './cards';
import { apply, newGame, toAct } from './game';
import type { DeckList, GameState } from './types';

const dir = 'data-src/tcg/cards/';
const meta = JSON.parse(readFileSync('data-src/tcg/meta/standard.json', 'utf8')) as MetaFile;
const lists: DeckList[] = meta.archetypes
  .slice(0, 10)
  .map((a) => ({ name: a.name, cards: (a.samples[0]?.cards ?? []).flatMap((c) => Array(c.count).fill(c.id) as string[]) }))
  .filter((d) => d.cards.length === 60);
const wanted = new Set(lists.flatMap((d) => d.cards.map((id) => id.replace(/-[^-]+$/, ''))));
const db = buildDb(readdirSync(dir).filter((f) => wanted.has(f.replace('.json', ''))).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]));

function play(i: number, first: typeof casualMove, second: typeof casualMove): GameState {
  const s = newGame(db, { seed: 500 + i, decks: [lists[i % lists.length], lists[(i + 4) % lists.length]] });
  const r: Rng = { rng: i };
  for (let n = 0; n < 3000 && s.phase !== 'over'; n++) apply(s, db, (toAct(s) === 0 ? first : second)(s, db, r));
  return s;
}

describe('AI', () => {
  it('plays whole games with legal moves only (apply throws on anything else)', () => {
    for (let i = 0; i < 6; i++) expect(play(i, casualMove, quickMove).phase).toBe('over');
  }, 60_000);

  it('the smart AI finishes games too', () => {
    expect(play(1, (s, d, r) => smartMove(s, d, r, 4), casualMove).phase).toBe('over');
  }, 60_000);

  it('guesses hidden cards without changing what can be seen', () => {
    const s = play(2, quickMove, quickMove);
    // a fresh game in progress: take the position a few moves in
    const g = newGame(db, { seed: 9, decks: [lists[0], lists[1]] });
    const r: Rng = { rng: 3 };
    for (let n = 0; n < 40 && g.phase !== 'over'; n++) apply(g, db, quickMove(g, db, r));
    const me = toAct(g)!;
    const c = guess(g, db, me, r);
    for (const p of [0, 1] as const) {
      for (const z of ['deck', 'hand', 'prizes', 'discard'] as const) expect(c.players[p][z].length).toBe(g.players[p][z].length);
      expect(c.players[p].active).toEqual(g.players[p].active);
      expect(c.players[p].discard).toEqual(g.players[p].discard);
    }
    // its own hand is known to it; the opponent's isn't
    expect(c.players[me].hand).toEqual(g.players[me].hand);
    expect(c.silent).toBe(true);
    expect(s.phase).toBe('over');
  }, 60_000);

  it('thinks on the page when background workers are unavailable', async () => {
    const { AiPool } = await import('./ai/pool');
    expect(typeof Worker).toBe('undefined');
    const s = newGame(db, { seed: 12, decks: [lists[0], lists[1]] });
    const r: Rng = { rng: 2 };
    while (s.phase === 'setup' || toAct(s) !== 0) apply(s, db, quickMove(s, db, r));
    const pool = new AiPool();
    pool.init(db);
    const thoughts = await pool.think(s, 4);
    expect(thoughts.length).toBeGreaterThan(0);
    expect(thoughts[0].score).toBeGreaterThanOrEqual(thoughts[thoughts.length - 1].score);
    expect(await pool.move(s, 'casual')).toBeDefined();
  }, 60_000);

  it('scores a win above everything and a lead in Prize cards above a level game', () => {
    const s = newGame(db, { seed: 4, decks: [lists[0], lists[1]] });
    const r: Rng = { rng: 5 };
    while (s.phase === 'setup') apply(s, db, quickMove(s, db, r));
    const level = evaluate(s, db, 1);
    s.players[1].prizes.pop();
    s.players[1].prizes.pop();
    expect(evaluate(s, db, 1)).toBeGreaterThan(level);
    s.phase = 'over';
    s.winner = 0;
    expect(evaluate(s, db, 0)).toBe(10_000);
  });
});
