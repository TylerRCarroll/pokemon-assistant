// A few AI workers: one plays the computer's moves; for a hint (or a game review) a position's moves are shared out
// between all of them and the results put back together.
import { legalActions } from '../game';
import type { Action, Db, GameState } from '../types';
import type { Level, Thought } from './players';
import type { AiReply, AiRequest } from './worker';

let nextId = 1;
const seed = () => Math.floor(Math.random() * 2 ** 31);

/** Moves that are really the same (two copies of one card) count once */
function distinct(s: GameState, options: Action[]): Action[] {
  const seen = new Set<string>();
  return options.filter((a) => {
    const key = JSON.stringify(a, (k, v) => (k === 'card' ? s.cards[v as number] : v));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export class AiPool {
  private workers: Worker[] = [];
  private db?: Db;
  readonly size: number;

  constructor(size = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1))) {
    this.size = size;
  }

  private ensure(): Worker[] {
    while (this.workers.length < this.size) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      if (this.db) w.postMessage({ kind: 'init', id: 0, db: this.db } satisfies AiRequest);
      this.workers.push(w);
    }
    return this.workers;
  }

  /** The card list for the games to come */
  init(db: Db) {
    this.db = db;
    for (const w of this.workers) w.postMessage({ kind: 'init', id: 0, db } satisfies AiRequest);
  }

  private ask(w: Worker, req: AiRequest): Promise<AiReply> {
    return new Promise((resolve, reject) => {
      const on = (e: MessageEvent<AiReply>) => {
        if (e.data.id !== req.id) return;
        w.removeEventListener('message', on);
        if (e.data.error) reject(new Error(e.data.error));
        else resolve(e.data);
      };
      w.addEventListener('message', on);
      w.postMessage(req);
    });
  }

  /** The computer's move in this position */
  async move(s: GameState, level: Level, playouts = 32): Promise<Action> {
    const [w] = this.ensure();
    const reply = await this.ask(w, { kind: 'move', id: nextId++, s: { ...s, log: [] }, level, seed: seed(), playouts });
    return reply.action!;
  }

  /** Every move in this position, scored by playing it forward, best first */
  async think(s: GameState, playouts = 48): Promise<Thought[]> {
    const workers = this.ensure();
    const options = distinct(s, legalActions(s, this.db!));
    const parts = workers.map((_, i) => options.filter((_, j) => j % workers.length === i)).filter((p) => p.length);
    const replies = await Promise.all(
      parts.map((part, i) => this.ask(workers[i], { kind: 'think', id: nextId++, s: { ...s, log: [] }, options: part, seed: seed(), playouts })),
    );
    return replies.flatMap((r) => r.thoughts ?? []).sort((a, b) => b.score - a.score);
  }

  /** Stop everything (the workers are rebuilt on the next request) */
  stop() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}
