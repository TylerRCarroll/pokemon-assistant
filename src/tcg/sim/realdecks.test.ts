// The engine on real tournament lists: real card data has to load, deal and play to the end
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MetaFile } from '../meta';
import type { TcgCard } from '../types';
import { buildDb } from './cards';
import { apply, legalActions, newGame } from './game';
import { random } from './rng';
import type { DeckList, GameRecord } from './types';

const dir = 'data-src/tcg/cards/';
const meta = JSON.parse(readFileSync('data-src/tcg/meta/standard.json', 'utf8')) as MetaFile;
const lists: DeckList[] = meta.archetypes
  .slice(0, 30)
  .map((a) => ({ name: a.name, cards: (a.samples[0]?.cards ?? []).flatMap((c) => Array(c.count).fill(c.id) as string[]) }))
  .filter((d) => d.cards.length === 60);
const wanted = new Set(lists.flatMap((d) => d.cards.map((id) => id.replace(/-[^-]+$/, ''))));
const db = buildDb(readdirSync(dir).filter((f) => wanted.has(f.replace('.json', ''))).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]));

describe('real decks', () => {
  it('plays random games between top Standard decks', () => {
    expect(lists.length).toBeGreaterThan(3);
    for (let i = 0; i < 80; i++) {
      const record: GameRecord = { seed: i + 1, decks: [lists[i % lists.length], lists[(i * 7 + 3) % lists.length]], actions: [] };
      const s = newGame(db, record);
      const pick = { ...s, rng: i };
      for (let n = 0; n < 5000 && s.phase !== 'over'; n++) {
        const options = legalActions(s, db);
        apply(s, db, options[Math.floor(random(pick) * options.length)]);
      }
      expect(s.phase).toBe('over');
    }
  }, 60_000);
});
