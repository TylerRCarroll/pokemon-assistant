// The last stretch of Expanded and Gym Leader Challenge toward 90% of play
import { cardOf, pokemonOf } from '../cards';
import { targetAt } from '../mods';
import { inPlay } from '../zones';
import { ACTIVE } from '../types';
import type { EnergyType } from '../../types';
import type { Db, GameState, Player, SimCard } from '../types';
import {
  act,
  attachCards,
  basicEnergy,
  card,
  chooseCards,
  chooseSpots,
  damage,
  damageTo,
  deckOf,
  drawCards,
  flipCoins,
  foe,
  handOf,
  heads,
  inflict,
  lasting,
  matching,
  me,
  moveCards,
  opp,
  picked,
  printedDamage,
  putCounters,
  search,
  selfSlot,
  shuffleDeck,
  switchSteps,
  when,
} from './ops';
import { register, type Q, type Step, type Target } from './registry';

const trainer = (name: string, steps: Step[], canPlay?: (s: GameState, db: Db, p: Player) => boolean) => register(name, { trainer: { steps, canPlay } });
const attack = (pokemon: string, name: string, steps: Step[]) => register(pokemon, { attacks: { [name]: steps } });
const passive = (name: string, p: Parameters<typeof register>[1]['passive']) => register(name, { passive: p });
const onIt = (q: Q, t: Target) => q.src.slot === t.slot;
const typed = (type: EnergyType) => (c: SimCard) => !!c.types?.includes(type);
const isGXorEX = (c: SimCard) => c.suffix === 'GX' || c.suffix === 'EX' || / (GX|EX)$/.test(c.name);
const isVorGX = (c: SimCard) => /^V(MAX|STAR)?$/.test(c.suffix ?? '') || c.suffix === 'GX' || / GX$/.test(c.name);
const hasAbility = (s: GameState, db: Db, p: Player) => inPlay(s, p).some((x) => (pokemonOf(s, db, x.slot).abilities ?? []).length > 0);

// ---- attacks --------------------------------------------------------------------------------------------------------

attack('Cobalion', 'Quick Guard', [lasting('protectFromBasic', 'oppNextTurn', 'self'), lasting('cantUse:Quick Guard', 'myNextTurn', 'self')]);
attack('Morpeko', 'Energizer Wheel', [
  printedDamage('70'),
  when(
    (ctx) => me(ctx).bench.length > 0,
    chooseCards('e', (ctx) => (selfSlot(ctx)?.energy ?? []).filter((u) => card(ctx, u).provides?.includes('Darkness')), { title: 'Move 2 Darkness Energy', min: 2, max: 2 }),
    chooseSpots('to', 'me', { title: 'To which Benched Pokémon', filter: (_c, t) => t.spot !== ACTIVE }),
    act((ctx) => {
      const to = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -9);
      const from = selfSlot(ctx);
      if (!to || !from) return;
      for (const e of picked(ctx, 'e')) {
        from.energy.splice(from.energy.indexOf(e), 1);
        to.slot.energy.push(e);
      }
    }),
  ),
]);
attack('Riolu', 'Detect', [flipCoins('c', 1), when((ctx) => heads(ctx, 'c') > 0, lasting('protect', 'oppNextTurn', 'self'))]);
attack('Lucario', 'Avenging Knuckle', [damage((ctx) => 30 + (me(ctx).lastKo === ctx.s.turn - 1 ? 120 : 0))]);
attack('Pecharunt', 'Poison Chain', [printedDamage('10'), inflict('poisoned'), lasting('cantRetreat', 'oppNextTurn', 'defender')]);
attack('Palafin', 'Vanguard Punch', [printedDamage('130'), act((ctx) => selfSlot(ctx) && (selfSlot(ctx)!.damage += selfSlot(ctx)!.damage))]);
attack('Turtwig', 'Synthesis', [
  chooseCards('e', matching(deckOf, (c) => c.category === 'Energy' && !!c.provides?.includes('Grass')), { title: 'Choose a Grass Energy', seen: deckOf }),
  chooseSpots('to', 'me', { title: 'Attach it to' }),
  attachCards('e', 'deck', 'to'),
  shuffleDeck,
]);
attack('Torterra', 'Evopress', [damage((ctx) => 50 * inPlay(ctx.s, ctx.f.player).filter((x) => x.slot.stack.length > 1 || pokemonOf(ctx.s, ctx.db, x.slot).stage !== 'Basic').length)]);
attack('Gholdengo ex', 'Make It Rain', [
  chooseCards('d', matching(handOf, basicEnergy()), { title: 'Discard any number of Basic Energy', max: 60 }),
  moveCards('d', 'hand', 'discard'),
  damage((ctx) => 50 * picked(ctx, 'd').length),
]);

// ---- Abilities ------------------------------------------------------------------------------------------------------

for (const name of ['Radiant Hisuian Sneasler', 'Pecharunt'] as const) {
  const extra = name === 'Pecharunt' ? 50 : 20;
  passive(name, {
    checkup: (q) => {
      if (q.src.kind !== 'ability' || (name === 'Pecharunt' && q.src.spot !== ACTIVE)) return;
      const a = q.s.players[q.src.owner === 0 ? 1 : 0].active;
      if (a?.conditions.includes('poisoned')) a.damage += extra;
    },
  });
}
register('Pidgeotto', {
  abilities: {
    'Air Mail': {
      steps: [
        chooseCards('c', (ctx) => deckOf(ctx).slice(0, 2), { title: 'Put 1 into your hand (the other goes to the bottom)', min: 1 }),
        moveCards('c', 'deck', 'hand'),
        act((ctx) => {
          const [rest] = me(ctx).deck.splice(0, 1);
          if (rest !== undefined) me(ctx).deck.push(rest);
        }),
      ],
      canUse: (s, _db, p) => s.players[p].deck.length > 0,
    },
  },
});
passive('Charizard', {
  provides: (q, t, e, usual) => {
    // doesn't stack: only the first Charizard counts
    const first = inPlay(q.s, q.src.owner).find((x) => pokemonOf(q.s, q.db, x.slot).name === 'Charizard');
    return first?.slot === q.src.slot && t.owner === q.src.owner && q.db[q.s.cards[e]].basicEnergy && usual[0] === 'Fire' ? ['Fire', 'Fire'] : undefined;
  },
});
for (const [name, ability, when] of [['Frogadier', 'Gale Shuriken', 'evolved'], ['Galarian Zigzagoon', 'Headbutt Tantrum', 'benched']] as const) {
  const k = name === 'Frogadier' ? 2 : 1;
  register(name, {
    abilities: {
      [ability]: {
        when,
        steps: [chooseSpots('t', 'opp', { title: `Put ${k} damage counter${k > 1 ? 's' : ''} on` }), act((ctx) => putCounters(ctx, foe(ctx), picked(ctx, 't')[0] ?? -9, k))],
      },
    },
  });
}
register('Gholdengo ex', { abilities: { 'Coin Bonus': { steps: [drawCards((ctx) => (ctx.f.spot === ACTIVE ? 2 : 1))] } } });
passive('Diancie ◇', {
  dealt: (q, a, d) => (q.src.spot !== ACTIVE && a.owner === q.src.owner && d.spot === ACTIVE && typed('Fighting')(pokemonOf(q.s, q.db, a.slot)) ? 20 : 0),
});
attack('Diancie ◇', 'Diamond Rain', [printedDamage('90'), act((ctx) => me(ctx).bench.forEach((b) => (b.damage = Math.max(0, b.damage - 30))))]);
register('Baxcalibur', {
  abilities: {
    'Super Cold': {
      once: false,
      steps: [chooseCards('e', matching(handOf, basicEnergy('Water')), { title: 'Attach a Basic Water Energy', min: 1 }), chooseSpots('to', 'me', { title: 'To' }), attachCards('e', 'hand', 'to')],
      canUse: (s, db, p) => s.players[p].hand.some((u) => basicEnergy('Water')(cardOf(s, db, u))),
    },
  },
});

// ---- Trainers -------------------------------------------------------------------------------------------------------

trainer("Green's Exploration", search('s', 'Choose up to 2 Trainer cards', (c) => c.category === 'Trainer', 2, 'hand'), (s, db, p) => !hasAbility(s, db, p));
trainer('Mallow', [
  chooseCards('c', deckOf, { title: 'Choose 2 cards to put on top of your deck (first chosen on top)', min: 2, max: 2, seen: deckOf }),
  shuffleDeck,
  act((ctx) => {
    const p = me(ctx);
    const cs = picked(ctx, 'c');
    p.deck = [...cs, ...p.deck.filter((u) => !cs.includes(u))];
  }),
]);
trainer('Roxie', [
  chooseCards('d', matching(handOf, (c) => c.category === 'Pokemon' && !isGXorEX(c)), { title: 'Discard up to 2 Pokémon', max: 2 }),
  moveCards('d', 'hand', 'discard'),
  drawCards((ctx) => 3 * picked(ctx, 'd').length),
]);
trainer('Bird Keeper', [...switchSteps(), drawCards(3)], (s, _db, p) => s.players[p].bench.length > 0);
trainer('Professor Burnet', [chooseCards('d', deckOf, { title: 'Discard up to 2 cards from your deck', max: 2, seen: deckOf }), moveCards('d', 'deck', 'discard'), shuffleDeck]);
trainer('Giacomo', [
  act((ctx) => {
    for (const x of inPlay(ctx.s, foe(ctx))) {
      const e = x.slot.energy.find((u) => !card(ctx, u).basicEnergy);
      if (e === undefined) continue;
      x.slot.energy.splice(x.slot.energy.indexOf(e), 1);
      opp(ctx).discard.push(e);
    }
  }),
]);
register('Rough Seas', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      act((ctx) => {
        for (const x of inPlay(ctx.s, ctx.f.player)) {
          const c = pokemonOf(ctx.s, ctx.db, x.slot);
          if (typed('Water')(c) || typed('Lightning')(c)) x.slot.damage = Math.max(0, x.slot.damage - 30);
        }
      }),
    ],
  },
});
register('Postwick', {
  trainer: { steps: [] },
  passive: { dealt: (q, a, d) => (d.spot === ACTIVE && pokemonOf(q.s, q.db, a.slot).name.startsWith("Hop's") ? 30 : 0) },
});
register('Wondrous Labyrinth ◇', {
  trainer: { steps: [] },
  passive: { cost: (q, t, _a, printed) => (typed('Fairy')(pokemonOf(q.s, q.db, t.slot)) ? undefined : [...printed, 'Colorless']) },
});
register('Galar Mine', { trainer: { steps: [] }, passive: { retreat: (_q, t) => (t.spot === ACTIVE ? 2 : 0) } });

// ---- Tools and Energy -----------------------------------------------------------------------------------------------

register('Draw Energy', { attach: [drawCards(1)] });
passive('Twin Energy', { provides: (q, t, e) => (e === q.src.uid ? (isVorGX(pokemonOf(q.s, q.db, t.slot)) ? ['Colorless'] : ['Colorless', 'Colorless']) : undefined) });
passive('Unit Energy LightningPsychicMetal', { provides: (q, _t, e) => (e === q.src.uid ? (['Lightning|Psychic|Metal'] as never) : undefined) });
passive('Telescopic Sight', {
  dealt: (q, a, d) => (onIt(q, a) && d.spot !== ACTIVE && d.owner !== a.owner && isVorGX(pokemonOf(q.s, q.db, d.slot)) ? 30 : 0),
});


// ---- a few more -----------------------------------------------------------------------------------------------------

register('Roserade', {
  abilities: { 'Le Parfum': { when: 'evolved', steps: search('s', 'Choose any card', () => true, 1, 'hand') } },
  attacks: { Squeeze: [flipCoins('c', 1), damage((ctx) => 30 + (heads(ctx, 'c') ? 20 : 0)), when((ctx) => heads(ctx, 'c') > 0, inflict('paralyzed'))] },
});
trainer('Hapu', [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 6), { title: 'Put 2 into your hand (the rest are discarded)', min: 2, max: 2 }),
  moveCards('c', 'deck', 'hand'),
  act((ctx) => me(ctx).discard.push(...me(ctx).deck.splice(0, Math.max(0, 6 - picked(ctx, 'c').length)))),
]);
register('Crystal Cave', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      act((ctx) => {
        for (const x of inPlay(ctx.s, ctx.f.player)) {
          const c = pokemonOf(ctx.s, ctx.db, x.slot);
          if (typed('Metal')(c) || typed('Dragon')(c)) x.slot.damage = Math.max(0, x.slot.damage - 30);
        }
      }),
    ],
  },
});
attack('Haxorus', 'Cross-Cut', [damage((ctx) => 80 + (opp(ctx).active && (opp(ctx).active!.stack.length > 1 || pokemonOf(ctx.s, ctx.db, opp(ctx).active!).stage !== 'Basic') ? 80 : 0))]);
attack('Haxorus', 'Axe Blast', [
  act((ctx) => {
    const t = targetAt(ctx.s, foe(ctx), ACTIVE);
    if (t && t.slot.stack.length === 1 && pokemonOf(ctx.s, ctx.db, t.slot).stage === 'Basic') t.slot.damage = 9999;
  }),
]);
trainer('Peony', [
  act((ctx) => {
    me(ctx).discard.push(...me(ctx).hand);
    me(ctx).hand = [];
  }),
  ...search('s', 'Choose up to 2 Trainer cards', (c) => c.category === 'Trainer', 2, 'hand'),
]);
trainer('Team Skull Grunt', [
  chooseCards('d', (ctx) => opp(ctx).hand.filter((u) => card(ctx, u).category === 'Energy'), { title: 'Discard 2 Energy cards', min: (ctx) => Math.min(2, opp(ctx).hand.filter((u) => card(ctx, u).category === 'Energy').length), max: 2, seen: (ctx) => opp(ctx).hand }),
  act((ctx) => {
    for (const u of picked(ctx, 'd')) {
      opp(ctx).hand.splice(opp(ctx).hand.indexOf(u), 1);
      opp(ctx).discard.push(u);
    }
  }),
]);
passive('Galarian Stunfisk', {
  damaged: (q, d, a) => {
    if (!onIt(q, d) || d.spot !== ACTIVE || !a.slot.energy.length) return;
    q.s.players[a.owner].discard.push(a.slot.energy.pop()!);
  },
});
attack('Chien-Pao ex', 'Hail Blade', [
  chooseCards('d', (ctx) => inPlay(ctx.s, ctx.f.player).flatMap((x) => x.slot.energy.filter((u) => card(ctx, u).provides?.includes('Water'))), { title: 'Discard any amount of Water Energy', max: 60 }),
  act((ctx) => {
    for (const u of picked(ctx, 'd'))
      for (const x of inPlay(ctx.s, ctx.f.player))
        if (x.slot.energy.includes(u)) {
          x.slot.energy.splice(x.slot.energy.indexOf(u), 1);
          me(ctx).discard.push(u);
        }
  }),
  damage((ctx) => 60 * picked(ctx, 'd').length),
]);
attack('Giratina V', 'Abyss Seeking', [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 4), { title: 'Put 2 into your hand (the rest go to the Lost Zone)', min: 2, max: 2 }),
  moveCards('c', 'deck', 'hand'),
  act((ctx) => me(ctx).lostZone.push(...me(ctx).deck.splice(0, Math.max(0, 4 - picked(ctx, 'c').length)))),
]);
trainer('Arezu', search('s', 'Choose up to 3 Evolution Pokémon without a Rule Box', (c) => c.category === 'Pokemon' && c.stage !== 'Basic' && !c.ruleBox, 3, 'hand'));
attack('Zapdos', 'Thunderous Assault', [
  act((ctx) => {
    const moved = selfSlot(ctx)?.movedUp === ctx.s.turn;
    const t = targetAt(ctx.s, foe(ctx), ACTIVE);
    if (!t) return;
    // Weakness doesn't apply; Resistance does
    const resist = pokemonOf(ctx.s, ctx.db, t.slot).resistances?.some((r) => r.type === 'Lightning');
    damageTo(ctx, foe(ctx), ACTIVE, Math.max(0, 10 + (moved ? 70 : 0) - (resist ? 30 : 0)), { typeMods: false });
  }),
]);
passive('Focus Sash', {
  survive: (q, t) => {
    if (!onIt(q, t) || !typed('Fighting')(pokemonOf(q.s, q.db, t.slot)) || !q.s.fullHp?.includes(t.slot.stack[0])) return false;
    // then the Sash is discarded
    q.s.players[t.owner].discard.push(t.slot.tool!);
    t.slot.tool = undefined;
    return true;
  },
});
register('Heat Factory ◇', {
  trainer: { steps: [] },
  stadium: {
    steps: [chooseCards('d', matching(handOf, (c) => c.category === 'Energy' && !!c.provides?.includes('Fire')), { title: 'Discard a Fire Energy', min: 1 }), moveCards('d', 'hand', 'discard'), drawCards(3)],
    canUse: (s, db, p) => s.players[p].hand.some((u) => cardOf(s, db, u).category === 'Energy' && !!cardOf(s, db, u).provides?.includes('Fire')),
  },
});
