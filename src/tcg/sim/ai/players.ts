// The computer opponent. It sees only what its player could see: before thinking about a move it re-deals the
// cards it can't know (the opponent's hand, deck and Prize cards; its own deck order and Prize cards) at random.
//   casual: the move that leads to the best-looking position right away
//   smart:  each move played forward through the opponent's next turn, several times over different deals of
//           the hidden cards, then the best average result
import { cardOf, isBasicPokemon } from '../cards';
import { baseDamage } from '../damage';
import { apply, legalActions, toAct } from '../game';
import { random, shuffle } from '../rng';
import { other } from '../zones';
import type { Action, Db, GameState, Player, Uid } from '../types';
import { evaluate } from './evaluate';

export type Level = 'casual' | 'smart';

/** A random source for the AI's own choices, separate from the game's */
export interface Rng {
  rng: number;
}
const roll = (r: Rng) => random(r as unknown as GameState);

/** A copy of the game to think with: no log, and the hidden cards re-dealt as `viewer` would have to guess them */
export function guess(s: GameState, db: Db, viewer: Player, r: Rng): GameState {
  const c: GameState = structuredClone({ ...s, log: [] });
  c.silent = true;
  const seen = new Set<Uid>(s.pending?.kind === 'choose' ? [...s.pending.options, ...(s.pending.seen ?? [])] : []);
  const redeal = (player: Player, zones: ('deck' | 'hand' | 'prizes')[]) => {
    const p = c.players[player];
    // cards on show right now (a deck being searched, a revealed hand) stay where they are
    if (zones.some((z) => p[z].some((u) => seen.has(u)))) return;
    const pool = zones.flatMap((z) => p[z]);
    const sizes = zones.map((z) => p[z].length);
    // before play starts, an opening hand always has a Basic Pokémon (that's what mulligans are for)
    for (let tries = 0; tries < 30; tries++) {
      shuffle(r as unknown as GameState, pool);
      const hand = zones.indexOf('hand');
      if (c.phase !== 'setup' || hand < 0 || p.ready) break;
      const start = sizes.slice(0, hand).reduce((a, b) => a + b, 0);
      if (pool.slice(start, start + sizes[hand]).some((u) => isBasicPokemon(cardOf(c, db, u)))) break;
    }
    let at = 0;
    zones.forEach((z, i) => {
      p[z] = pool.slice(at, at + sizes[i]);
      at += sizes[i];
    });
  };
  redeal(viewer, ['deck', 'prizes']);
  redeal(other(viewer), ['deck', 'hand', 'prizes']);
  // future coin flips and shuffles are unknown too
  c.rng = Math.floor(roll(r) * 2 ** 31);
  return c;
}

/** Copies of the same move (two copies of one card in hand) count once */
function distinct(s: GameState, options: Action[]): Action[] {
  const seen = new Set<string>();
  return options.filter((a) => {
    const key = JSON.stringify(a, (k, v) => (k === 'card' ? s.cards[v as number] : v));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---- quick play, for thinking ahead ---------------------------------------------------------------------------------

/**
 * A fast, sensible-ish move without looking ahead, for the games the smart AI plays in its head: set up the board,
 * use Trainers and Abilities, attach Energy, then attack; answer questions by taking as much as allowed.
 */
export function quickMove(s: GameState, db: Db, r: Rng): Action {
  const options = legalActions(s, db);
  if (!options.length) throw new Error(`no legal move: ${JSON.stringify({ phase: s.phase, pending: s.pending && { ...s.pending, frame: (s.pending as { frame?: { program: string; pc: number; vars: unknown } }).frame?.program } })}`);
  if (options.length === 1) return options[0];
  const q = s.pending;
  if (q?.kind === 'choose') {
    // the most picks allowed (usually the best: more cards found, more damage placed), choice random among them
    const most = Math.max(...options.map((a) => (a.type === 'choose' ? a.picks.length : 0)));
    const best = options.filter((a) => a.type === 'choose' && a.picks.length === most);
    return best[Math.floor(roll(r) * best.length)];
  }
  const weight = (a: Action): number => {
    switch (a.type) {
      case 'setup':
        return 1;
      case 'bench':
        return s.players[s.current].bench.length < 3 ? 6 : 1;
      case 'evolve':
        return 8;
      case 'attach':
        return a.spot === -1 ? 6 : 3;
      case 'trainer': {
        const t = cardOf(s, db, a.card).trainerType;
        return t === 'Supporter' ? (s.players[s.current].hand.length < 5 ? 6 : 2) : 4;
      }
      case 'ability':
      case 'handAbility':
      case 'stadium':
        return 4;
      case 'retreat':
        return 0.3;
      case 'attack':
        return 2;
      case 'end':
        return 0.2;
      default:
        return 1;
    }
  };
  // set up first; once only attacking, retreating or ending is left, attack with the hardest-hitting attack
  const setup = options.filter((a) => a.type !== 'attack' && a.type !== 'end' && a.type !== 'retreat');
  const attacks = options.filter((a) => a.type === 'attack');
  // a Supporter or search can still be worth it after everything else, but not forever: stop now and then
  if (attacks.length && (!setup.length || roll(r) < 0.12)) {
    const p = s.players[s.current];
    const dmg = (a: Action) => {
      if (a.type !== 'attack' || !p.active) return 0;
      const owner = a.from === undefined ? p.active : p.bench[a.from];
      return baseDamage(cardOf(s, db, owner.stack[owner.stack.length - 1]).attacks?.[a.index]?.damage) + roll(r);
    };
    return attacks.reduce((x, y) => (dmg(y) > dmg(x) ? y : x));
  }
  if (!setup.length) return options.find((a) => a.type === 'end') ?? options[0];
  const pool: Action[] = [...setup, ...(roll(r) < 0.08 ? options.filter((a) => a.type === 'end') : [])];
  const ws = pool.map(weight);
  let x = roll(r) * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) if ((x -= ws[i]) <= 0) return pool[i];
  return pool[pool.length - 1];
}

// ---- casual: one step ahead -----------------------------------------------------------------------------------------

/** After a move, answer the questions it raised (for anyone) the casual way, so the position can be judged */
function settle(c: GameState, db: Db, r: Rng, depth: number): void {
  for (let i = 0; i < 12 && c.pending && c.phase !== 'over'; i++) apply(c, db, depth > 0 ? casualMove(c, db, r, depth - 1) : quickMove(c, db, r));
}

/** Score a move for the player making it: play it on a guessed copy, settle any questions, judge the result */
function tryMove(s: GameState, db: Db, a: Action, me: Player, r: Rng, depth: number): number {
  const c = guess(s, db, me, r);
  apply(c, db, a);
  settle(c, db, r, depth);
  // small nudges: do something useful rather than end the turn when it's a tie, attack rather than wait
  return evaluate(c, db, me) + (a.type === 'end' ? -2 : 0);
}

export function casualMove(s: GameState, db: Db, r: Rng, depth = 1): Action {
  const me = toAct(s)!;
  const options = distinct(s, legalActions(s, db));
  if (options.length === 1) return options[0];
  let best = options[0];
  let bestScore = -Infinity;
  for (const a of options) {
    const score = tryMove(s, db, a, me, r, depth);
    if (score > bestScore) [best, bestScore] = [a, score];
  }
  return best;
}

// ---- smart: play it forward -----------------------------------------------------------------------------------------

export interface Thought {
  action: Action;
  /** average score over the playouts */
  score: number;
  /** spread of those scores, to tell real differences from luck */
  spread: number;
  playouts: number;
}

/** Play a guessed copy forward with quick moves until the end of the opponent's next turn (or the game) */
export function playout(c: GameState, db: Db, me: Player, r: Rng): number {
  const until = c.turn + (c.current === me ? 2 : 1);
  for (let i = 0; i < 400 && c.phase !== 'over' && (c.turn < until || c.pending); i++) apply(c, db, quickMove(c, db, r));
  return evaluate(c, db, me);
}

/** Every candidate move with its average result over `playouts` guessed futures */
export function think(s: GameState, db: Db, r: Rng, playouts = 8, options = distinct(s, legalActions(s, db))): Thought[] {
  const me = toAct(s)!;
  return options.map((action) => {
    const scores: number[] = [];
    for (let i = 0; i < playouts; i++) {
      const c = guess(s, db, me, r);
      apply(c, db, action);
      scores.push(playout(c, db, me, r));
    }
    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    const spread = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / scores.length);
    return { action, score: mean, spread, playouts };
  });
}

export function smartMove(s: GameState, db: Db, r: Rng, playouts = 8): Action {
  const options = distinct(s, legalActions(s, db));
  if (options.length === 1) return options[0];
  const thoughts = think(s, db, r, playouts, options);
  return thoughts.reduce((a, b) => (b.score > a.score ? b : a)).action;
}

export function aiMove(level: Level, s: GameState, db: Db, r: Rng): Action {
  return level === 'smart' ? smartMove(s, db, r) : casualMove(s, db, r);
}
