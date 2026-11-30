// Expanded and Gym Leader Challenge: compiled Trainer and Ability text, once-a-game GX attacks and VSTAR Powers,
// rule-changing Stadiums, and random games on real lists
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MetaFile } from '../meta';
import type { TcgCard } from '../types';
import { buildDb } from './cards';
import { compileAbility, compileTrainer, prepare } from './effects/compileCard';
import { apply, legalActions, newGame, retreatCost } from './game';
import { random } from './rng';
import { ACTIVE } from './types';
import type { DeckList, GameState, Player } from './types';

const dir = 'data-src/tcg/cards/';
const all = readdirSync(dir).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]);
const db = buildDb(all);
// a real game registers compiled card text in newGame; positions built by hand need it done up front
prepare(db);
const idOf = new Map<string, string>();
for (const c of all) if (c.legal.expanded && !idOf.has(c.name)) idOf.set(c.name, c.id);
const id = (name: string) => idOf.get(name) ?? (() => { throw new Error(`no card ${name}`); })();

/** A game in progress with zones by card name; player 0 to act */
function scene(me: { active: string; bench?: string[]; hand?: string[]; energy?: string[]; deck?: string[]; tool?: string }, them: { active: string; bench?: string[]; hand?: string[] }, stadium?: string): GameState {
  const s: GameState = {
    cards: [],
    players: [blank(), blank()],
    turn: 3,
    current: 0,
    first: 0,
    phase: 'play',
    flags: { energy: false, supporter: false, retreated: false, stadium: false, used: [] },
    lasting: [],
    rng: 5,
    log: [],
  };
  const add = (name: string) => s.cards.push(id(name)) - 1;
  const sides = [me, them] as const;
  sides.forEach((o, i) => {
    const p = s.players[i];
    p.active = { stack: [add(o.active)], energy: ('energy' in o ? (o.energy ?? []) : []).map(add), damage: 0, conditions: [], since: 0, tool: 'tool' in o && o.tool ? add(o.tool) : undefined };
    p.bench = (o.bench ?? []).map((n) => ({ stack: [add(n)], energy: [], damage: 0, conditions: [], since: 0 }));
    p.hand = (o.hand ?? []).map(add);
    p.deck = ('deck' in o && o.deck ? o.deck : Array(20).fill('Basic Psychic Energy')).map(add);
    p.prizes = Array.from({ length: 6 }, () => add('Basic Psychic Energy'));
    p.ready = true;
  });
  if (stadium) s.stadium = { uid: add(stadium), owner: 1 };
  return s;
}
function blank() {
  return { deck: [], hand: [], discard: [], prizes: [], lostZone: [], bench: [], mulligans: 0, ready: false };
}
const name = (s: GameState, u: number) => db[s.cards[u]].name;
const inHand = (s: GameState, n: string) => s.players[0].hand.find((u) => name(s, u) === n)!;
const answer = (s: GameState, picks: number[]) => apply(s, db, { type: 'choose', player: s.pending!.player as Player, picks });

describe('compiled Trainers and Abilities', () => {
  it('reads costs, searches and conditions', () => {
    expect(compileTrainer(db[id('Quick Ball')])).toBeDefined();
    expect(compileTrainer(db[id('VS Seeker')])).toBeDefined();
    expect(compileTrainer(db[id('Level Ball')])).toBeDefined();
    expect(compileAbility('Once during your turn, you may draw cards until you have 5 cards in your hand.')).toBeDefined();
    expect(compileAbility('When you play this Pokémon from your hand onto your Bench during your turn, you may search your deck for a Supporter card, reveal it, and put it into your hand. Then, shuffle your deck.')?.when).toBe('benched');
    // something it can't read is refused, not half-done
    expect(compileTrainer({ ...db[id('Quick Ball')], effect: 'Turn all of your Prize cards face up.' })).toBeUndefined();
  });

  it('Quick Ball discards a card and finds a Basic Pokémon', () => {
    const s = scene({ active: 'Zacian V', hand: ['Quick Ball', 'Basic Psychic Energy'], deck: ['Zacian V', 'Tapu Lele GX', 'Basic Psychic Energy'] }, { active: 'Zacian V' });
    apply(s, db, { type: 'trainer', card: inHand(s, 'Quick Ball') });
    // one other card: discarded without asking; now the search
    const q = s.pending as Extract<GameState['pending'], { kind: 'choose' }>;
    answer(s, [q.options.find((u) => name(s, u) === 'Tapu Lele GX')!]);
    expect(s.players[0].hand.map((u) => name(s, u))).toEqual(['Tapu Lele GX']);
    expect(s.players[0].discard.map((u) => name(s, u)).sort()).toEqual(['Basic Psychic Energy', 'Quick Ball']);
  });

  it('Float Stone takes the Retreat Cost away', () => {
    const s = scene({ active: 'Zacian V', bench: ['Tapu Lele GX'], tool: 'Float Stone' }, { active: 'Zacian V' });
    expect(retreatCost(s, db, 0)).toBe(0);
  });
});

describe('once a game', () => {
  it('a GX attack can be used once a game', () => {
    const s = scene({ active: 'Tapu Lele GX', energy: ['Basic Psychic Energy'], bench: ['Zacian V'] }, { active: 'Zacian V' });
    s.players[0].bench[0].damage = 50;
    const gx = () => legalActions(s, db).find((a) => a.type === 'attack' && a.index === 1);
    expect(gx()).toBeDefined();
    apply(s, db, gx()!);
    if (s.pending) answer(s, (s.pending as Extract<GameState['pending'], { kind: 'choose' }>).options.slice(0, 1));
    expect(s.players[0].once).toContain('GX');
    s.current = 0;
    s.turn = 5;
    expect(gx()).toBeUndefined();
  });

  it("Forest Seal Stone gives a Pokémon V its VSTAR Power, once a game", () => {
    const s = scene({ active: 'Zacian V', tool: 'Forest Seal Stone', deck: ['Quick Ball', 'Basic Psychic Energy'] }, { active: 'Zacian V' });
    const use = () => legalActions(s, db).find((a) => a.type === 'ability' && a.index === -1);
    expect(use()).toBeDefined();
    apply(s, db, use()!);
    answer(s, [(s.pending as Extract<GameState['pending'], { kind: 'choose' }>).options.find((u) => name(s, u) === 'Quick Ball')!]);
    expect(s.players[0].hand.map((u) => name(s, u))).toEqual(['Quick Ball']);
    s.flags.used = [];
    expect(use()).toBeUndefined();
  });
});

describe('rule-changing Stadiums and Supporters', () => {
  it('Hex Maniac turns off Abilities until the end of the opponent’s next turn', () => {
    const s = scene({ active: 'Zacian V', hand: ['Hex Maniac'] }, { active: 'Zacian V' });
    s.turn = 4;
    apply(s, db, { type: 'trainer', card: inHand(s, 'Hex Maniac') });
    expect(s.lasting.some((l) => l.kind === 'noAbilities')).toBe(true);
    apply(s, db, { type: 'end' });
    expect(legalActions(s, db).some((a) => a.type === 'ability')).toBe(false);
    apply(s, db, { type: 'end' });
    expect(s.lasting.some((l) => l.kind === 'noAbilities')).toBe(false);
  });

  it('Lost City sends Knocked Out Pokémon to the Lost Zone', () => {
    const s = scene({ active: 'Zacian V', energy: ['Basic Metal Energy', 'Basic Metal Energy', 'Basic Metal Energy'] }, { active: 'Tapu Lele GX', bench: ['Zacian V'] }, 'Lost City');
    s.players[1].active!.damage = 160;
    apply(s, db, { type: 'attack', index: 0 });
    expect(s.players[1].lostZone.map((u) => name(s, u))).toEqual(['Tapu Lele GX']);
    expect(s.players[1].active).toBeUndefined();
    void ACTIVE;
  });
});

describe('real Expanded and GLC lists', () => {
  for (const format of ['expanded', 'glc'] as const) {
    it(`plays random ${format} games to the end`, () => {
      const meta = JSON.parse(readFileSync(`data-src/tcg/meta/${format}.json`, 'utf8')) as MetaFile;
      const lists: DeckList[] = meta.archetypes
        .slice(0, 16)
        .map((a) => ({ name: a.name, cards: (a.samples[0]?.cards ?? []).flatMap((c) => Array(c.count).fill(c.id) as string[]) }))
        .filter((d) => d.cards.length === 60);
      for (let i = 0; i < 30; i++) {
        const s = newGame(db, { seed: i + 7, decks: [lists[i % lists.length], lists[(i * 5 + 2) % lists.length]] });
        const pick = { ...s, rng: i };
        for (let n = 0; n < 4000 && s.phase !== 'over'; n++) {
          const options = legalActions(s, db);
          apply(s, db, options[Math.floor(random(pick) * options.length)]);
        }
        expect(s.phase).toBe('over');
      }
    }, 60_000);
  }
});
