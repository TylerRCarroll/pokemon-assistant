import { describe, expect, it } from 'vitest';
import indexJson from '../../data-src/tcg/index.json';
import { SETS } from './cards';
import { DeckResolver, exportDeck, normName } from './decklist';
import type { TcgIndex } from './types';

const rows = (indexJson as TcgIndex).cards;
const byId = new Map(rows.map((r) => [r.i, r]));
const resolver = new DeckResolver(rows, SETS);

const LIST = `Pokémon: 7
4 Dreepy TWM 128
2 Drakloak TWM 129
1 Dragapult ex TWM 130

Trainer: 9
4 Ultra Ball SVI 196
4 Professor's Research
1 Prime Catcher TEF 157

Energy: 9
5 Basic {P} Energy SVE 5
4 Fire Energy MEE 2
`;

describe('normName', () => {
  it('treats Basic {P} Energy, Basic Psychic Energy and Psychic Energy alike', () => {
    expect(normName('Basic {P} Energy')).toBe(normName('Psychic Energy'));
    expect(normName('Basic Psychic Energy')).toBe(normName('Psychic Energy'));
    expect(normName('Flabébé')).toBe('flabebe');
  });
});

describe('DeckResolver.parse', () => {
  const parsed = resolver.parse(LIST, 'standard');
  const named = (id: string) => byId.get(id)?.n;

  it('matches set code and number exactly', () => {
    expect(parsed.cards).toContainEqual({ id: 'sv06-128', count: 4 });
    expect(parsed.cards).toContainEqual({ id: 'sv01-196', count: 4 });
    expect(parsed.cards).toContainEqual({ id: 'sv05-157', count: 1 });
  });
  it('resolves name-only lines to a print legal in the format', () => {
    const research = parsed.cards.find((c) => named(c.id) === "Professor's Research");
    expect(research?.count).toBe(4);
  });
  it('finds Basic Energy written with a symbol', () => {
    const psychic = parsed.cards.find((c) => normName(named(c.id) ?? '') === 'psychicenergy');
    expect(psychic?.count).toBe(5);
    expect(parsed.cards.reduce((n, c) => n + c.count, 0)).toBe(25);
  });
  it('reports lines it can’t match instead of dropping them', () => {
    const odd = resolver.parse('4 Totally Fake Card XYZ 1\nnot a card line at all\n2 Ultra Ball', 'standard');
    expect(odd.unmatched).toEqual(['4 Totally Fake Card XYZ 1', 'not a card line at all']);
    expect(odd.cards).toHaveLength(1);
  });
  it('flags a line whose number points at a different card', () => {
    const wrong = resolver.parse('4 Ultra Ball SVI 1');
    expect(wrong.cards[0].id).toBe('sv01-196');
    expect(wrong.guessed).toHaveLength(1);
  });
  it('reads abbreviated Energy names on the right print', () => {
    const unit = resolver.parse('2 Unit Energy FDY FLI 118');
    expect(unit.unmatched).toEqual([]);
    expect(byId.get(unit.cards[0].id)?.n).toMatch(/^Unit Energy/);
    expect(unit.cards[0].id).toBe('sm6-118');
  });
  it('reads TCG Live promo codes', () => {
    const promo = resolver.parse('1 Mimikyu ex PR-SV 4');
    expect(promo.cards).toEqual([{ id: 'svp-004', count: 1 }]);
    expect(promo.guessed).toEqual([]);
  });
});

describe('exportDeck', () => {
  it('writes sections with totals and round-trips through the parser', () => {
    const { cards } = resolver.parse(LIST, 'standard');
    const text = exportDeck(cards, byId, resolver);
    expect(text).toMatch(/^Pokémon: 7\n4 Dreepy TWM 128\n/);
    expect(text).toContain('4 Ultra Ball SVI 196');
    expect(text).toContain('Energy: 9');
    const again = resolver.parse(text, 'standard');
    expect(again.unmatched).toEqual([]);
    expect(again.guessed).toEqual([]);
    expect(new Map(again.cards.map((c) => [c.id, c.count]))).toEqual(new Map(cards.map((c) => [c.id, c.count])));
  });
});
