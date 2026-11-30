// Pokémon Abilities and attacks written by hand, most-played first. Attacks whose text the compiler understands
// (compile.ts) don't need to be here.
import { isBasicPokemon, pokemonOf } from '../cards';
import { benchRoom, targetAt } from '../mods';
import { inPlay, log, slotAt, switchActive } from '../zones';
import { ACTIVE } from '../types';
import type { Db, GameState, Player, Spot } from '../types';
import {
  act,
  attachCards,
  basicEnergy,
  benchCount,
  card,
  chooseCards,
  chooseSpots,
  damage,
  damageChosen,
  deckOf,
  discardEnergy,
  drawCards,
  energyOn,
  flipCoins,
  foe,
  forceSwitchSteps,
  heads,
  inflict,
  isEx,
  lasting,
  matching,
  may,
  me,
  moveCards,
  opp,
  picked,
  printedDamage,
  prizesTaken,
  putCounters,
  search,
  selfEnergy,
  selfSlot,
  shuffleDeck,
  switchSteps,
  when,
  yes,
} from './ops';
import { register, type AbilityEffect, type Step } from './registry';
import { scoop } from './trainers';

const ability = (pokemon: string, name: string, effect: AbilityEffect) => register(pokemon, { abilities: { [name]: effect } });
const attack = (pokemon: string, name: string, steps: Step[]) => register(pokemon, { attacks: { [name]: steps } });

/** The Ability's Pokémon was played from the hand onto the Bench this turn */
const justBenched = (s: GameState, _db: Db, p: Player, spot: Spot) => slotAt(s, p, spot)?.played === s.turn;
const justEvolved = (s: GameState, _db: Db, p: Player, spot: Spot) => slotAt(s, p, spot)?.evolved === s.turn;
const isActive = (_s: GameState, _db: Db, _p: Player, spot: Spot) => spot === ACTIVE;
const deckHas = (s: GameState, _db: Db, p: Player) => s.players[p].deck.length > 0;

// ---- Abilities --------------------------------------------------------------------------------------------------

ability('Fezandipiti ex', 'Flip the Script', { oncePerName: true, steps: [drawCards(3)], canUse: (s, _db, p) => s.players[p].lastKo === s.turn - 1 });
ability('Meowth ex', 'Last-Ditch Catch', { oncePerName: true, steps: search('s', 'Choose a Supporter', (c) => c.trainerType === 'Supporter', 1, 'hand'), canUse: justBenched });
ability('Mega Kangaskhan ex', 'Run Errand', { oncePerName: true, steps: [drawCards(2)], canUse: isActive });
ability('Dudunsparce', 'Run Away Draw', {
  steps: [
    drawCards(3),
    act((ctx) => {
      const spot = ctx.f.spot;
      const p = me(ctx);
      const slot = spot === undefined ? undefined : slotAt(ctx.s, ctx.f.player, spot);
      if (!slot || spot === undefined) return;
      scoop(ctx, spot);
      // shuffled into the deck, not the hand
      const cards = [...slot.stack, ...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : [])];
      p.hand = p.hand.filter((u) => !cards.includes(u));
      p.deck.push(...cards);
    }),
    shuffleDeck,
  ],
  canUse: deckHas,
});
ability('Munkidori', 'Adrena-Brain', {
  steps: [
    chooseSpots('from', 'me', { title: 'Move damage counters from', filter: (_ctx, t) => t.slot.damage > 0 }),
    chooseSpots('to', 'opp', { title: 'Move them to' }),
    act((ctx) => {
      const from = targetAt(ctx.s, ctx.f.player, picked(ctx, 'from')[0] ?? -2);
      const to = targetAt(ctx.s, foe(ctx), picked(ctx, 'to')[0] ?? -2);
      if (!from || !to) return;
      const n = Math.min(30, from.slot.damage);
      from.slot.damage -= n;
      to.slot.damage += n;
      log(ctx.s, `Moved ${n / 10} damage counters.`, ctx.f.player);
    }),
  ],
  canUse: (s, db, p, spot) => {
    const slot = slotAt(s, p, spot);
    const watched = [0, 1].some((pl) => inPlay(s, pl as Player).some((x) => pokemonOf(s, db, x.slot).name === 'Patrat'));
    return !watched && !!slot && slot.energy.some((u) => db[s.cards[u]].provides?.some((t) => t === 'Darkness' || t === 'Any')) && inPlay(s, p).some((x) => x.slot.damage > 0);
  },
});
ability('Drakloak', 'Recon Directive', {
  steps: [
    chooseCards('c', (ctx) => deckOf(ctx).slice(0, 2), { title: 'Put 1 into your hand (the other goes to the bottom)', min: 1, max: 1 }),
    moveCards('c', 'deck', 'hand'),
    act((ctx) => {
      const p = me(ctx);
      const [rest] = p.deck.splice(0, 1);
      if (rest !== undefined) p.deck.push(rest);
    }),
  ],
  canUse: deckHas,
});
ability('Teal Mask Ogerpon ex', 'Teal Dance', {
  steps: [
    chooseCards('e', (ctx) => matching((c) => me(c).hand, basicEnergy('Grass'))(ctx), { title: 'Choose a Basic Grass Energy', min: 1 }),
    attachCards('e', 'hand', 'self'),
    when((ctx) => picked(ctx, 'e').length > 0, drawCards(1)),
  ],
  canUse: (s, db, p) => s.players[p].hand.some((u) => db[s.cards[u]].basicEnergy && db[s.cards[u]].provides?.[0] === 'Grass'),
});
const cursedBlast = (n: number): AbilityEffect => ({
  steps: [
    chooseSpots('t', 'opp', { title: `Put ${n} damage counters on` }),
    act((ctx) => {
      putCounters(ctx, foe(ctx), picked(ctx, 't')[0] ?? -2, n);
      const slot = selfSlot(ctx);
      if (slot) slot.damage = 9999;
    }),
  ],
  canUse: (s, db) => !inPlay(s, 0).concat(inPlay(s, 1)).some((x) => pokemonOf(s, db, x.slot).name === 'Psyduck'),
});
ability('Dusknoir', 'Cursed Blast', cursedBlast(13));
ability('Dusclops', 'Cursed Blast', cursedBlast(5));
ability('Pecharunt ex', 'Subjugating Chains', {
  oncePerName: true,
  steps: [
    chooseSpots('t', 'me', {
      title: 'Choose a Benched Darkness Pokémon',
      filter: (ctx, t) => t.spot !== ACTIVE && !!pokemonOf(ctx.s, ctx.db, t.slot).types?.includes('Darkness') && pokemonOf(ctx.s, ctx.db, t.slot).name !== 'Pecharunt ex',
    }),
    act((ctx) => {
      const [spot] = picked(ctx, 't');
      if (spot === undefined) return;
      switchActive(ctx.s, ctx.f.player, spot);
      me(ctx).active!.conditions = [...me(ctx).active!.conditions.filter((c) => c !== 'poisoned'), 'poisoned'];
    }),
  ],
  canUse: (s, db, p) => s.players[p].bench.some((b) => pokemonOf(s, db, b).types?.includes('Darkness') && pokemonOf(s, db, b).name !== 'Pecharunt ex'),
});
ability('Kadabra', 'Psychic Draw', { steps: [drawCards(2)], canUse: justEvolved });
ability('Alakazam', 'Psychic Draw', { steps: [drawCards(3)], canUse: justEvolved });
ability("N's Zoroark ex", 'Trade', {
  steps: [chooseCards('d', (ctx) => me(ctx).hand, { title: 'Discard a card', min: 1 }), moveCards('d', 'hand', 'discard'), drawCards(2)],
  canUse: (s, _db, p) => s.players[p].hand.length > 0,
});
ability('Lunatone', 'Lunar Cycle', {
  oncePerName: true,
  steps: [chooseCards('d', (ctx) => matching((c) => me(c).hand, basicEnergy('Fighting'))(ctx), { title: 'Discard a Basic Fighting Energy', min: 1 }), moveCards('d', 'hand', 'discard'), drawCards(3)],
  canUse: (s, db, p) => inPlay(s, p).some((x) => pokemonOf(s, db, x.slot).name === 'Solrock') && s.players[p].hand.some((u) => db[s.cards[u]].basicEnergy && db[s.cards[u]].provides?.[0] === 'Fighting'),
});
ability('Chien-Pao', 'Snow Sink', {
  steps: [
    act((ctx) => {
      const st = ctx.s.stadium;
      if (!st) return;
      ctx.s.players[st.owner].discard.push(st.uid);
      ctx.s.stadium = undefined;
    }),
  ],
  canUse: (s, db, p, spot) => justBenched(s, db, p, spot) && !!s.stadium,
});
ability('Mega Rayquaza ex', "Ruler's Roar", {
  steps: [
    chooseCards('e', (ctx) => deckOf(ctx).slice(0, 4).filter((u) => card(ctx, u).basicEnergy), { title: 'Attach a Basic Energy', min: 1, seen: (ctx) => deckOf(ctx).slice(0, 4) }),
    attachCards('e', 'deck', 'self'),
    act((ctx) => {
      const p = me(ctx);
      const rest = p.deck.splice(0, 4 - picked(ctx, 'e').length);
      p.deck.push(...rest);
    }),
  ],
  canUse: justBenched,
});
ability('Iron Leaves ex', 'Rapid Vernier', {
  steps: [
    act((ctx) => {
      if (ctx.f.spot === undefined || ctx.f.spot === ACTIVE) return;
      switchActive(ctx.s, ctx.f.player, ctx.f.spot);
      ctx.f.spot = ACTIVE;
    }),
    chooseCards('e', (ctx) => inPlay(ctx.s, ctx.f.player).filter((x) => x.spot !== ACTIVE).flatMap((x) => x.slot.energy), { title: 'Move any Energy to Iron Leaves ex', max: 99 }),
    act((ctx) => {
      const to = me(ctx).active;
      for (const uid of picked(ctx, 'e')) {
        for (const b of me(ctx).bench) {
          const i = b.energy.indexOf(uid);
          if (i >= 0) b.energy.splice(i, 1);
        }
        to?.energy.push(uid);
      }
    }),
  ],
  canUse: justBenched,
});
ability("Ethan's Ho-Oh ex", 'Golden Flame', {
  steps: [
    chooseSpots('to', 'me', { title: "Choose a Benched Ethan's Pokémon", filter: (ctx, t) => t.spot !== ACTIVE && pokemonOf(ctx.s, ctx.db, t.slot).name.startsWith("Ethan's") }),
    chooseCards('e', (ctx) => matching((c) => me(c).hand, basicEnergy('Fire'))(ctx), { title: 'Attach up to 2 Basic Fire Energy', max: 2 }),
    attachCards('e', 'hand', 'to'),
  ],
});

// Abilities that are simply on
register('Latias ex', { passive: { retreat: (q, t) => (t.owner === q.src.owner && t.slot.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) ? -99 : 0) } });
register('Shaymin', {
  passive: { prevent: (q, d, a) => d.owner === q.src.owner && a.owner !== d.owner && d.spot !== ACTIVE && !pokemonOf(q.s, q.db, d.slot).ruleBox },
});
register('Iron Thorns ex', {
  passive: {
    noAbilities: (q, t) => q.src.spot === ACTIVE && !!pokemonOf(q.s, q.db, t.slot).ruleBox && !pokemonOf(q.s, q.db, t.slot).name.startsWith('Iron '),
  },
});
register('Meganium', {
  passive: { provides: (q, t, e, usual) => (t.owner === q.src.owner && q.db[q.s.cards[e]].basicEnergy && usual[0] === 'Grass' ? ['Grass', 'Grass'] : undefined) },
});

// ---- Attacks ----------------------------------------------------------------------------------------------------

attack('Fezandipiti ex', 'Cruel Arrow', [chooseSpots('t', 'opp', { title: 'Do 100 damage to' }), damageChosen('t', 100)]);
attack('Meowth ex', 'Tuck Tail', [printedDamage('60'), act((ctx) => scoop(ctx, ctx.f.spot))]);
attack('Latias ex', 'Eon Blade', [printedDamage('200'), lasting('cantAttack', 'myNextTurn', 'self')]);
attack('Mega Kangaskhan ex', 'Rapid-Fire Combo', [flipCoins('coin', 'tails'), damage((ctx) => 200 + 50 * heads(ctx))]);
attack('Munkidori', 'Mind Bend', [printedDamage('60'), inflict('confused')]);
attack('Budew', 'Itchy Pollen', [printedDamage('10'), lasting('noItems', 'oppNextTurn', 'opponent')]);
attack('Dunsparce', 'Dig', [printedDamage('30'), flipCoins('coin', 1), when((ctx) => heads(ctx) > 0, lasting('protect', 'oppNextTurn', 'self'))]);
attack("Lillie's Clefairy ex", 'Full Moon Rondo', [damage((ctx) => 20 + 20 * benchCount(ctx, 'both'))]);
attack('Talonflame ex', 'Talon Hunt', [printedDamage('150'), chooseCards('c', deckOf, { title: 'You may take up to 2 cards', max: 2, seen: deckOf }), moveCards('c', 'deck', 'hand'), shuffleDeck]);
attack('Dragapult ex', 'Phantom Dive', [
  printedDamage('200'),
  // 6 counters on the Bench "in any way you like": one at a time
  ...[1, 2, 3, 4, 5, 6].flatMap((i) => [
    chooseSpots(`c${i}`, 'opp', { title: `Damage counter ${i} of 6`, filter: (_ctx, t) => t.spot !== ACTIVE }),
    act((ctx) => putCounters(ctx, foe(ctx), picked(ctx, `c${i}`)[0] ?? -2, 1)),
  ]),
]);
attack('Dudunsparce ex', 'Tenacious Tail', [damage((ctx) => 60 * [opp(ctx).active, ...opp(ctx).bench].filter((x) => x && isEx(pokemonOf(ctx.s, ctx.db, x))).length)]);
attack('Teal Mask Ogerpon ex', 'Myriad Leaf Shower', [damage((ctx) => 30 + 30 * (energyOn(ctx, targetAt(ctx.s, 0, ACTIVE)) + energyOn(ctx, targetAt(ctx.s, 1, ACTIVE))))]);
attack('Duskull', 'Come and Get You', [
  chooseCards('c', (ctx) => me(ctx).discard.filter((u) => card(ctx, u).name === 'Duskull'), { title: 'Put up to 3 Duskull onto your Bench', max: (ctx) => Math.min(3, benchRoom(ctx.s, ctx.db, ctx.f.player)) }),
  moveCards('c', 'discard', 'bench'),
]);
attack('Dusknoir', 'Shadow Bind', [printedDamage('150'), lasting('cantRetreat', 'oppNextTurn', 'defender')]);
attack('Pecharunt ex', 'Irritated Outburst', [damage((ctx) => 60 * prizesTaken(ctx, 'opp'))]);
attack('Metagross', 'Bounce Back', [printedDamage('60'), ...forceSwitchSteps()]);
attack('Metagross', 'Metallic Hammer', [
  may('m', 'Discard 3 Metal Energy for 150 more damage?'),
  when((ctx) => yes(ctx, 'm') && selfEnergy(ctx, basicEnergy('Metal')).length >= 3, act((ctx) => (ctx.f.vars.hammer = selfEnergy(ctx, basicEnergy('Metal')).slice(0, 3))), discardEnergy('hammer')),
  damage((ctx) => 150 + (picked(ctx, 'hammer').length >= 3 ? 150 : 0)),
]);
attack('Wellspring Mask Ogerpon ex', 'Sob', [printedDamage('20'), lasting('cantRetreat', 'oppNextTurn', 'defender')]);
attack('Wellspring Mask Ogerpon ex', 'Torrential Pump', [
  printedDamage('100'),
  when((ctx) => selfEnergy(ctx).length >= 3 && opp(ctx).bench.length > 0, may('m', 'Shuffle 3 Energy into your deck to do 120 to a Benched Pokémon?')),
  when(
    (ctx) => yes(ctx, 'm'),
    chooseCards('e', (ctx) => selfEnergy(ctx), { title: 'Choose 3 Energy', min: 3, max: 3 }),
    discardEnergy('e', 'deck'),
    chooseSpots('t', 'opp', { title: 'Do 120 damage to', filter: (_ctx, t) => t.spot !== ACTIVE }),
    damageChosen('t', 120),
  ),
]);
attack('Chien-Pao', 'Icicle Loop', [printedDamage('120'), chooseCards('e', (ctx) => selfEnergy(ctx), { title: 'Put an Energy into your hand', min: 1 }), discardEnergy('e', 'hand')]);
attack('Mega Rayquaza ex', 'Storm Emerald', [
  damage((ctx) =>
    50 *
    inPlay(ctx.s, ctx.f.player)
      .flatMap((x) => x.slot.energy)
      .filter((u) => card(ctx, u).provides?.some((t) => t === 'Fire' || t === 'Lightning')).length,
  ),
]);
attack('Mew ex', 'Teleportation Burst', [printedDamage('30'), when((ctx) => me(ctx).bench.length > 0, may('m', 'Switch with a Benched Pokémon?')), when((ctx) => yes(ctx, 'm'), ...switchSteps())]);
attack('Applin', 'Tumbling Attack', [flipCoins('coin', 1), damage((ctx) => 10 + 20 * heads(ctx))]);
attack('Dipplin', 'Do the Wave', [damage((ctx) => 20 * me(ctx).bench.length)]);
attack('Bloodmoon Ursaluna ex', 'Blood Moon', [printedDamage('240'), lasting('cantAttack', 'myNextTurn', 'self')]);
attack("Ethan's Ho-Oh ex", 'Shining Feathers', [
  printedDamage('160'),
  act((ctx) => {
    for (const x of inPlay(ctx.s, ctx.f.player)) x.slot.damage = Math.max(0, x.slot.damage - 50);
  }),
]);
attack('Yveltal', 'Clutch', [printedDamage('20'), lasting('cantRetreat', 'oppNextTurn', 'defender')]);
attack('Raging Bolt ex', 'Burst Roar', [
  act((ctx) => {
    const p = me(ctx);
    p.discard.push(...p.hand);
    p.hand = [];
  }),
  drawCards(6),
]);
attack('Raging Bolt ex', 'Bellowing Thunder', [
  chooseCards('e', (ctx) => inPlay(ctx.s, ctx.f.player).flatMap((x) => x.slot.energy).filter((u) => card(ctx, u).basicEnergy), { title: 'Discard any amount of Basic Energy', max: 99 }),
  discardEnergy('e'),
  damage((ctx) => 70 * picked(ctx, 'e').length),
]);
attack('Chikorita', 'Growl', [lasting('weaken', 'oppNextTurn', 'defender', 20)]);
attack('Bayleef', 'Push Down', [printedDamage('50'), ...forceSwitchSteps()]);
attack('Iron Thorns ex', 'Volt Cyclone', [
  printedDamage('140'),
  when(
    (ctx) => selfEnergy(ctx).length > 0 && me(ctx).bench.length > 0,
    chooseCards('e', (ctx) => selfEnergy(ctx), { title: 'Move an Energy', min: 1 }),
    chooseSpots('to', 'me', { title: 'To which Benched Pokémon', filter: (_ctx, t) => t.spot !== ACTIVE }),
    act((ctx) => {
      const [e] = picked(ctx, 'e');
      const to = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -2);
      const from = selfSlot(ctx);
      if (e === undefined || !to || !from) return;
      from.energy.splice(from.energy.indexOf(e), 1);
      to.slot.energy.push(e);
    }),
  ),
]);
attack('Iron Leaves ex', 'Prism Edge', [printedDamage('180'), lasting('cantAttack', 'myNextTurn', 'self')]);
attack('Solrock', 'Cosmic Beam', [
  when((ctx) => me(ctx).bench.some((b) => pokemonOf(ctx.s, ctx.db, b).name === 'Lunatone'), damage(70, { typeMods: false })),
]);
attack('Abra', 'Teleportation Attack', [printedDamage('10'), ...switchSteps()]);
attack('Alakazam', 'Powerful Hand', [act((ctx) => putCounters(ctx, foe(ctx), ACTIVE, 2 * me(ctx).hand.length))]);

