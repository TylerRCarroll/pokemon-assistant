// Pit the TCG AI levels against each other on top Standard lists, each deck played by both sides:
// `npx tsx scripts/sim-arena.ts <playerA> <playerB> [games]`, players: random, quick, casual, smart
import { readdirSync, readFileSync } from 'node:fs';
import type { MetaFile } from '../src/tcg/meta';
import type { TcgCard } from '../src/tcg/types';
import { buildDb } from '../src/tcg/sim/cards';
import { apply, legalActions, newGame, toAct } from '../src/tcg/sim/game';
import { casualMove, quickMove, smartMove, type Rng } from '../src/tcg/sim/ai/players';
import { random } from '../src/tcg/sim/rng';
import type { Action, Db, DeckList, GameState } from '../src/tcg/sim/types';

const dir = 'data-src/tcg/cards/';
const meta = JSON.parse(readFileSync('data-src/tcg/meta/standard.json', 'utf8')) as MetaFile;
const lists: DeckList[] = meta.archetypes
  .slice(0, 12)
  .map((a) => ({ name: a.name, cards: (a.samples[0]?.cards ?? []).flatMap((c) => Array(c.count).fill(c.id) as string[]) }))
  .filter((d) => d.cards.length === 60);
const db = buildDb(readdirSync(dir).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]));

type Player = (s: GameState, db: Db, r: Rng) => Action;
const PLAYERS: Record<string, Player> = {
  random: (s, db, r) => {
    const o = legalActions(s, db);
    return o[Math.floor(random(r as unknown as GameState) * o.length)];
  },
  quick: quickMove,
  casual: (s, db, r) => casualMove(s, db, r),
  smart: (s, db, r) => smartMove(s, db, r, Number(process.env.PLAYOUTS ?? 8)),
};
const [a, b] = [process.argv[2] ?? 'casual', process.argv[3] ?? 'quick'];
const games = Number(process.argv[4] ?? 20);
let wins = 0;
let draws = 0;
const time = { [a]: 0, [b]: 0 };
const moves = { [a]: 0, [b]: 0 };
let turns = 0;
for (let i = 0; i < games; i++) {
  // same pairing twice with the sides swapped, so neither player keeps the better deck
  const pair = Math.floor(i / 2);
  const decks: [DeckList, DeckList] = [lists[pair % lists.length], lists[(pair * 5 + 3) % lists.length]];
  const aSide = i % 2;
  const s = newGame(db, { seed: 1000 + pair, decks });
  const r: Rng = { rng: 77 + i };
  for (let n = 0; n < 3000 && s.phase !== 'over'; n++) {
    const who = toAct(s)! === aSide ? a : b;
    const t = performance.now();
    const move = PLAYERS[who](s, db, r);
    time[who] += performance.now() - t;
    moves[who]++;
    apply(s, db, move);
  }
  turns += s.turn;
  if (s.winner === 'draw' || s.phase !== 'over') draws++;
  else if (s.winner === aSide) wins++;
  process.stdout.write(s.winner === aSide ? 'W' : s.winner === 'draw' ? '=' : 'L');
}
console.log(`\n${a} vs ${b}: ${wins} wins, ${games - wins - draws} losses, ${draws} draws in ${games} games (avg ${(turns / games).toFixed(1)} turns)`);
for (const p of [a, b]) console.log(`${p}: ${(time[p] / Math.max(1, moves[p])).toFixed(2)}ms a move over ${moves[p]} moves`);
