import { describe, expect, it } from 'vitest';
import indexJson from '../../data-src/tcg/index.json';
import standardMeta from '../../data-src/tcg/meta/standard.json';
import { isBasicEnergy } from './deck';
import { deckCards, decksFromCollection } from './fromCollection';
import type { MetaFile } from './meta';
import type { TcgIndex } from './types';

const rows = new Map((indexJson as TcgIndex).cards.map((r) => [r.i, r]));
const meta = standardMeta as MetaFile;
const dragapult = meta.archetypes.find((a) => a.id === 'dragapult-ex')!;
const list = dragapult.samples[0].cards;
const notEnergy = list.filter((c) => !isBasicEnergy(rows.get(c.id)!));
const base = { meta, format: 'standard' as const, rows, decks: [] };

describe('decks from your collection', () => {
  it('puts the archetype you own a list of first, with nothing missing', () => {
    const owned = list.map((c) => ({ cardId: c.id, qty: c.count }));
    const [top] = decksFromCollection({ ...base, owned, mode: 'free' });
    expect(top.arch.id).toBe('dragapult-ex');
    expect(top.missing).toBe(0);
    expect(deckCards(top).reduce((n, c) => n + c.count, 0)).toBe(60);
  });

  it('counts what you lack as missing, and keeps the list’s print for it', () => {
    const [first, ...rest] = notEnergy;
    const owned = rest.map((c) => ({ cardId: c.id, qty: c.count }));
    const d = decksFromCollection({ ...base, owned, mode: 'free' }).find((x) => x.arch.id === 'dragapult-ex')!;
    const line = d.lines.find((l) => l.row.i === first.id)!;
    expect(line.have).toBe(0);
    expect(line.cards).toEqual([{ id: first.id, count: first.count }]);
    expect(d.missing).toBeGreaterThanOrEqual(first.count);
  });

  it('leaves out copies your decks use in free mode, and uses and names them in all mode', () => {
    const owned = list.map((c) => ({ cardId: c.id, qty: c.count }));
    const card = notEnergy[0];
    const decks = [{ id: 'd1', name: 'My old deck', cards: [{ id: card.id, count: card.count }] }];
    const free = decksFromCollection({ ...base, owned, decks, mode: 'free' }).find((x) => x.arch.id === 'dragapult-ex')!;
    const fl = free.lines.find((l) => l.row.i === card.id)!;
    expect(fl.have).toBe(0);
    expect(fl.held).toBe(card.count);
    expect(fl.inDecks).toEqual([{ deckId: 'd1', deckName: 'My old deck', count: card.count }]);

    const all = decksFromCollection({ ...base, owned, decks, mode: 'all' }).find((x) => x.arch.id === 'dragapult-ex')!;
    const al = all.lines.find((l) => l.row.i === card.id)!;
    expect(al.have).toBe(card.count);
    expect(al.inDecks[0].deckName).toBe('My old deck');
    expect(all.shared).toBe(card.count);
    expect(all.missing).toBe(0);
  });

  it('uses another print you own of the same card', () => {
    const trainer = notEnergy.find((c) => rows.get(c.id)!.c === 'T')!;
    const name = rows.get(trainer.id)!.n;
    const other = [...rows.values()].find((r) => r.n === name && r.i !== trainer.id && r.c === 'T')!;
    const d = decksFromCollection({ ...base, owned: [{ cardId: other.i, qty: 4 }, ...notEnergy.filter((c) => c !== trainer).map((c) => ({ cardId: c.id, qty: c.count }))], mode: 'free' }).find(
      (x) => x.arch.id === 'dragapult-ex',
    )!;
    const line = d.lines.find((l) => l.row.i === trainer.id)!;
    expect(line.cards[0].id).toBe(other.i);
    expect(line.have).toBe(Math.min(4, trainer.count));
  });
});
