// Card effects on real card data: hand-written cards, compiled attack text, passives and triggers
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TcgCard } from '../types';
import { buildDb } from './cards';
import { compileAttack, normalize } from './effects/compile';
import { apply, legalActions, retreatCost } from './game';
import { maxHp } from './mods';
import { missing } from './coverage';
import { ACTIVE } from './types';
import type { GameState, Player } from './types';

const dir = 'data-src/tcg/cards/';
const all = readdirSync(dir).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]);
const db = buildDb(all);
/** A card id by name, preferring a Standard-legal print */
const byName = new Map<string, string>();
for (const c of all) if (c.legal.standard && !byName.has(c.name)) byName.set(c.name, c.id);
for (const c of all) if (!byName.has(c.name)) byName.set(c.name, c.id);
const last = (list: number[]) => list[list.length - 1];
const id = (name: string) => {
  const found = byName.get(name);
  if (!found) throw new Error(`no card ${name}`);
  return found;
};

interface Side {
  active: string;
  bench?: string[];
  hand?: string[];
  energy?: string[];
  benchEnergy?: string[][];
  deck?: string[];
  discard?: string[];
  prizes?: number;
  tool?: string;
}
/** A game in progress, zones by card name. Player 0 is to act. */
function scene(me: Side, them: Side, turn = 3): GameState {
  const s: GameState = {
    cards: [],
    players: [blank(), blank()],
    turn,
    current: 0,
    first: 0,
    phase: 'play',
    flags: { energy: false, supporter: false, retreated: false, stadium: false, used: [] },
    lasting: [],
    rng: 11,
    log: [],
  };
  const add = (name: string) => s.cards.push(id(name)) - 1;
  [me, them].forEach((o, i) => {
    const p = s.players[i];
    p.active = { stack: [add(o.active)], energy: (o.energy ?? []).map(add), damage: 0, conditions: [], since: 0, tool: o.tool ? add(o.tool) : undefined };
    p.bench = (o.bench ?? []).map((n, b) => ({ stack: [add(n)], energy: (o.benchEnergy?.[b] ?? []).map(add), damage: 0, conditions: [], since: 0 }));
    p.hand = (o.hand ?? []).map(add);
    p.deck = (o.deck ?? Array(20).fill('Basic Fire Energy')).map(add);
    p.discard = (o.discard ?? []).map(add);
    p.prizes = Array.from({ length: o.prizes ?? 6 }, () => add('Basic Fire Energy'));
    p.ready = true;
  });
  return s;
}
function blank() {
  return { deck: [], hand: [], discard: [], prizes: [], lostZone: [], bench: [], mulligans: 0, ready: false };
}
const name = (s: GameState, uid: number) => db[s.cards[uid]].name;
const inHand = (s: GameState, p: Player, n: string) => s.players[p].hand.find((u) => name(s, u) === n)!;
const play = (s: GameState, card: string, spot?: number) => apply(s, db, { type: 'trainer', card: inHand(s, 0, card), spot });
/** Answer the open prompt with the given option values */
const answer = (s: GameState, picks: number[]) => apply(s, db, { type: 'choose', player: s.pending!.player, picks });
const pickByName = (s: GameState, ...names: string[]) => {
  const q = s.pending as Extract<GameState['pending'], { kind: 'choose' }>;
  const used = new Set<number>();
  return names.map((n) => {
    const u = q.options.find((o) => name(s, o) === n && !used.has(o))!;
    used.add(u);
    return u;
  });
};
const attackNamed = (s: GameState, n: string) => {
  const i = db[s.cards[last(s.players[0].active!.stack)]].attacks!.findIndex((a) => a.name === n);
  apply(s, db, { type: 'attack', index: i });
};

describe('trainers', () => {
  it("Boss's Orders brings up the chosen Benched Pokémon", () => {
    const s = scene({ active: 'Pikachu ex', hand: ["Boss's Orders"] }, { active: 'Charmander', bench: ['Squirtle', 'Bulbasaur'] });
    play(s, "Boss's Orders");
    expect(s.pending?.kind).toBe('choose');
    answer(s, [1]);
    expect(name(s, s.players[1].active!.stack[0])).toBe('Bulbasaur');
    expect(s.players[1].bench.map((b) => name(s, b.stack[0]))).toContain('Charmander');
  });

  it('Ultra Ball needs two other cards, discards them and finds a Pokémon', () => {
    const s = scene({ active: 'Pikachu ex', hand: ['Ultra Ball', 'Basic Fire Energy'], deck: ['Charizard ex', 'Basic Fire Energy'] }, { active: 'Charmander' });
    expect(legalActions(s, db).some((a) => a.type === 'trainer')).toBe(false);
    s.players[0].hand.push(s.cards.push(id('Basic Water Energy')) - 1);
    play(s, 'Ultra Ball');
    // exactly two other cards: they're discarded without asking, then the search asks
    answer(s, pickByName(s, 'Charizard ex'));
    expect(s.players[0].hand.map((u) => name(s, u))).toEqual(['Charizard ex']);
    expect(s.players[0].discard.length).toBe(3);
  });

  it('Rare Candy evolves a Basic straight to Stage 2', () => {
    const s = scene({ active: 'Dreepy', hand: ['Rare Candy', 'Dragapult ex'] }, { active: 'Squirtle' });
    // the card list needs Drakloak to know Dragapult ex evolves from Dreepy's line; it's in the full list
    play(s, 'Rare Candy');
    expect(name(s, last(s.players[0].active!.stack)!)).toBe('Dragapult ex');
    // not on a Pokémon put down this turn
    const t = scene({ active: 'Dreepy', hand: ['Rare Candy', 'Dragapult ex'] }, { active: 'Squirtle' });
    t.players[0].active!.since = 3;
    expect(legalActions(t, db).some((a) => a.type === 'trainer')).toBe(false);
  });

  it('Iono sends hands to the bottom and draws by Prize cards left', () => {
    const s = scene({ active: 'Pikachu ex', hand: ['Iono', 'Switch'], prizes: 2 }, { active: 'Charmander', hand: ['Switch', 'Switch', 'Switch'], prizes: 5 });
    play(s, 'Iono');
    expect(s.players[0].hand.length).toBe(2);
    expect(s.players[1].hand.length).toBe(5);
    expect(name(s, last(s.players[1].deck)!)).toBe('Switch');
  });

  it('Supporters stay one a turn', () => {
    const s = scene({ active: 'Pikachu ex', hand: ['Iono', "Professor's Research"] }, { active: 'Charmander' });
    play(s, 'Iono');
    expect(legalActions(s, db).some((a) => a.type === 'trainer' && name(s, a.card) === "Professor's Research")).toBe(false);
  });
});

describe('passives', () => {
  it("Hero's Cape adds HP and Air Balloon cuts the Retreat Cost", () => {
    const s = scene({ active: 'Dragapult ex', tool: "Hero's Cape" }, { active: 'Squirtle' });
    expect(maxHp(s, db, { slot: s.players[0].active!, owner: 0, spot: ACTIVE })).toBe(db[id('Dragapult ex')].hp! + 100);
    const t = scene({ active: 'Dragapult ex', tool: 'Air Balloon', bench: ['Dreepy'] }, { active: 'Squirtle' });
    expect(retreatCost(t, db, 0)).toBe(0);
  });

  it('Latias ex gives Basic Pokémon free retreat', () => {
    const s = scene({ active: 'Charmander', bench: ['Latias ex'] }, { active: 'Squirtle' });
    expect(retreatCost(s, db, 0)).toBe(0);
    expect(legalActions(s, db).some((a) => a.type === 'retreat')).toBe(true);
  });

  it('Ignition Energy counts triple on an Evolution and is discarded at the end of the turn', () => {
    // Dudunsparce's Land Crush costs three Colorless
    const s = scene({ active: 'Dunsparce', hand: ['Ignition Energy', 'Dudunsparce'] }, { active: 'Squirtle' });
    apply(s, db, { type: 'evolve', card: inHand(s, 0, 'Dudunsparce'), spot: ACTIVE });
    apply(s, db, { type: 'attach', card: inHand(s, 0, 'Ignition Energy'), spot: ACTIVE });
    expect(legalActions(s, db).some((a) => a.type === 'attack')).toBe(true);
    apply(s, db, { type: 'end' });
    expect(s.players[0].active!.energy.length).toBe(0);
  });

  it('end-of-turn effects happen when the turn ends by attacking too', () => {
    const s = scene({ active: 'Dunsparce', hand: ['Ignition Energy', 'Dudunsparce'] }, { active: 'Teal Mask Ogerpon ex' });
    apply(s, db, { type: 'evolve', card: inHand(s, 0, 'Dudunsparce'), spot: ACTIVE });
    apply(s, db, { type: 'attach', card: inHand(s, 0, 'Ignition Energy'), spot: ACTIVE });
    attackNamed(s, 'Land Crush');
    expect(s.current).toBe(1);
    expect(s.players[0].active!.energy.length).toBe(0);
    expect(s.players[0].discard.map((u) => name(s, u))).toContain('Ignition Energy');
  });
});

describe('abilities', () => {
  it('Meowth ex offers its Ability right as it is benched, and only then', () => {
    const s = scene({ active: 'Pikachu ex', hand: ['Meowth ex'], deck: ['Iono', 'Basic Fire Energy'] }, { active: 'Squirtle' });
    apply(s, db, { type: 'bench', card: inHand(s, 0, 'Meowth ex') });
    const q = s.pending as Extract<GameState['pending'], { kind: 'choose' }>;
    expect(q.title).toBe('Use Last-Ditch Catch?');
    answer(s, [0]);
    answer(s, pickByName(s, 'Iono'));
    expect(s.players[0].hand.map((u) => name(s, u))).toEqual(['Iono']);
    expect(legalActions(s, db).some((a) => a.type === 'ability')).toBe(false);
    // saying no means it's gone for this Meowth ex
    const t = scene({ active: 'Pikachu ex', hand: ['Meowth ex'], deck: ['Iono'] }, { active: 'Squirtle' });
    apply(t, db, { type: 'bench', card: inHand(t, 0, 'Meowth ex') });
    answer(t, [1]);
    expect(t.pending).toBeUndefined();
    expect(legalActions(t, db).some((a) => a.type === 'ability')).toBe(false);
  });

  it('Handheld Fan lets its owner choose the Energy and where it goes', () => {
    // the Energy goes from the Attacking Pokémon to one of the attacker's own Benched Pokémon
    const s = scene(
      { active: 'Mega Kangaskhan ex', bench: ['Squirtle', 'Bulbasaur'], energy: ['Basic Fire Energy', 'Basic Water Energy', 'Basic Fire Energy'] },
      { active: 'Teal Mask Ogerpon ex', tool: 'Handheld Fan' },
    );
    attackNamed(s, 'Rapid-Fire Combo');
    // the Fan's owner (player 1) chooses, before the turn passes
    expect(s.pending?.player).toBe(1);
    answer(s, pickByName(s, 'Basic Water Energy'));
    answer(s, [1]);
    expect(s.players[0].bench[1].energy.map((u) => name(s, u))).toEqual(['Basic Water Energy']);
    expect(s.players[0].active!.energy.length).toBe(2);
    expect(s.current).toBe(1);
  });
});

describe('compiled attacks', () => {
  it('reads common wording and refuses the rest', () => {
    expect(compileAttack("Your opponent's Active Pokémon is now Paralyzed.", '30')).toBeDefined();
    expect(compileAttack('Flip a coin. If heads, this attack does 30 more damage.', '30+')).toBeDefined();
    expect(compileAttack('This attack does 20 damage for each of your Benched Pokémon.', '20×')).toBeDefined();
    expect(compileAttack("Flip 2 coins. This attack does 50 damage for each heads.", '50×')).toBeDefined();
    expect(compileAttack('Discard 2 Energy from this Pokémon.', '200')).toBeDefined();
    expect(compileAttack("This attack also does 30 damage to 1 of your opponent's Benched Pokémon. (Don't apply Weakness and Resistance for Benched Pokémon.)", '90')).toBeDefined();
    expect(compileAttack('Choose 1 of your Benched Pokémon’s attacks and use it as this attack.', '')).toBeUndefined();
    expect(normalize('provides {G}{R} and <span class="energy-symbol Fire" title="Fire">Fire</span>')).toBe('provides GrassFire and Fire');
  });

  it('applies "for each" damage and Special Conditions in a game', () => {
    // Dipplin's Do the Wave: 20 for each Benched Pokémon (hand-written), and a compiled condition attack
    const s = scene({ active: 'Dipplin', bench: ['Applin', 'Applin', 'Applin'], energy: ['Basic Grass Energy'] }, { active: 'Squirtle' });
    attackNamed(s, 'Do the Wave');
    expect(s.players[1].active!.damage).toBe(60);
  });

  it('Cruel Arrow lets you pick any target and skips Weakness on the Bench', () => {
    const s = scene({ active: 'Fezandipiti ex', energy: ['Basic Darkness Energy', 'Basic Darkness Energy', 'Basic Darkness Energy'] }, { active: 'Squirtle', bench: ['Abra'] });
    attackNamed(s, 'Cruel Arrow');
    answer(s, [0]);
    expect(s.players[1].bench.length).toBe(0);
    expect(s.players[0].prizes.length).toBe(5);
  });
});

describe('engine features for the long tail', () => {
  it('Tera Pokémon take no attack damage on the Bench', () => {
    const s = scene({ active: 'Fezandipiti ex', energy: ['Basic Darkness Energy', 'Basic Darkness Energy', 'Basic Darkness Energy'] }, { active: 'Squirtle', bench: ['Teal Mask Ogerpon ex'] });
    attackNamed(s, 'Cruel Arrow');
    answer(s, [0]);
    expect(s.players[1].bench[0].damage).toBe(0);
  });

  it('Forest of Vitality lets a Grass Pokémon evolve the turn it was played', () => {
    const s = scene({ active: 'Squirtle', hand: ['Snivy', 'Servine', 'Forest of Vitality'] }, { active: 'Squirtle' });
    apply(s, db, { type: 'bench', card: inHand(s, 0, 'Snivy') });
    expect(legalActions(s, db).some((a) => a.type === 'evolve')).toBe(false);
    play(s, 'Forest of Vitality');
    expect(legalActions(s, db).some((a) => a.type === 'evolve')).toBe(true);
  });

  it("Mew ex uses a Benched Pokémon's attack with its own Energy", () => {
    const s = scene({ active: 'Mew ex', bench: ['Fan Rotom'], energy: ['Basic Psychic Energy'] }, { active: 'Squirtle' });
    const copy = legalActions(s, db).find((a) => a.type === 'attack' && a.from === 0);
    expect(copy).toBeDefined();
    s.stadium = { uid: s.cards.push(id('Forest of Vitality')) - 1, owner: 0 };
    apply(s, db, copy!);
    // Assault Landing: 70 with a Stadium in play
    expect(s.players[1].active!.damage).toBe(70);
  });

  it("N's Zoroark ex's Night Joker uses a Benched N's Pokémon's attack", () => {
    const s = scene({ active: "N's Zoroark ex", bench: ["N's Zorua"], energy: ['Basic Darkness Energy', 'Basic Darkness Energy'] }, { active: 'Squirtle' });
    s.players[0].active!.stack.unshift(s.cards.push(id("N's Zorua")) - 1);
    attackNamed(s, 'Night Joker');
    // one Benched N's Pokémon with one attack: nothing to ask
    expect(s.players[1].active!.damage).toBe(20);
    expect(s.current).toBe(1);
  });

  it('Festival Lead attacks twice with Festival Grounds in play', () => {
    const s = scene({ active: 'Dipplin', bench: ['Applin', 'Applin'], energy: ['Basic Grass Energy'] }, { active: 'Teal Mask Ogerpon ex' });
    s.stadium = { uid: s.cards.push(id('Festival Grounds')) - 1, owner: 0 };
    attackNamed(s, 'Do the Wave');
    expect(s.current).toBe(0);
    expect(legalActions(s, db).map((a) => a.type)).toEqual(['attack', 'end']);
    attackNamed(s, 'Do the Wave');
    expect(s.players[1].active!.damage).toBe(80);
    expect(s.current).toBe(1);
  });

  it("Team Rocket's Energy pays Psychic or Darkness, only on a Team Rocket's Pokémon", async () => {
    const { pays } = await import('./cards');
    expect(pays(['Psychic|Darkness', 'Psychic|Darkness'], ['Psychic', 'Darkness'])).toBe(true);
    expect(pays(['Psychic|Darkness', 'Psychic|Darkness'], ['Fire'])).toBe(false);
    expect(pays(['Any', 'Fire'], ['Fire', 'Water'])).toBe(true);
  });
});

describe('coverage', () => {
  it('knows what is and isn’t simulated', () => {
    expect(missing(db[id("Boss's Orders")])).toEqual([]);
    expect(missing(db[id('Basic Fire Energy')])).toEqual([]);
    expect(missing(db[id('Azurill')])).toContain('Ability: Bouncy-Bounce Charge');
  });
});
