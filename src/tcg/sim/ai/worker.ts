// A background thread for the TCG AI, so thinking doesn't freeze the page
import { prepare } from '../effects/compileCard';
import { casualMove, smartMove, think, type Level, type Thought } from './players';
import type { Action, Db, GameState } from '../types';

export type AiRequest =
  | { kind: 'init'; id: number; db: Db }
  | { kind: 'move'; id: number; s: GameState; level: Level; seed: number; playouts: number }
  /** score some of the moves (the pool shares a position's moves out between workers) */
  | { kind: 'think'; id: number; s: GameState; options: Action[]; seed: number; playouts: number };

export type AiReply = { id: number; action?: Action; thoughts?: Thought[]; error?: string };

let db: Db = {};

self.onmessage = (e: MessageEvent<AiRequest>) => {
  const m = e.data;
  try {
    if (m.kind === 'init') {
      db = m.db;
      // compiled card effects live in each thread's own registry
      prepare(db);
      return post({ id: m.id });
    }
    const r = { rng: m.seed };
    if (m.kind === 'move') return post({ id: m.id, action: m.level === 'smart' ? smartMove(m.s, db, r, m.playouts) : casualMove(m.s, db, r) });
    post({ id: m.id, thoughts: think(m.s, db, r, m.playouts, m.options) });
  } catch (err) {
    post({ id: m.id, error: err instanceof Error ? err.message : String(err) });
  }
};

const post = (reply: AiReply) => (self as unknown as Worker).postMessage(reply);
