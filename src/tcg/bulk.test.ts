import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import indexJson from '../../data-src/tcg/index.json';
import { bySet, checkFinishes, finishDataKnown, parseBulk, retryText, totals } from './bulk';
import { SETS } from './cards';
import { DeckResolver } from './decklist';
import type { TcgCard, TcgIndex } from './types';

const rows = (indexJson as TcgIndex).cards;
const byId = new Map(rows.map((r) => [r.i, r]));
const resolver = new DeckResolver(rows, SETS);
const name = (id: string) => byId.get(id)?.n;
const setCards = (id: string) => JSON.parse(readFileSync(`data-src/tcg/cards/${id}.json`, 'utf8')) as TcgCard[];

describe('bulk collection import', () => {
  it('reads sets, numbers, finishes in any case, and copies', () => {
    const r = parseBulk(
      `[twm] // Twilight Masquerade
128
128
129 h
130 RH x2
[SVI]
196 rv
`,
      resolver,
    );
    expect(r.problems).toEqual([]);
    const got = totals(r.items).map((e) => `${e.qty} ${name(e.cardId)} ${e.variant}`).sort();
    expect(got).toEqual(['1 Drakloak holo', '1 Ultra Ball reverse', '2 Dragapult ex reverse', '2 Dreepy normal']);
    expect(bySet(r.items).map((s) => [s.header, s.copies, s.holo, s.reverse])).toEqual([
      ['[TWM]', 5, 1, 2],
      ['[SVI]', 1, 0, 1],
    ]);
  });

  it('takes several cards on a line, with leading zeros or without', () => {
    const r = parseBulk('[TWM]\n128, 0129 130 H\n', resolver);
    expect(r.items.map((e) => `${name(e.cardId)} ${e.variant}`).sort()).toEqual(['Dragapult ex holo', 'Drakloak normal', 'Dreepy normal']);
  });

  it('sends back what it can’t place, under its set line, ready to fix and add again', () => {
    const r = parseBulk('128\n[NOPE]\n1 H\n[TWM]\n999 RH\n128 banana\n129 998\n', resolver);
    expect(r.problems.map((p) => [p.line, p.why])).toEqual([
      [1, 'no set yet: start with a line like [ASC]'],
      [2, 'no set with the code NOPE'],
      [3, 'no set with the code NOPE'],
      [5, 'no card 999 in TWM'],
      [6, 'didn\'t understand "banana"'],
      [7, 'no card 998 in TWM'],
    ]);
    // 129 on the last line still goes in; only 998 comes back
    expect(r.items.map((e) => name(e.cardId))).toEqual(['Drakloak']);
    expect(retryText(r.problems)).toBe(
      [
        '128 // no set yet: start with a line like [ASC]',
        '[NOPE]',
        '1 H // no set with the code NOPE',
        '[TWM]',
        '999 RH // no card 999 in TWM',
        '128 banana // didn\'t understand "banana"',
        '998 // no card 998 in TWM',
      ].join('\n'),
    );
    // the comments are ignored when it's read again
    expect(parseBulk(retryText(r.problems), resolver).problems.length).toBe(r.problems.length);
  });

  it('never matches a lettered number to a plain one', () => {
    expect(parseBulk('[TWM]\nTG05\n', resolver).items).toEqual([]);
  });

  it('checks each card comes in the finish asked for, where the data says', () => {
    const asc = setCards('me02.5');
    const cards = new Map(asc.map((c) => [c.id, c]));
    // 001 comes in normal and reverse; 003 (a Double rare) only in holo
    const r = checkFinishes(parseBulk('[ASC]\n001 RH\n001 H\n003\n', resolver), (id) => cards.get(id), () => finishDataKnown(asc));
    expect(r.items.map((e) => `${e.cardId} ${e.variant}`)).toEqual(['me02.5-001 reverse', 'me02.5-003 holo']);
    expect(r.items[1].note).toMatch(/only comes in holo/);
    expect(r.problems.map((p) => p.why)).toEqual([expect.stringMatching(/comes in normal and reverse holo, not holo/)]);
  });

  it("doesn't check sets whose finish data is only a placeholder", () => {
    expect(finishDataKnown(setCards('me06'))).toBe(false);
    expect(finishDataKnown(setCards('me02.5'))).toBe(true);
  });
});
