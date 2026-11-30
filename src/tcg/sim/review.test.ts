// The after-action report on a real game between two AI players
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MetaFile } from '../meta';
import type { TcgCard } from '../types';
import { casualMove, quickMove, think, type Rng } from './ai/players';
import { buildDb } from './cards';
import { apply, newGame, toAct } from './game';
import { decisions, judge, prizeWords, summarize } from './review';
import type { DeckList, GameRecord } from './types';

const dir = 'data-src/tcg/cards/';
const meta = JSON.parse(readFileSync('data-src/tcg/meta/standard.json', 'utf8')) as MetaFile;
const lists: DeckList[] = meta.archetypes
  .slice(0, 4)
  .map((a) => ({ name: a.name, cards: (a.samples[0]?.cards ?? []).flatMap((c) => Array(c.count).fill(c.id) as string[]) }))
  .filter((d) => d.cards.length === 60);
const wanted = new Set(lists.flatMap((d) => d.cards.map((id) => id.replace(/-[^-]+$/, ''))));
const db = buildDb(readdirSync(dir).filter((f) => wanted.has(f.replace('.json', ''))).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]));

// player 0 plays quickly (and makes mistakes), player 1 casually
const record: GameRecord = { seed: 21, decks: [lists[0], lists[1]], actions: [] };
const s = newGame(db, record);
const r: Rng = { rng: 8 };
for (let n = 0; n < 3000 && s.phase !== 'over'; n++) {
  const a = toAct(s) === 0 ? quickMove(s, db, r) : casualMove(s, db, r);
  record.actions.push(a);
  apply(s, db, a);
}

describe('game review', () => {
  it('finds the decisions and matches every chosen move to the AI view of it', () => {
    const points = decisions(db, record, [0]);
    expect(points.length).toBeGreaterThan(5);
    expect(points.every((d) => d.player === 0)).toBe(true);
    for (const d of points.slice(0, 12)) {
      const m = judge(db, d, think(d.state, db, { rng: d.index }, 4));
      expect(m.chosen).toBeDefined();
      expect(m.loss).toBeGreaterThanOrEqual(0);
      expect(m.text).toMatch(/^Turn \d+:/);
    }
  }, 120_000);

  it('summarizes the Prize race and the turns', () => {
    const sum = summarize(db, record, 0);
    expect(sum.prizes.length).toBeGreaterThan(3);
    const last = sum.prizes[sum.prizes.length - 1].taken;
    expect(Math.max(...last)).toBeLessThanOrEqual(6);
    expect(sum.prizedCards[0].length + sum.prizedCards[1].length).toBeLessThanOrEqual(12);
    for (const n of sum.notes) expect(n.text.length).toBeGreaterThan(10);
  });

  it('puts losses in Prize cards', () => {
    expect(prizeWords(10)).toBe('a little');
    expect(prizeWords(60)).toBe('about half a Prize card');
    expect(prizeWords(130)).toBe('about a Prize card');
    expect(prizeWords(250)).toBe('about 2 Prize cards');
  });
});
