// Trainer cards written by hand, most-played first (see `npm run sim:coverage`)
import { cardOf, isBasicPokemon, pokemonOf } from '../cards';
import { inPlay } from '../zones';
import { ACTIVE } from '../types';
import type { Db, GameState, Player, SimCard, Slot, Uid } from '../types';
import {
  act,
  attachCards,
  basicEnergy,
  card,
  chooseCards,
  chooseOption,
  chooseSpots,
  deckOf,
  discardEnergy,
  discardHand,
  discardOf,
  drawCards,
  drawUpTo,
  flipCoins,
  foe,
  gust,
  handIntoDeck,
  handOf,
  heads,
  heal,
  isEvolution,
  isEx,
  lasting,
  matching,
  me,
  moveCards,
  opp,
  picked,
  search,
  shuffleDeck,
  switchSteps,
  when,
} from './ops';
import { register, type Ctx, type Step, type TrainerEffect } from './registry';
import { draw, log } from '../zones';
import { benchRoom as room, targetAt } from '../mods';
import { played } from '../triggers';

const trainer = (name: string, steps: Step[], canPlay?: TrainerEffect['canPlay']) => register(name, { trainer: { steps, canPlay } });
const pokemon = (c: SimCard) => c.category === 'Pokemon';
const hasBench = (s: GameState, _db: Db, p: Player) => s.players[p].bench.length > 0;
const benchRoom = (s: GameState, db: Db, p: Player) => room(s, db, p) > 0;
const oppBench = (s: GameState, _db: Db, p: Player) => s.players[p === 0 ? 1 : 0].bench.length > 0;
const inDiscard = (test: (c: SimCard) => boolean) => (s: GameState, db: Db, p: Player) => s.players[p].discard.some((u) => test(cardOf(s, db, u)));
/** Cards in the hand other than the one being played */
const othersInHand = (n: number) => (s: GameState, _db: Db, p: Player) => s.players[p].hand.length - 1 >= n;
const benchOnly = (_c: Ctx, t: { spot: number }) => t.spot !== ACTIVE;
const topCards = (n: number, bottom = false) => (ctx: Ctx) => (bottom ? deckOf(ctx).slice(-n) : deckOf(ctx).slice(0, n));
const named = (part: string) => (c: SimCard) => c.name.includes(part);

/** Discard n other cards from the hand as a cost */
const discardCost = (n: number): Step[] => [
  chooseCards('cost', handOf, { title: `Choose ${n} cards to discard`, min: n, max: n }),
  moveCards('cost', 'hand', 'discard'),
];

// ---- Supporters -------------------------------------------------------------------------------------------------

trainer("Boss's Orders", [chooseSpots('target', 'opp', { title: 'Choose a Benched Pokémon to switch in', filter: benchOnly }), gust('target')], oppBench);
trainer("Professor's Research", [discardHand, drawCards(7)]);
trainer("Lillie's Determination", [act((ctx) => handIntoDeck(ctx, ctx.f.player)), drawCards((ctx) => (me(ctx).prizes.length === 6 ? 8 : 6))]);
trainer('Judge', [
  act((ctx) => {
    handIntoDeck(ctx, 0);
    handIntoDeck(ctx, 1);
    draw(ctx.s, foe(ctx), 4);
  }),
  drawCards(4),
]);
trainer('Iono', [
  act((ctx) => {
    const put = handIntoDeck(ctx, 0, true) + handIntoDeck(ctx, 1, true);
    ctx.f.vars.put = put;
    if (put) draw(ctx.s, foe(ctx), opp(ctx).prizes.length);
  }),
  when((ctx) => !!ctx.f.vars.put, drawCards((ctx) => me(ctx).prizes.length)),
]);
trainer('Crispin', [
  chooseCards('e1', matching(deckOf, basicEnergy()), { title: 'Choose a Basic Energy', seen: deckOf }),
  chooseCards('e2', (ctx) => matching(deckOf, basicEnergy())(ctx).filter((u) => card(ctx, u).provides?.[0] !== picked(ctx, 'e1').map((x) => card(ctx, x).provides?.[0])[0]), {
    title: 'Choose a Basic Energy of another type',
    seen: deckOf,
  }),
  chooseCards('keep', (ctx) => [...picked(ctx, 'e1'), ...picked(ctx, 'e2')], { title: 'Choose the one to put into your hand', min: 1, max: 1 }),
  moveCards('keep', 'deck', 'hand'),
  act((ctx) => (ctx.f.vars.rest = [...picked(ctx, 'e1'), ...picked(ctx, 'e2')].filter((u) => !picked(ctx, 'keep').includes(u)))),
  when((ctx) => picked(ctx, 'rest').length > 0, chooseSpots('to', 'me', { title: 'Choose a Pokémon to attach the other to' }), attachCards('rest', 'deck', 'to')),
  shuffleDeck,
]);
trainer('Hilda', [
  chooseCards('p', matching(deckOf, isEvolution), { title: 'Choose an Evolution Pokémon', seen: deckOf }),
  moveCards('p', 'deck', 'hand'),
  chooseCards('e', matching(deckOf, (c) => c.category === 'Energy'), { title: 'Choose an Energy card', seen: deckOf }),
  moveCards('e', 'deck', 'hand'),
  shuffleDeck,
]);
trainer("Team Rocket's Petrel", search('s', 'Choose a Trainer card', (c) => c.category === 'Trainer', 1, 'hand'));
trainer('Arven', [
  ...search('i', 'Choose an Item card', (c) => c.trainerType === 'Item', 1, 'hand'),
  ...search('t', 'Choose a Pokémon Tool card', (c) => c.trainerType === 'Tool', 1, 'hand'),
]);
trainer('Cyrano', search('s', 'Choose up to 3 Pokémon ex', isEx, 3, 'hand'));
trainer('Dawn', [
  ...search('b', 'Choose a Basic Pokémon', isBasicPokemon, 1, 'hand'),
  ...search('s1', 'Choose a Stage 1 Pokémon', (c) => c.stage === 'Stage1', 1, 'hand'),
  ...search('s2', 'Choose a Stage 2 Pokémon', (c) => c.stage === 'Stage2', 1, 'hand'),
]);
trainer("Ciphermaniac's Codebreaking", [
  chooseCards('c', deckOf, { title: 'Choose 2 cards to put on top of your deck (first chosen on top)', min: 2, max: 2, seen: deckOf }),
  shuffleDeck,
  act((ctx) => {
    const p = me(ctx);
    const cs = picked(ctx, 'c');
    p.deck = [...cs, ...p.deck.filter((u) => !cs.includes(u))];
  }),
]);
trainer(
  "Rosa's Encouragement",
  [
    chooseSpots('to', 'me', { title: 'Choose a Stage 2 Pokémon', filter: (ctx, t) => pokemonOf(ctx.s, ctx.db, t.slot).stage === 'Stage2' }),
    chooseCards('e', matching(discardOf, basicEnergy()), { title: 'Choose up to 2 Basic Energy', max: 2 }),
    attachCards('e', 'discard', 'to'),
  ],
  (s, _db, p) => s.players[p].prizes.length > s.players[p === 0 ? 1 : 0].prizes.length,
);
trainer("Lana's Aid", [
  chooseCards('c', matching(discardOf, (c) => (pokemon(c) && !c.ruleBox) || !!c.basicEnergy), { title: 'Choose up to 3 cards', max: 3 }),
  moveCards('c', 'discard', 'hand'),
]);
trainer("Black Belt's Training", [lasting('bonusEx', 'thisTurn', 'player', 40)]);
trainer("Wally's Compassion", [
  chooseSpots('t', 'me', { title: 'Choose a Mega Evolution Pokémon ex', filter: (ctx, t) => pokemonOf(ctx.s, ctx.db, t.slot).name.startsWith('Mega ') && t.slot.damage > 0 }),
  act((ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 't')[0] ?? -2);
    if (!t) return;
    t.slot.damage = 0;
    me(ctx).hand.push(...t.slot.energy);
    t.slot.energy = [];
  }),
]);
trainer('Kieran', [
  chooseOption('mode', 'Choose 1', ['Switch your Active Pokémon', '+30 damage to Active Pokémon ex and V this turn'], (ctx, i) => i === 1 || me(ctx).bench.length > 0),
  when((ctx) => picked(ctx, 'mode')[0] === 0, ...switchSteps()),
  when((ctx) => picked(ctx, 'mode')[0] === 1, lasting('bonusExV', 'thisTurn', 'player', 30)),
]);
trainer("Xerosic's Machinations", [
  chooseCards('d', (ctx) => opp(ctx).hand, { title: 'Discard cards until you have 3', by: 'opp', min: (ctx) => Math.max(0, opp(ctx).hand.length - 3), max: (ctx) => Math.max(0, opp(ctx).hand.length - 3) }),
  act((ctx) => {
    const o = opp(ctx);
    for (const u of picked(ctx, 'd')) {
      o.hand.splice(o.hand.indexOf(u), 1);
      o.discard.push(u);
    }
  }),
]);
trainer('Gwynn', [
  chooseCards('d', matching(handOf, (c) => pokemon(c) && !c.ruleBox), { title: 'Discard up to 2 Pokémon without a Rule Box', max: 2 }),
  moveCards('d', 'hand', 'discard'),
  drawCards((ctx) => 3 * picked(ctx, 'd').length),
]);
trainer("Brock's Scouting", [
  chooseOption('mode', 'Choose 1', ['Up to 2 Basic Pokémon', '1 Evolution Pokémon']),
  when((ctx) => picked(ctx, 'mode')[0] === 0, ...search('s', 'Choose up to 2 Basic Pokémon', isBasicPokemon, 2, 'hand')),
  when((ctx) => picked(ctx, 'mode')[0] === 1, ...search('e', 'Choose an Evolution Pokémon', isEvolution, 1, 'hand')),
]);
trainer(
  "Gladion's Final Battle",
  [lasting('bonusNoRuleBox', 'thisTurn', 'player', 80)],
  (s, _db, p) => s.players[p].hand.length === 1,
);
trainer('Eri', [
  chooseCards('d', (ctx) => opp(ctx).hand.filter((u) => card(ctx, u).trainerType === 'Item'), { title: 'Discard up to 2 Item cards', max: 2, seen: (ctx) => opp(ctx).hand }),
  act((ctx) => {
    const o = opp(ctx);
    for (const u of picked(ctx, 'd')) {
      o.hand.splice(o.hand.indexOf(u), 1);
      o.discard.push(u);
    }
  }),
]);
trainer("Team Rocket's Ariana", [
  drawUpTo((ctx) => (inPlay(ctx.s, ctx.f.player).every((x) => pokemonOf(ctx.s, ctx.db, x.slot).name.startsWith("Team Rocket's")) ? 8 : 5)),
]);
trainer("Professor Turo's Scenario", [
  chooseSpots('t', 'me', { title: 'Choose a Pokémon to put into your hand' }),
  act((ctx) => scoop(ctx, picked(ctx, 't')[0])),
]);
trainer('Carmine', [discardHand, drawCards(5)]);
trainer('Penny', [chooseSpots('t', 'me', { title: 'Choose a Basic Pokémon to put into your hand', filter: (_ctx, t) => t.slot.stack.length === 1 }), act((ctx) => scoop(ctx, picked(ctx, 't')[0]))]);

/** Put a Pokémon and everything attached into the hand */
function scoop(ctx: Ctx, spot: number | undefined): void {
  if (spot === undefined) return;
  const p = me(ctx);
  const slot: Slot | undefined = spot === ACTIVE ? p.active : p.bench[spot];
  if (!slot) return;
  p.hand.push(...slot.stack, ...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : []));
  if (spot === ACTIVE) p.active = undefined;
  else p.bench.splice(spot, 1);
  log(ctx.s, `Put ${cardOf(ctx.s, ctx.db, slot.stack[slot.stack.length - 1]).name} and its cards into their hand.`, ctx.f.player);
}
export { scoop };

// ---- Items ------------------------------------------------------------------------------------------------------

trainer('Ultra Ball', [...discardCost(2), ...search('s', 'Choose a Pokémon', pokemon, 1, 'hand')], othersInHand(2));
trainer('Nest Ball', search('s', 'Choose a Basic Pokémon to put onto your Bench', isBasicPokemon, 1, 'bench'), benchRoom);
trainer('Poké Pad', search('s', 'Choose a Pokémon without a Rule Box', (c) => pokemon(c) && !c.ruleBox, 1, 'hand'));
trainer('Buddy-Buddy Poffin', search('s', 'Choose up to 2 Basic Pokémon with 70 HP or less', (c) => isBasicPokemon(c) && (c.hp ?? 0) <= 70, 2, 'bench'), benchRoom);
trainer('Precious Trolley', search('s', 'Choose any number of Basic Pokémon', isBasicPokemon, 5, 'bench'), benchRoom);
trainer('Night Stretcher', [chooseCards('c', matching(discardOf, (c) => pokemon(c) || !!c.basicEnergy), { title: 'Choose a Pokémon or Basic Energy' }), moveCards('c', 'discard', 'hand')], inDiscard((c) => pokemon(c) || !!c.basicEnergy));
trainer('Super Rod', [chooseCards('c', matching(discardOf, (c) => pokemon(c) || !!c.basicEnergy), { title: 'Choose up to 3 Pokémon or Basic Energy', max: 3 }), moveCards('c', 'discard', 'deck')], inDiscard((c) => pokemon(c) || !!c.basicEnergy));
trainer('Special Red Card', [
  act((ctx) => {
    if (handIntoDeck(ctx, foe(ctx), true)) draw(ctx.s, foe(ctx), 3);
  }),
], (s, _db, p) => s.players[p === 0 ? 1 : 0].prizes.length <= 3);
trainer('Switch', switchSteps(), hasBench);
trainer('Unfair Stamp', [
  act((ctx) => {
    handIntoDeck(ctx, 0);
    handIntoDeck(ctx, 1);
    draw(ctx.s, foe(ctx), 2);
  }),
  drawCards(5),
], (s, _db, p) => s.players[p].lastKo === s.turn - 1);
trainer('Rare Candy', [
  chooseSpots('b', 'me', { title: 'Choose a Basic Pokémon to evolve', min: 1, filter: (ctx, t) => candyTargets(ctx.s, ctx.db, ctx.f.player, t.slot).length > 0 }),
  chooseCards('e', (ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'b')[0] ?? -2);
    return t ? candyTargets(ctx.s, ctx.db, ctx.f.player, t.slot) : [];
  }, { title: 'Choose the Stage 2 Pokémon', min: 1 }),
  act((ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'b')[0] ?? -2);
    const [uid] = picked(ctx, 'e');
    if (!t || uid === undefined) return;
    const p = me(ctx);
    p.hand.splice(p.hand.indexOf(uid), 1);
    const from = pokemonOf(ctx.s, ctx.db, t.slot).name;
    t.slot.stack.push(uid);
    t.slot.conditions = [];
    t.slot.since = ctx.s.turn;
    t.slot.evolved = ctx.s.turn;
    log(ctx.s, `Evolved ${from} into ${card(ctx, uid).name}.`, ctx.f.player);
    played(ctx.s, ctx.db, ctx.f.player, t.spot, 'evolved');
  }),
], (s, db, p) => s.turn > 2 && inPlay(s, p).some((x) => candyTargets(s, db, p, x.slot).length > 0));

/** Stage 2 cards in the hand that Rare Candy could put on this Basic Pokémon */
export function candyTargets(s: GameState, db: Db, player: Player, slot: Slot): Uid[] {
  const basic = pokemonOf(s, db, slot);
  if (slot.stack.length !== 1 || !isBasicPokemon(basic) || slot.since >= s.turn) return [];
  return s.players[player].hand.filter((u) => {
    const c = cardOf(s, db, u);
    return c.stage === 'Stage2' && !!c.evolvesFrom && stage1From(db, c.evolvesFrom) === basic.name;
  });
}
/** What a Stage 1 evolves from, from any print of it in the card list (worked out once per card list) */
const evolvesFromByName = new WeakMap<Db, Map<string, string>>();
function stage1From(db: Db, stage1: string): string | undefined {
  let names = evolvesFromByName.get(db);
  if (!names) {
    names = new Map();
    for (const c of Object.values(db)) if (c.evolvesFrom && !names.has(c.name)) names.set(c.name, c.evolvesFrom);
    evolvesFromByName.set(db, names);
  }
  return names.get(stage1);
}

trainer('Energy Switch', [
  chooseSpots('from', 'me', { title: 'Move Basic Energy from', filter: (ctx, t) => t.slot.energy.some((u) => card(ctx, u).basicEnergy) }),
  chooseCards('e', (ctx) => (targetAt(ctx.s, ctx.f.player, picked(ctx, 'from')[0] ?? -2)?.slot.energy ?? []).filter((u) => card(ctx, u).basicEnergy), { title: 'Choose the Energy', min: 1 }),
  chooseSpots('to', 'me', { title: 'Move it to', filter: (ctx, t) => t.spot !== picked(ctx, 'from')[0] }),
  act((ctx) => {
    const from = targetAt(ctx.s, ctx.f.player, picked(ctx, 'from')[0] ?? -2);
    const to = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -2);
    const [e] = picked(ctx, 'e');
    if (!from || !to || e === undefined) return;
    from.slot.energy.splice(from.slot.energy.indexOf(e), 1);
    to.slot.energy.push(e);
  }),
], (s, db, p) => inPlay(s, p).length > 1 && inPlay(s, p).some((x) => x.slot.energy.some((u) => cardOf(s, db, u).basicEnergy)));
trainer('Pokégear 3.0', [
  chooseCards('c', (ctx) => topCards(7)(ctx).filter((u) => card(ctx, u).trainerType === 'Supporter'), { title: 'You may take a Supporter', seen: topCards(7) }),
  moveCards('c', 'deck', 'hand'),
  shuffleDeck,
]);
trainer('Secret Box', [
  ...discardCost(3),
  ...search('i', 'Choose an Item card', (c) => c.trainerType === 'Item', 1, 'hand'),
  ...search('t', 'Choose a Pokémon Tool card', (c) => c.trainerType === 'Tool', 1, 'hand'),
  ...search('u', 'Choose a Supporter card', (c) => c.trainerType === 'Supporter', 1, 'hand'),
  ...search('d', 'Choose a Stadium card', (c) => c.trainerType === 'Stadium', 1, 'hand'),
], othersInHand(3));
trainer('Crushing Hammer', [
  flipCoins('coin', 1),
  when((ctx) => heads(ctx) > 0, chooseSpots('t', 'opp', { title: 'Choose a Pokémon to discard Energy from', filter: (_ctx, t) => t.slot.energy.length > 0 })),
  when(
    (ctx) => heads(ctx) > 0,
    chooseCards('e', (ctx) => targetAt(ctx.s, foe(ctx), picked(ctx, 't')[0] ?? -2)?.slot.energy ?? [], { title: 'Choose the Energy to discard', min: 1 }),
    discardEnergy('e'),
  ),
]);
trainer('Sacred Ash', [chooseCards('c', matching(discardOf, pokemon), { title: 'Choose up to 5 Pokémon', max: 5 }), moveCards('c', 'discard', 'deck')], inDiscard(pokemon));
trainer('Energy Recycler', [chooseCards('c', matching(discardOf, basicEnergy()), { title: 'Choose up to 5 Basic Energy', max: 5 }), moveCards('c', 'discard', 'deck')], inDiscard(basicEnergy()));
trainer('Energy Retrieval', [chooseCards('c', matching(discardOf, basicEnergy()), { title: 'Choose up to 2 Basic Energy', max: 2 }), moveCards('c', 'discard', 'hand')], inDiscard(basicEnergy()));
trainer('Superior Energy Retrieval', [...discardCost(2), chooseCards('c', matching(discardOf, basicEnergy()), { title: 'Choose up to 4 Basic Energy', max: 4 }), moveCards('c', 'discard', 'hand')], (s, db, p) => othersInHand(2)(s, db, p) && inDiscard(basicEnergy())(s, db, p));
trainer('Wondrous Patch', [
  chooseCards('e', matching(discardOf, basicEnergy('Psychic')), { title: 'Choose a Basic Psychic Energy', min: 1 }),
  chooseSpots('to', 'me', { title: 'Choose a Benched Psychic Pokémon', filter: (ctx, t) => t.spot !== ACTIVE && !!pokemonOf(ctx.s, ctx.db, t.slot).types?.includes('Psychic') }),
  attachCards('e', 'discard', 'to'),
], inDiscard(basicEnergy('Psychic')));
trainer("N's PP Up", [
  chooseCards('e', matching(discardOf, basicEnergy()), { title: 'Choose a Basic Energy', min: 1 }),
  chooseSpots('to', 'me', { title: "Choose a Benched N's Pokémon", filter: (ctx, t) => t.spot !== ACTIVE && pokemonOf(ctx.s, ctx.db, t.slot).name.startsWith("N's ") }),
  attachCards('e', 'discard', 'to'),
], inDiscard(basicEnergy()));
trainer('Bug Catching Set', [
  chooseCards('c', (ctx) => topCards(7)(ctx).filter((u) => (pokemon(card(ctx, u)) && !!card(ctx, u).types?.includes('Grass')) || basicEnergy('Grass')(card(ctx, u))), { title: 'Take up to 2', max: 2, seen: topCards(7) }),
  moveCards('c', 'deck', 'hand'),
  shuffleDeck,
]);
trainer('Dusk Ball', [
  chooseCards('c', (ctx) => topCards(7, true)(ctx).filter((u) => pokemon(card(ctx, u))), { title: 'You may take a Pokémon', seen: topCards(7, true) }),
  moveCards('c', 'deck', 'hand'),
  shuffleDeck,
]);
trainer('Jumbo Ice Cream', [act((ctx) => heal(ctx, targetAt(ctx.s, ctx.f.player, ACTIVE), 80))], (s, _db, p) => (s.players[p].active?.energy.length ?? 0) >= 3);
trainer('Fighting Gong', search('s', 'Choose a Basic Fighting Energy or Basic Fighting Pokémon', (c) => basicEnergy('Fighting')(c) || (isBasicPokemon(c) && !!c.types?.includes('Fighting')), 1, 'hand'));
trainer("Team Rocket's Transceiver", search('s', "Choose a Team Rocket's Supporter", (c) => c.trainerType === 'Supporter' && named('Team Rocket')(c), 1, 'hand'));
trainer('Premium Power Pro', [lasting('bonusType:Fighting', 'thisTurn', 'player', 30)]);
trainer('Prime Catcher', [chooseSpots('target', 'opp', { title: 'Choose a Benched Pokémon to switch in', filter: benchOnly }), gust('target'), when((ctx) => me(ctx).bench.length > 0, ...switchSteps())], oppBench);
trainer('Counter Catcher', [chooseSpots('target', 'opp', { title: 'Choose a Benched Pokémon to switch in', filter: benchOnly }), gust('target')], (s, db, p) => oppBench(s, db, p) && s.players[p].prizes.length > s.players[p === 0 ? 1 : 0].prizes.length);
trainer('Pokémon Catcher', [flipCoins('coin', 1), when((ctx) => heads(ctx) > 0, chooseSpots('target', 'opp', { title: 'Choose a Benched Pokémon to switch in', filter: benchOnly }), gust('target'))], oppBench);
trainer('Earthen Vessel', [...discardCost(1), ...search('e', 'Choose up to 2 Basic Energy', basicEnergy(), 2, 'hand')], othersInHand(1));
trainer('Pal Pad', [chooseCards('c', matching(discardOf, (c) => c.trainerType === 'Supporter'), { title: 'Choose up to 2 Supporters', max: 2 }), moveCards('c', 'discard', 'deck')], inDiscard((c) => c.trainerType === 'Supporter'));
trainer('Lost Vacuum', [
  ...discardCost(1),
  chooseOption('what', 'Put in the Lost Zone', ["Your opponent's Pokémon Tool", 'The Stadium in play'], (ctx, i) =>
    i === 0 ? inPlay(ctx.s, foe(ctx)).some((x) => x.slot.tool !== undefined) : !!ctx.s.stadium,
  ),
  when(
    (ctx) => picked(ctx, 'what')[0] === 0,
    chooseSpots('t', 'opp', { title: 'Choose a Pokémon Tool to put in the Lost Zone', filter: (_ctx, t) => t.slot.tool !== undefined }),
    act((ctx) => {
      const t = targetAt(ctx.s, foe(ctx), picked(ctx, 't')[0] ?? -2);
      if (t?.slot.tool === undefined) return;
      opp(ctx).lostZone.push(t.slot.tool);
      t.slot.tool = undefined;
    }),
  ),
  when(
    (ctx) => picked(ctx, 'what')[0] === 1,
    act((ctx) => {
      const st = ctx.s.stadium;
      if (!st) return;
      ctx.s.players[st.owner].lostZone.push(st.uid);
      ctx.s.stadium = undefined;
    }),
  ),
], (s, _db, p) => s.players[p].hand.length > 1 && (!!s.stadium || inPlay(s, p === 0 ? 1 : 0).some((x) => x.slot.tool !== undefined)));

// ---- Tools ------------------------------------------------------------------------------------------------------

const onThis = (q: { src: { slot?: Slot } }, t: { slot: Slot }) => q.src.slot === t.slot;
register('Air Balloon', { passive: { retreat: (q, t) => (onThis(q, t) ? -2 : 0) } });
register("Hero's Cape", { passive: { hp: (q, t) => (onThis(q, t) ? 100 : 0) } });
register('Bravery Charm', { passive: { hp: (q, t) => (onThis(q, t) && isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) ? 50 : 0) } });
register('Brave Bangle', {
  passive: { dealt: (q, a, d) => (onThis(q, a) && !pokemonOf(q.s, q.db, a.slot).ruleBox && d.spot === ACTIVE && isEx(pokemonOf(q.s, q.db, d.slot)) ? 30 : 0) },
});
register('Binding Mochi', { passive: { dealt: (q, a, d) => (onThis(q, a) && a.slot.conditions.includes('poisoned') && d.spot === ACTIVE ? 40 : 0) } });
register('Rescue Board', {
  passive: { retreat: (q, t) => (onThis(q, t) ? (t.slot.damage * 2 >= (pokemonOf(q.s, q.db, t.slot).hp ?? 0) ? -99 : -1) : 0) },
});
register('Defiance Band', { passive: { dealt: (q, a, d) => (onThis(q, a) && d.spot === ACTIVE && q.s.players[a.owner].prizes.length > q.s.players[d.owner].prizes.length ? 30 : 0) } });
register('Maximum Belt', { passive: { dealt: (q, a, d) => (onThis(q, a) && d.spot === ACTIVE && isEx(pokemonOf(q.s, q.db, d.slot)) ? 50 : 0) } });

// ---- Stadiums ---------------------------------------------------------------------------------------------------

register('Risky Ruins', {
  passive: {
    benched: (q, t) => {
      const c = pokemonOf(q.s, q.db, t.slot);
      if (isBasicPokemon(c) && !c.types?.includes('Darkness')) t.slot.damage += 20;
    },
  },
});
register("Team Rocket's Watchtower", { passive: { noAbilities: (q, t) => !!pokemonOf(q.s, q.db, t.slot).types?.includes('Colorless') } });
register('Gravity Mountain', { passive: { hp: (q, t) => (pokemonOf(q.s, q.db, t.slot).stage === 'Stage2' ? -30 : 0) } });
register('Battle Cage', { passive: { noCounters: (_q, t, by) => t.spot !== ACTIVE && by !== t.owner } });
register('Jamming Tower', { passive: { noTools: () => true } });
register("N's Castle", { passive: { retreat: (q, t) => (pokemonOf(q.s, q.db, t.slot).name.startsWith("N's ") ? -99 : 0) } });
trainer('Risky Ruins', []);
trainer("Team Rocket's Watchtower", []);
trainer('Gravity Mountain', []);
trainer('Battle Cage', []);
trainer('Jamming Tower', []);
trainer("N's Castle", []);

