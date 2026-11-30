import { describe, expect, it } from 'vitest';
import { pays, specialProvides } from './cards';
import { applyTypeMods, baseDamage } from './damage';
import { apply, legalActions, newGame, replay, toAct } from './game';
import { random } from './rng';
import { ACTIVE } from './types';
import type { Action, Db, GameRecord, GameState, Player, SimCard } from './types';

const mon = (id: string, extra: Partial<SimCard>): SimCard => ({
  id,
  name: id,
  category: 'Pokemon',
  stage: 'Basic',
  hp: 70,
  types: ['Colorless'],
  attacks: [],
  abilities: [],
  retreat: 1,
  prizes: 1,
  ...extra,
});
const energy = (id: string, type: SimCard['provides']): SimCard => ({ id, name: `${id}`, category: 'Energy', basicEnergy: true, provides: type });

const db: Db = {
  pika: mon('pika', { types: ['Lightning'], attacks: [{ name: 'Zap', cost: ['Lightning'], damage: '30' }], weaknesses: [{ type: 'Fighting', value: '×2' }] }),
  raichu: mon('raichu', { stage: 'Stage1', evolvesFrom: 'pika', hp: 120, types: ['Lightning'], attacks: [{ name: 'Bolt', cost: ['Lightning', 'Colorless'], damage: '90' }] }),
  mach: mon('mach', { hp: 100, types: ['Fighting'], attacks: [{ name: 'Chop', cost: ['Fighting', 'Colorless'], damage: '50' }] }),
  big: mon('big', { hp: 200, prizes: 2, ruleBox: true, attacks: [{ name: 'Tap', cost: [], damage: '10' }] }),
  L: energy('L', ['Lightning']),
  F: energy('F', ['Fighting']),
  research: { id: 'research', name: "Professor's Research", category: 'Trainer', trainerType: 'Supporter' },
  nest: { id: 'nest', name: 'Nest Ball', category: 'Trainer', trainerType: 'Item' },
};

const deck = (name: string, parts: Record<string, number>) => ({ name, cards: Object.entries(parts).flatMap(([id, n]) => Array(n).fill(id) as string[]) });
const A = deck('Lightning', { pika: 8, raichu: 4, L: 20, research: 4, nest: 4, big: 2, mach: 2, F: 16 });
const B = deck('Fighting', { mach: 10, F: 26, research: 4, nest: 4, pika: 4, L: 8, big: 4 });

/** A game past setup with the zones set by hand. Card uids come from `cards`: each zone lists card ids. */
function scene(opts: {
  me: { active: string; bench?: string[]; hand?: string[]; energy?: string[]; deck?: string[]; prizes?: number };
  them: { active: string; bench?: string[]; hand?: string[]; energy?: string[]; deck?: string[]; prizes?: number };
  turn?: number;
}): GameState {
  const s: GameState = {
    cards: [],
    players: [emptyP(), emptyP()],
    turn: opts.turn ?? 3,
    current: 0,
    first: 0,
    phase: 'play',
    flags: { energy: false, supporter: false, retreated: false, stadium: false, used: [] },
    lasting: [],
    rng: 7,
    log: [],
  };
  const add = (id: string) => s.cards.push(id) - 1;
  [opts.me, opts.them].forEach((o, i) => {
    const p = s.players[i];
    p.active = { stack: [add(o.active)], energy: (o.energy ?? []).map(add), damage: 0, conditions: [], since: 0 };
    p.bench = (o.bench ?? []).map((id) => ({ stack: [add(id)], energy: [], damage: 0, conditions: [], since: 0 }));
    p.hand = (o.hand ?? []).map(add);
    p.deck = (o.deck ?? Array(20).fill('L')).map(add);
    p.prizes = Array.from({ length: o.prizes ?? 6 }, () => add('L'));
    p.ready = true;
  });
  return s;
}
function emptyP() {
  return { deck: [], hand: [], discard: [], prizes: [], lostZone: [], bench: [], mulligans: 0, ready: false };
}
const handUid = (s: GameState, p: Player, id: string) => s.players[p].hand.find((u) => s.cards[u] === id)!;

/** Play random legal actions to the end */
function randomGame(seed: number): { s: GameState; record: GameRecord } {
  const record: GameRecord = { seed, decks: [A, B], actions: [] };
  const s = newGame(db, record);
  const pick = { ...s, rng: seed * 31 + 1 };
  for (let i = 0; i < 5000 && s.phase !== 'over'; i++) {
    const options = legalActions(s, db);
    // lean on ending the turn less than other actions so games actually progress
    const a = options[Math.floor(random(pick) * options.length)];
    record.actions.push(a);
    apply(s, db, a);
  }
  return { s, record };
}

describe('cards and damage', () => {
  it('reads printed damage and Special Energy', () => {
    expect(baseDamage('180+')).toBe(180);
    expect(baseDamage('60×')).toBe(60);
    expect(baseDamage(undefined)).toBe(0);
    expect(specialProvides('As long as this card is attached to a Pokémon, it provides ColorlessColorless Energy.')).toEqual(['Colorless', 'Colorless']);
    expect(specialProvides('As long as this card is attached to a Pokémon, it provides {G} Energy.')).toEqual(['Grass']);
    expect(specialProvides('This card provides every type of Energy but provides only 1 Energy at a time.')).toEqual(['Any']);
  });

  it('pays typed costs before Colorless', () => {
    expect(pays(['Fire', 'Water'], ['Fire', 'Colorless'])).toBe(true);
    expect(pays(['Water', 'Water'], ['Fire', 'Colorless'])).toBe(false);
    expect(pays(['Any', 'Water'], ['Fire', 'Colorless'])).toBe(true);
    expect(pays(['Fire'], ['Fire', 'Colorless'])).toBe(false);
  });

  it('applies Weakness and Resistance to the Active Pokémon only', () => {
    const d = { weaknesses: [{ type: 'Fire' as const, value: '×2' }], resistances: [{ type: 'Water' as const, value: '-30' }] };
    expect(applyTypeMods(60, ['Fire'], d, true)).toBe(120);
    expect(applyTypeMods(60, ['Fire'], d, false)).toBe(60);
    expect(applyTypeMods(20, ['Water'], d, true)).toBe(0);
  });
});

describe('setup', () => {
  it('deals the same game from the same seed, with a Basic in each opening hand', () => {
    const r = { seed: 42, decks: [A, B] as GameRecord['decks'] };
    const a = newGame(db, r);
    expect(newGame(db, r)).toEqual(a);
    for (const p of a.players) {
      expect(p.hand.length).toBe(7);
      expect(p.hand.some((u) => db[a.cards[u]].stage === 'Basic')).toBe(true);
      expect(p.deck.length).toBe(53);
    }
  });

  it('starts the game once both players place their Pokémon', () => {
    const s = newGame(db, { seed: 3, decks: [A, B], first: 1 });
    apply(s, db, legalActions(s, db)[0]);
    expect(s.phase).toBe('setup');
    apply(s, db, legalActions(s, db)[0]);
    expect(s.phase).toBe('play');
    expect(s.current).toBe(1);
    expect(s.players.every((p) => p.prizes.length === 6 && p.active)).toBe(true);
  });
});

describe('turns', () => {
  it("doesn't let the first player attack or play a Supporter on turn 1", () => {
    const s = scene({ me: { active: 'pika', energy: ['L'], hand: ['research'] }, them: { active: 'mach' }, turn: 1 });
    const types = legalActions(s, db).map((a) => a.type);
    expect(types).not.toContain('attack');
    expect(types).not.toContain('trainer');
    s.turn = 2;
    expect(legalActions(s, db).map((a) => a.type)).toEqual(expect.arrayContaining(['attack', 'trainer']));
  });

  it('attaches one Energy a turn and evolves only after the first turns', () => {
    const s = scene({ me: { active: 'pika', hand: ['L', 'L', 'raichu'] }, them: { active: 'mach' }, turn: 2 });
    expect(legalActions(s, db).some((a) => a.type === 'evolve')).toBe(false);
    s.turn = 3;
    apply(s, db, { type: 'attach', card: handUid(s, 0, 'L'), spot: ACTIVE });
    expect(legalActions(s, db).some((a) => a.type === 'attach')).toBe(false);
    apply(s, db, { type: 'evolve', card: handUid(s, 0, 'raichu'), spot: ACTIVE });
    expect(db[s.cards[s.players[0].active!.stack[s.players[0].active!.stack.length - 1]]].name).toBe('raichu');
    expect(s.players[0].active!.energy.length).toBe(1);
  });

  it('knocks out with Weakness, takes a Prize and asks for a new Active', () => {
    const s = scene({ me: { active: 'mach', energy: ['F', 'F'] }, them: { active: 'pika', bench: ['mach'] } });
    apply(s, db, { type: 'attack', index: 0 });
    expect(s.players[0].prizes.length).toBe(5);
    expect(s.players[0].hand.length).toBe(1);
    expect(s.pending).toEqual({ kind: 'promote', player: 1 });
    expect(toAct(s)).toBe(1);
    apply(s, db, { type: 'promote', player: 1, to: 0 });
    // the opponent's turn starts with a draw
    expect(s.current).toBe(1);
    expect(s.turn).toBe(4);
    expect(s.players[1].hand.length).toBe(1);
  });

  it('gives 2 Prizes for a Rule Box Pokémon and wins on the last Prize', () => {
    const s = scene({ me: { active: 'mach', energy: ['F', 'F'], prizes: 2 }, them: { active: 'big', bench: ['pika'] } });
    s.players[1].active!.damage = 160;
    apply(s, db, { type: 'attack', index: 0 });
    expect(s.phase).toBe('over');
    expect(s.winner).toBe(0);
  });

  it('wins when the opponent has no Pokémon left', () => {
    const s = scene({ me: { active: 'mach', energy: ['F', 'F'] }, them: { active: 'pika' } });
    apply(s, db, { type: 'attack', index: 0 });
    expect(s.winner).toBe(0);
  });

  it('loses when there is no card to draw', () => {
    const s = scene({ me: { active: 'pika' }, them: { active: 'mach', deck: [] } });
    apply(s, db, { type: 'end' });
    expect(s.winner).toBe(0);
  });

  it('poisons between turns and keeps Paralysis for its owner’s turn', () => {
    const s = scene({ me: { active: 'pika' }, them: { active: 'mach' } });
    s.players[1].active!.conditions = ['poisoned', 'paralyzed'];
    apply(s, db, { type: 'end' });
    expect(s.players[1].active!.damage).toBe(10);
    expect(s.players[1].active!.conditions).toContain('paralyzed');
    expect(legalActions(s, db).some((a) => a.type === 'attack' || a.type === 'retreat')).toBe(false);
    apply(s, db, { type: 'end' });
    expect(s.players[1].active!.conditions).toEqual(['poisoned']);
  });

  it('retreats by discarding Energy', () => {
    const s = scene({ me: { active: 'pika', energy: ['L'], bench: ['mach'] }, them: { active: 'mach' } });
    const r = legalActions(s, db).find((a) => a.type === 'retreat')!;
    apply(s, db, r);
    expect(db[s.cards[s.players[0].active!.stack[0]]].name).toBe('mach');
    expect(s.players[0].discard.length).toBe(1);
    expect(legalActions(s, db).some((a) => a.type === 'retreat')).toBe(false);
  });
});

describe('effects', () => {
  it("Professor's Research discards the hand and draws 7", () => {
    const s = scene({ me: { active: 'pika', hand: ['research', 'L', 'L'] }, them: { active: 'mach' } });
    apply(s, db, { type: 'trainer', card: handUid(s, 0, 'research') });
    expect(s.players[0].hand.length).toBe(7);
    // the hand is discarded; Professor's Research itself stays in play until the turn ends
    expect(s.players[0].discard.length).toBe(2);
    expect(s.flags.supporter).toBe(true);
    apply(s, db, { type: 'end' });
    expect(s.players[0].discard.length).toBe(3);
  });

  it('Nest Ball asks which Basic to bench, and copies are offered once', () => {
    const s = scene({ me: { active: 'pika', hand: ['nest'], deck: ['pika', 'pika', 'mach', 'L', 'L'] }, them: { active: 'mach' } });
    apply(s, db, { type: 'trainer', card: handUid(s, 0, 'nest') });
    expect(s.pending?.kind).toBe('choose');
    const answers = legalActions(s, db) as Extract<Action, { type: 'choose' }>[];
    // two pika, one mach -> pick a pika, pick mach, or nothing
    expect(answers.length).toBe(3);
    const mach = answers.find((a) => a.picks.length && s.cards[a.picks[0]] === 'mach')!;
    apply(s, db, mach);
    expect(s.pending).toBeUndefined();
    expect(s.players[0].bench.map((b) => s.cards[b.stack[0]])).toEqual(['mach']);
    expect(s.players[0].deck.length).toBe(4);
  });
});

describe('whole games', () => {
  it('plays random legal games to the end and replays them exactly', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { s, record } = randomGame(seed);
      expect(s.phase).toBe('over');
      expect(replay(db, record)).toEqual(s);
      // cards are never lost or duplicated
      for (const p of [0, 1] as Player[]) {
        const ps = s.players[p];
        const slots = [ps.active, ...ps.bench].filter((x) => !!x);
        const count =
          ps.deck.length + ps.hand.length + ps.discard.length + ps.prizes.length + ps.lostZone.length + slots.reduce((n, x) => n + x.stack.length + x.energy.length, 0);
        expect(count).toBe(60);
      }
    }
  });
});
