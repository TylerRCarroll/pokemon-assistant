// The after-action report: which of a player's decisions the AI would have made differently (and by how much),
// plus patterns that need no search, like turns ended without attaching Energy.
import { actionKey, distinct } from './ai/keys';
import type { Thought } from './ai/players';
import { cardOf } from './cards';
import { describe } from './describe';
import { apply, legalActions, newGame, toAct } from './game';
import type { Action, Db, GameRecord, GameState, Player } from './types';

/** A point in the game where a player had more than one thing they could do */
export interface Decision {
  /** index into the record's actions */
  index: number;
  turn: number;
  player: Player;
  /** the position before the move (log trimmed) */
  state: GameState;
  chosen: Action;
  /** what the player did later the same turn, by card-level description: playing the "better" move a little later
   *  is just a different order, not a mistake */
  later: string[];
}

/** Every real decision the given players made, in order */
export function decisions(db: Db, record: GameRecord, players: Player[]): Decision[] {
  const s = newGame(db, record);
  const out: Decision[] = [];
  record.actions.forEach((a, index) => {
    const who = toAct(s);
    const label = describe(s, db, a);
    // this move happened later in the turns of the decisions before it
    for (const d of out) if (d.turn === s.turn && d.player === who) d.later.push(label);
    // setup is a guess either way; only choices with options are worth a look
    if (who !== undefined && players.includes(who) && s.phase === 'play' && distinct(s, legalActions(s, db)).length > 1)
      out.push({ index, turn: s.turn, player: who, state: structuredClone({ ...s, log: [] }), chosen: a, later: [] });
    apply(s, db, a);
  });
  return out;
}

/** The value of one Prize card in the evaluator's points (see ai/evaluate.ts) */
export const PRIZE_POINTS = 120;

export interface Moment {
  decision: Decision;
  /** what the player did, as the AI scored it (undefined if it couldn't be matched) */
  chosen?: Thought;
  best: Thought;
  /** points lost against the best move (0 when the player found it) */
  loss: number;
  /** how far apart two moves have to be before it's more than the playouts' luck */
  noise: number;
  /** a clear mistake: worth showing in the report */
  flagged: boolean;
  /** "Turn 5: you played Iono; Boss's Orders on Dreepy looks better (about half a Prize card)" */
  text: string;
}

/** Turn the AI's scores for a decision into a verdict */
export function judge(db: Db, d: Decision, thoughts: Thought[]): Moment {
  const sorted = [...thoughts].sort((a, b) => b.score - a.score);
  const best = sorted[0];
  const key = actionKey(d.state, d.chosen);
  const chosen = sorted.find((t) => actionKey(d.state, t.action) === key);
  const loss = chosen ? Math.max(0, best.score - chosen.score) : 0;
  const noise = chosen ? (best.spread + chosen.spread) / Math.sqrt(Math.max(1, best.playouts)) : Infinity;
  const did = describe(d.state, db, d.chosen);
  const better = describe(d.state, db, best.action);
  // the better move was made anyway a moment later: a matter of order, not a mistake
  const reordered = d.later.includes(better);
  // flag only what clears the noise twice over and matters (a tenth of a Prize card or more)
  const flagged = !!chosen && chosen !== best && !reordered && loss > 2 * noise && loss >= PRIZE_POINTS / 10;
  let text = `Turn ${d.turn}: "${did}" was as good as anything.`;
  if (flagged && chosen) {
    // when whole games were won or lost in the playouts, say so in games: points can't be read as Prize cards then
    const n = best.playouts;
    if (chosen.losses > best.losses || chosen.wins < best.wins)
      text = `Turn ${d.turn}: you chose "${did}". "${better}" was safer: in the computer's playouts your move lost ${chosen.losses} of ${n} games and won ${chosen.wins}, against ${best.losses} lost and ${best.wins} won.`;
    else text = `Turn ${d.turn}: you chose "${did}". "${better}" looks better, by ${prizeWords(loss)}.`;
  }
  return { decision: d, chosen, best, loss, noise, flagged, text };
}

/**
 * The moments worth showing: flagged ones, biggest first, keeping only the biggest when one turn gets the same
 * advice several times ("play Boss's Orders" before each of three other moves)
 */
export function keyMoments(moments: Moment[], db: Db): Moment[] {
  const best = new Map<string, Moment>();
  for (const m of moments) {
    if (!m.flagged) continue;
    const key = `${m.decision.player}|${m.decision.turn}|${describe(m.decision.state, db, m.best.action)}`;
    const had = best.get(key);
    if (!had || m.loss > had.loss) best.set(key, m);
  }
  return [...best.values()].sort((a, b) => b.loss - a.loss);
}

/** A loss in points, in Prize cards ("about half a Prize card") */
export function prizeWords(points: number): string {
  const p = points / PRIZE_POINTS;
  if (p < 0.2) return 'a little';
  if (p < 0.4) return 'about a quarter of a Prize card';
  if (p < 0.65) return 'about half a Prize card';
  if (p < 0.9) return 'most of a Prize card';
  if (p < 1.4) return 'about a Prize card';
  return `about ${Math.round(p)} Prize cards`;
}

// ---- patterns, no search needed --------------------------------------------------------------------------------------

export interface Note {
  turn: number;
  text: string;
}

export interface Summary {
  notes: Note[];
  /** Prize cards each player had taken at the end of each turn */
  prizes: { turn: number; taken: [number, number] }[];
  /** what was left in each player's Prize cards when the game ended */
  prizedCards: [string[], string[]];
}

/** Notes on a player's turns from the game itself: chances to attach, play a Supporter or attack that went unused */
export function summarize(db: Db, record: GameRecord, player: Player): Summary {
  const s = newGame(db, record);
  const notes: Note[] = [];
  const prizes: Summary['prizes'] = [];
  let lastTurn = 0;
  for (const a of record.actions) {
    if (s.turn !== lastTurn && s.phase === 'play') {
      if (lastTurn) prizes.push({ turn: lastTurn, taken: [6 - s.players[0].prizes.length, 6 - s.players[1].prizes.length] });
      lastTurn = s.turn;
    }
    // ending the turn by choice: what was still possible?
    if (a.type === 'end' && toAct(s) === player && s.current === player) {
      const options = legalActions(s, db);
      const could = (t: Action['type'], test?: (x: Action) => boolean) => options.some((x) => x.type === t && (!test || test(x)));
      const missed: string[] = [];
      if (could('attach')) missed.push('attach Energy');
      if (could('trainer', (x) => x.type === 'trainer' && cardOf(s, db, x.card).trainerType === 'Supporter')) missed.push('play a Supporter');
      if (could('attack')) missed.push('attack');
      if (missed.length) notes.push({ turn: s.turn, text: `Ended the turn without choosing to ${list(missed)}, which you could have.` });
    }
    apply(s, db, a);
  }
  if (lastTurn) prizes.push({ turn: lastTurn, taken: [6 - s.players[0].prizes.length, 6 - s.players[1].prizes.length] });
  const prizedCards = s.players.map((p) => p.prizes.map((u) => cardOf(s, db, u).name).sort()) as [string[], string[]];
  // key cards stuck in the Prize cards: Pokémon and Supporters the deck plays few of
  const deck = record.decks[player].cards.map((id) => db[id]?.name);
  const stuck = [...new Set(prizedCards[player])].filter((n) => {
    const copies = deck.filter((x) => x === n).length;
    const c = Object.values(db).find((x) => x.name === n);
    return copies > 0 && prizedCards[player].filter((x) => x === n).length === copies && (c?.category === 'Pokemon' || c?.trainerType === 'Supporter');
  });
  if (stuck.length) notes.push({ turn: s.turn, text: `Every copy of ${list(stuck, 'and')} was in your Prize cards, so you never could have drawn it.` });
  return { notes, prizes, prizedCards };
}

const list = (xs: string[], joiner = 'or') => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${joiner} ${xs[xs.length - 1]}`);
