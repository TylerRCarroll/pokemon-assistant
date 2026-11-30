// A few AI workers: one plays the computer's moves; for a hint (or a game review) a position's moves are shared out
// between all of them and the results put back together.
// Every request either answers or fails with a reason: a worker that won't start or crashes, or thinking that runs
// past the time limit, rejects instead of leaving the page waiting. Where workers can't run at all, the work is
// done on the page itself.
import { legalActions } from '../game';
import type { Action, Db, GameState } from '../types';
import { casualMove, smartMove, think, type Level, type Thought } from './players';
import { distinct } from './keys';
import type { AiReply, AiRequest } from './worker';

let nextId = 1;
const seed = () => Math.floor(Math.random() * 2 ** 31);

/** How long one request may take before it's called stuck */
export const TIME_LIMIT_MS = 60_000;

export class AiPool {
  private workers: Worker[] = [];
  /** requests waiting on an answer: stopping the pool fails them all at once */
  private pending = new Set<(e: Error) => void>();
  private db?: Db;
  /** workers failed to start here: think on the page instead */
  private noWorkers = typeof Worker === 'undefined';
  readonly size: number;

  constructor(size = Math.max(1, Math.min(6, (globalThis.navigator?.hardwareConcurrency || 4) - 1))) {
    this.size = size;
  }

  private ensure(): Worker[] {
    if (this.noWorkers) return [];
    try {
      while (this.workers.length < this.size) {
        const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
        if (this.db) w.postMessage({ kind: 'init', id: 0, db: this.db } satisfies AiRequest);
        this.workers.push(w);
      }
    } catch (e) {
      console.warn('AI workers unavailable, thinking on the page instead', e);
      this.stop();
      this.noWorkers = true;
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
      const done = () => {
        clearTimeout(timer);
        this.pending.delete(fail);
        w.removeEventListener('message', onMessage);
        w.removeEventListener('error', onError);
        w.removeEventListener('messageerror', onError);
      };
      const fail = (err: Error) => {
        done();
        reject(err);
      };
      this.pending.add(fail);
      const onMessage = (e: MessageEvent<AiReply>) => {
        if (e.data.id !== req.id) return;
        done();
        if (e.data.error) reject(new Error(e.data.error));
        else resolve(e.data);
      };
      // a worker that fails to load or crashes never answers: say so
      const onError = (e: Event) => {
        e.preventDefault?.();
        fail(new Error(`the AI worker failed${e instanceof ErrorEvent && e.message ? `: ${e.message}` : ''}`));
        this.stop();
      };
      const timer = setTimeout(() => {
        fail(new Error(`no answer after ${TIME_LIMIT_MS / 1000} seconds`));
        this.stop();
      }, TIME_LIMIT_MS);
      w.addEventListener('message', onMessage);
      w.addEventListener('error', onError);
      w.addEventListener('messageerror', onError);
      w.postMessage(req);
    });
  }

  /** The computer's move in this position */
  async move(s: GameState, level: Level, playouts = 32): Promise<Action> {
    const [w] = this.ensure();
    const r = { rng: seed() };
    if (!w) return level === 'smart' ? smartMove(s, this.db!, r, Math.min(playouts, 12)) : casualMove(s, this.db!, r);
    const reply = await this.ask(w, { kind: 'move', id: nextId++, s: { ...s, log: [] }, level, seed: r.rng, playouts });
    return reply.action!;
  }

  /** Every move in this position, scored by playing it forward, best first */
  async think(s: GameState, playouts = 48): Promise<Thought[]> {
    const workers = this.ensure();
    const options = distinct(s, legalActions(s, this.db!));
    // no workers: think on the page, more briefly
    if (!workers.length) return think(s, this.db!, { rng: seed() }, Math.min(playouts, 12), options).sort((a, b) => b.score - a.score);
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
    for (const fail of [...this.pending]) fail(new Error('stopped'));
  }
}
