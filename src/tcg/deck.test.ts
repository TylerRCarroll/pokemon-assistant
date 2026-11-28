import { describe, expect, it } from 'vitest';
import indexJson from '../../data-src/tcg/index.json';
import { getCard } from './cards';
import { allPrized, choose, mulliganChance, openingChance, pAny } from './consistency';
import { analyzeDeck, validateDeck, type DeckEntry } from './deck';
import { rolesOf } from './roles';
import type { TcgIndex } from './types';

const rows = new Map((indexJson as TcgIndex).cards.map((r) => [r.i, r]));

async function entries(list: [string, number][]): Promise<DeckEntry[]> {
  return Promise.all(list.map(async ([id, count]) => ({ row: rows.get(id)!, count, card: await getCard(id) })));
}

describe('consistency', () => {
  it('computes binomial coefficients', () => {
    expect(choose(60, 7)).toBe(386206920);
    expect(choose(5, 0)).toBe(1);
    expect(choose(3, 4)).toBe(0);
  });
  it('matches the usual mulligan numbers', () => {
    // (50 C 7) / (60 C 7) and (45 C 7) / (60 C 7)
    expect(mulliganChance(10)).toBeCloseTo(99884400 / 386206920, 9);
    expect(mulliganChance(15)).toBeCloseTo(45379620 / 386206920, 9);
    expect(mulliganChance(0)).toBe(1);
  });
  it('gives the odds of seeing a card and of prizing every copy', () => {
    expect(pAny(4, 7)).toBeCloseTo(0.3995, 3);
    expect(allPrized(1)).toBeCloseTo(0.1, 6);
    expect(allPrized(2)).toBeCloseTo((6 * 5) / (60 * 59), 6);
    expect(allPrized(4)).toBeCloseTo(15 / choose(60, 4), 9);
  });
  it('conditions opening odds on keeping the hand', () => {
    // a group of Basics: holding one already means a keepable hand
    expect(openingChance(10, 10, true)).toBeCloseTo(1, 6);
    // a non-Basic is a little likelier in a kept hand than in a raw 7
    expect(openingChance(4, 10)).toBeGreaterThan(pAny(4, 7) - 0.05);
    expect(openingChance(4, 10)).toBeLessThan(1);
  });
});

describe('rolesOf', () => {
  const roles = async (id: string) => rolesOf((await getCard(id))!);
  it('reads common Trainers', async () => {
    expect(await roles('sv10.5b-085')).toContain('draw'); // Professor's Research
    expect(await roles('sv04.5-080')).toEqual(expect.arrayContaining(['draw', 'disruption'])); // Iono
    expect(await roles('me02.5-183')).toContain('gust'); // Boss's Orders
    expect(await roles('me02-123')).toContain('switch'); // Switch
    expect(await roles('me01-173')).toContain('recovery'); // Night Stretcher
    expect(await roles('sv04.5-084')).toContain('pokemonSearch'); // Nest Ball
    expect(await roles('sv04.5-235')).toContain('trainerSearch'); // Arven: an Item and a Pokémon Tool
  });
  it('reads Pokémon', async () => {
    const zard = await roles('sv04.5-054'); // Charizard ex: Infernal Reign attaches Energy, Burning Darkness hits hard
    expect(zard).toEqual(expect.arrayContaining(['energyAccel', 'energySearch', 'attacker']));
    expect(zard).not.toContain('pokemonSearch'); // "...attach them to your Pokémon" isn't searching for one
    expect(await roles('sv04.5-221')).toContain('pokemonSearch'); // Pidgeot ex: Quick Search (any card)
  });
});

describe('validateDeck', () => {
  it('flags size, copy limits across prints, and ACE SPEC / Radiant limits', async () => {
    const deck = await entries([
      ['me02.5-020', 4], // Charmander
      ['me02.5-183', 3], // Boss's Orders (two prints: 3 + 2 = 5)
      ['me02.5-256', 2],
      ['sv08.5-119', 1], // Prime Catcher (ACE SPEC)
      ['sv05-153', 1], // Master Ball (ACE SPEC)
      ['swsh10-046', 1], // Radiant Greninja
      ['swsh12.5-020', 1], // Radiant Charizard
      ['mee-002', 20], // Fire Energy: no limit
    ]);
    const issues = validateDeck(deck, 'expanded').map((i) => i.text);
    expect(issues.some((t) => /^33 cards/.test(t))).toBe(true);
    expect(issues.some((t) => /5 copies of Boss's Orders.*prints count together/.test(t))).toBe(true);
    expect(issues.some((t) => /2 ACE SPEC/.test(t))).toBe(true);
    expect(issues.some((t) => /2 Radiant/.test(t))).toBe(true);
    expect(issues.some((t) => /Fire Energy/.test(t))).toBe(false);
  });
  it('knows each format’s card pool', async () => {
    const deck = await entries([
      ['sv04.5-054', 1], // Charizard ex: G mark, Rule Box
      ['me02.5-020', 1],
    ]);
    expect(validateDeck(deck, 'standard').some((i) => /Rotated out of Standard: Charizard ex/.test(i.text))).toBe(true);
    expect(validateDeck(deck, 'expanded').some((i) => /Charizard ex/.test(i.text))).toBe(false);
    expect(validateDeck(deck, 'glc').some((i) => /Rule Box.*Charizard ex/.test(i.text))).toBe(true);
  });
  it('holds GLC to one copy and one Pokémon type', async () => {
    const deck = await entries([
      ['me02.5-020', 2], // Charmander ×2
      ['mep-039', 1], // Squirtle (Water)
    ]);
    const text = validateDeck(deck, 'glc').map((i) => i.text);
    expect(text.some((t) => /2 copies of Charmander: Gym Leader Challenge allows one/.test(t))).toBe(true);
    expect(text.some((t) => /one Pokémon type; this one has Fire, Water/.test(t))).toBe(true);
  });
  it('needs a Basic Pokémon', async () => {
    const deck = await entries([['me02.5-021', 4]]); // Charmeleon only
    expect(validateDeck(deck, 'expanded').some((i) => /No Basic Pokémon/.test(i.text))).toBe(true);
  });
});

describe('analyzeDeck', () => {
  it('counts the deck’s parts, roles, Prize liability and broken evolution lines', async () => {
    const deck = await entries([
      ['me02.5-020', 4], // Charmander
      ['sv04.5-054', 2], // Charizard ex (no Charmeleon, no Rare Candy)
      ['sv10.5b-085', 4], // Professor's Research
      ['me02.5-183', 2], // Boss's Orders
      ['sv04.5-084', 4], // Nest Ball
      ['mee-002', 10], // Fire Energy
    ]);
    const a = analyzeDeck(deck);
    expect(a.total).toBe(26);
    expect(a.basics).toBe(4);
    expect(a.roles.draw).toBe(4);
    expect(a.roles.gust).toBe(2);
    expect(a.roles.pokemonSearch).toBeGreaterThanOrEqual(4);
    expect(a.prizeLiability).toEqual({ one: 4, two: 2, three: 0 });
    expect(a.basicEnergy.Fire).toBe(10);
    expect(a.issues.some((i) => i.level === 'warning' && /Charizard ex evolves from Charmeleon/.test(i.text))).toBe(true);
  });
  it('warns about mulligans only when they get common, and says how many Basics fix it', async () => {
    const many = await entries([['me02.5-020', 10], ['mee-002', 50]]); // 10 Basics: ~26%, a normal list
    expect(analyzeDeck(many).issues.some((i) => /mulligans/.test(i.text))).toBe(false);
    const few = await entries([['me02.5-020', 4], ['mee-002', 56]]); // 4 Basics: ~40%
    const warning = analyzeDeck(few).issues.find((i) => /mulligans/.test(i.text));
    expect(warning?.text).toMatch(/^4 Basic Pokémon: \d+% .*; 14 would get it under 15%\.$/);
  });
  it('copes with free attacks, which have no cost in the data', async () => {
    const deck = await entries([['sv06-099', 4]]); // Hisuian Growlithe
    expect(deck[0].card?.attacks?.some((a) => !a.cost)).toBe(true);
    expect(() => analyzeDeck(deck)).not.toThrow();
  });
  it('lets Rare Candy stand in for a missing Stage 1', async () => {
    const deck = await entries([
      ['me02.5-020', 4],
      ['sv04.5-054', 2],
      ['me01-125', 4], // Rare Candy
    ]);
    const issue = analyzeDeck(deck).issues.find((i) => /Charmeleon/.test(i.text));
    expect(issue?.level).toBe('info');
  });
  it('warns when attacks need an Energy type the deck lacks', async () => {
    const deck = await entries([
      ['me02.5-020', 4], // Charmander (Fire attacks)
      ['mep-039', 2], // Squirtle
      ['mee-002', 8], // Fire Energy only
    ]);
    expect(analyzeDeck(deck).issues.some((i) => /No Water Energy/.test(i.text))).toBe(true);
  });
});
