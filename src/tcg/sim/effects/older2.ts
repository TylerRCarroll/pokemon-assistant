// More Expanded and Gym Leader Challenge cards, the next most-played after older.ts
import { cardOf, isBasicPokemon, pokemonOf } from '../cards';
import { shuffle } from '../rng';
import { targetAt, unitsOf } from '../mods';
import { draw, inPlay, log } from '../zones';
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
  damageChosen,
  damageTo,
  deckOf,
  drawCards,
  foe,
  handIntoDeck,
  lasting,
  matching,
  me,
  moveCards,
  opp,
  picked,
  printedDamage,
  putCounters,
  selfSlot,
  shuffleDeck,
  stopIf,
  when,
} from './ops';
import { attackName, callAttack, discardStadium, pickAttackOf } from './more';
import { register, type Q, type Step, type Target } from './registry';

const trainer = (name: string, steps: Step[], canPlay?: (s: GameState, db: Db, p: Player) => boolean) => register(name, { trainer: { steps, canPlay } });
const oppOf = (p: Player): Player => (p === 0 ? 1 : 0);
const onIt = (q: Q, t: Target) => q.src.slot === t.slot;
const typed = (type: EnergyType) => (c: SimCard) => !!c.types?.includes(type);
const isV = (c: SimCard) => /^V(MAX|STAR)?$/.test(c.suffix ?? '');
/** Fewer Colorless in a cost */
const lessColorless = (printed: EnergyType[], k: number) => {
  const out = [...printed];
  for (let i = 0; i < k; i++) {
    const c = out.lastIndexOf('Colorless');
    if (c >= 0) out.splice(c, 1);
  }
  return out;
};

// ---- attacks --------------------------------------------------------------------------------------------------------

register('Giratina', { attacks: { 'Chaos Crawler': [printedDamage('120'), lasting('protect', 'oppNextTurn', 'self'), lasting('cantUse:Chaos Crawler', 'myNextTurn', 'self')] } });
register('Deoxys', {
  attacks: {
    Psyspear: [
      printedDamage('120'),
      when(
        (ctx) => !!selfSlot(ctx) && unitsOf(ctx.s, ctx.db, { slot: selfSlot(ctx)!, owner: ctx.f.player, spot: ACTIVE }).length >= 5 && opp(ctx).bench.length > 0,
        chooseSpots('b', 'opp', { title: 'Do 120 damage to', filter: (_c, t) => t.spot !== ACTIVE }),
        damageChosen('b', 120),
      ),
    ],
  },
});
register("Hop's Cramorant", { attacks: { 'Fickle Spitting': [stopIf((ctx) => ![3, 4].includes(opp(ctx).prizes.length)), printedDamage('120')] } });
register('Gengar', { attacks: { 'Screaming Circle': [act((ctx) => putCounters(ctx, foe(ctx), ACTIVE, 2 * opp(ctx).bench.length))] } });
register('Regidrago V', {
  attacks: {
    'Celestial Roar': [
      act((ctx) => {
        const p = me(ctx);
        const slot = selfSlot(ctx);
        for (const u of p.deck.splice(0, 3)) {
          if (card(ctx, u).category === 'Energy' && slot) slot.energy.push(u);
          else p.discard.push(u);
        }
      }),
    ],
  },
});
register('Regidrago VSTAR', {
  attacks: {
    'Apex Dragon': [
      chooseCards('d', (ctx) => me(ctx).discard.filter((u) => card(ctx, u).category === 'Pokemon' && typed('Dragon')(card(ctx, u))), { title: 'Choose a Dragon Pokémon in your discard pile', min: 1 }),
      pickAttackOf('a', (ctx) => picked(ctx, 'd')[0]),
      callAttack((ctx) => picked(ctx, 'd')[0], (ctx) => attackName(ctx, picked(ctx, 'd')[0], 'a')),
    ],
  },
});
register('Charmander', { attacks: { 'Blazing Destruction': [act(discardStadium)] } });
register('Girafarig', {
  attacks: {
    'Get Lost': [
      chooseCards('l', (ctx) => opp(ctx).discard, { title: "Put 2 cards from your opponent's discard pile in the Lost Zone", min: 2, max: 2 }),
      act((ctx) => {
        for (const u of picked(ctx, 'l')) {
          opp(ctx).discard.splice(opp(ctx).discard.indexOf(u), 1);
          opp(ctx).lostZone.push(u);
        }
      }),
    ],
  },
});
register('Scream Tail', {
  attacks: {
    'Roaring Scream': [chooseSpots('t', 'opp', { title: 'Choose a Pokémon' }), damageChosen('t', (ctx) => 20 * ((selfSlot(ctx)?.damage ?? 0) / 10))],
  },
});
register('Greedent', {
  attacks: {
    'Spill Out': [
      act((ctx) => {
        ctx.f.vars.spilled = me(ctx).hand.length;
        me(ctx).discard.push(...me(ctx).hand);
        me(ctx).hand = [];
      }),
      damage((ctx) => 60 + ((ctx.f.vars.spilled as number) >= 5 ? 150 : 0)),
    ],
  },
});
register('Klefki', {
  passive: { noAbilities: (q, t, ability) => q.src.spot === ACTIVE && ability !== 'Mischievous Lock' && t.slot.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) },
  attacks: {
    Joust: [
      act((ctx) => {
        const o = opp(ctx).active;
        if (o?.tool === undefined) return;
        opp(ctx).discard.push(o.tool);
        o.tool = undefined;
      }),
      printedDamage('10'),
    ],
  },
});
register('Sableye', {
  attacks: {
    'Lost Mine': [
      stopIf((ctx) => me(ctx).lostZone.length < 10),
      ...Array.from({ length: 12 }, (_, i) => [
        chooseSpots(`c${i}`, 'opp', { title: `Damage counter ${i + 1} of 12` }),
        act((ctx) => putCounters(ctx, foe(ctx), picked(ctx, `c${i}`)[0] ?? -9, 1)),
      ]).flat(),
    ],
  },
});
register('Gengar & Mimikyu GX', {
  attacks: { Poltergeist: [damage((ctx) => 50 * opp(ctx).hand.filter((u) => card(ctx, u).category === 'Trainer').length)] },
});
register('Lugia V', {
  attacks: {
    'Read the Wind': [when((ctx) => me(ctx).hand.length > 0, chooseCards('d', (ctx) => me(ctx).hand, { title: 'Discard a card', min: 1 }), moveCards('d', 'hand', 'discard'), drawCards(3))],
  },
});
register('Ting-Lu', {
  attacks: {
    'Ground Crasher': [
      printedDamage('30'),
      when(
        (ctx) => !!ctx.s.stadium,
        act((ctx) => {
          opp(ctx).bench.forEach((_b, i) => damageTo(ctx, foe(ctx), i, 30));
          discardStadium(ctx);
        }),
      ),
    ],
  },
});
register('Smoochum', {
  attacks: {
    'Delightful Kiss': [
      chooseCards('e', matching(deckOf, basicEnergy('Psychic')), { title: 'Choose up to 2 Basic Psychic Energy', max: 2, seen: deckOf }),
      chooseSpots('to', 'me', { title: 'Attach them to a Benched Pokémon', filter: (_c, t) => t.spot !== ACTIVE }),
      attachCards('e', 'deck', 'to'),
      shuffleDeck,
    ],
  },
});

// ---- Abilities ------------------------------------------------------------------------------------------------------

register("Hop's Snorlax", {
  passive: {
    // doesn't stack: only the first Hop's Snorlax in play counts
    dealt: (q, a, d) => {
      const first = inPlay(q.s, q.src.owner).find((x) => pokemonOf(q.s, q.db, x.slot).name === "Hop's Snorlax");
      return first?.slot === q.src.slot && a.owner === q.src.owner && d.spot === ACTIVE && pokemonOf(q.s, q.db, a.slot).name.startsWith("Hop's") ? 30 : 0;
    },
  },
});
register('Dunsparce', { passive: { weakness: (q, t) => (pokemonOf(q.s, q.db, t.slot).types?.includes('Colorless') ? [] : undefined) } });
register('Gardevoir', {
  abilities: {
    'Shining Arcana': {
      steps: [
        chooseCards('e', (ctx) => deckOf(ctx).slice(0, 2).filter((u) => basicEnergy()(card(ctx, u))), { title: 'Attach any basic Energy (the rest go to your hand)', max: 2, seen: (ctx) => deckOf(ctx).slice(0, 2) }),
        ...[0, 1].map((i) =>
          when(
            (ctx) => picked(ctx, 'e').length > i,
            chooseSpots(`to${i}`, 'me', { title: `Attach Energy ${i + 1} to` }),
            act((ctx) => (ctx.f.vars[`e${i}`] = [picked(ctx, 'e')[i]])),
            attachCards(`e${i}`, 'deck', `to${i}`),
          ),
        ),
        act((ctx) => me(ctx).hand.push(...me(ctx).deck.splice(0, 2 - picked(ctx, 'e').length))),
      ],
    },
  },
});
register('Gardevoir ex', {
  abilities: {
    'Psychic Embrace': {
      once: false,
      steps: [
        chooseCards('e', matching((ctx) => me(ctx).discard, basicEnergy('Psychic')), { title: 'Choose a Basic Psychic Energy', min: 1 }),
        chooseSpots('to', 'me', { title: 'Attach it to a Psychic Pokémon', filter: (ctx, t) => typed('Psychic')(pokemonOf(ctx.s, ctx.db, t.slot)) && hpAbove(ctx.s, ctx.db, t, 20) }),
        attachCards('e', 'discard', 'to'),
        act((ctx) => {
          const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -9);
          if (t && picked(ctx, 'e').length) t.slot.damage += 20;
        }),
      ],
      canUse: (s, db, p) =>
        s.players[p].discard.some((u) => basicEnergy('Psychic')(cardOf(s, db, u))) &&
        inPlay(s, p).some((x) => typed('Psychic')(pokemonOf(s, db, x.slot)) && hpAbove(s, db, { ...x, owner: p }, 20)),
    },
  },
});
/** The Pokémon would survive `damage` more */
function hpAbove(s: GameState, db: Db, t: Target, dmg: number) {
  return (pokemonOf(s, db, t.slot).hp ?? 0) - t.slot.damage > dmg;
}
register('Charmeleon', { passive: { noEffects: (q, t, by) => by === 'attack' && onIt(q, t) } });
register('Radiant Charizard', {
  passive: { cost: (q, t, _a, printed) => (onIt(q, t) ? lessColorless(printed, 6 - q.s.players[oppOf(t.owner)].prizes.length) : undefined) },
});
register('Hawlucha', {
  abilities: {
    'Flying Entry': {
      when: 'benched',
      steps: [
        chooseSpots('t', 'opp', { title: 'Put 1 damage counter on each of 2 Benched Pokémon', min: 2, max: 2, filter: (_c, t) => t.spot !== ACTIVE }),
        act((ctx) => picked(ctx, 't').forEach((spot) => putCounters(ctx, foe(ctx), spot, 1))),
      ],
    },
  },
});
register('Archeops', { abilities: { 'Primal Turbo': { steps: [chooseCards('e', matching(deckOf, (c) => c.category === 'Energy' && !c.basicEnergy), { title: 'Choose up to 2 Special Energy', max: 2, seen: deckOf }), chooseSpots('to', 'me', { title: 'Attach them to' }), attachCards('e', 'deck', 'to'), shuffleDeck] } } });
register('Pikachu ex', { passive: { survive: (q, t) => onIt(q, t) && !!q.s.fullHp?.includes(t.slot.stack[0]) } });
register('Magcargo', {
  abilities: {
    'Smooth Over': {
      steps: [
        chooseCards('c', deckOf, { title: 'Choose a card to put on top of your deck', min: 1, seen: deckOf }),
        shuffleDeck,
        act((ctx) => {
          const [u] = picked(ctx, 'c');
          const p = me(ctx);
          if (u === undefined) return;
          p.deck.splice(p.deck.indexOf(u), 1);
          p.deck.unshift(u);
        }),
      ],
    },
  },
});
register('Okidogi', {
  passive: {
    hp: (q, t) => (onIt(q, t) && t.slot.energy.some((u) => cardOf(q.s, q.db, u).provides?.some((x) => x === 'Darkness' || x === 'Any')) ? 100 : 0),
    dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && a.slot.energy.some((u) => cardOf(q.s, q.db, u).provides?.some((x) => x === 'Darkness' || x === 'Any')) ? 100 : 0),
  },
});

// ---- Trainers -------------------------------------------------------------------------------------------------------

trainer('Ball Guy', [
  chooseCards('b', (ctx) => {
    // different Items: one of each name
    const seen = new Set<string>();
    return deckOf(ctx).filter((u) => {
      const c = card(ctx, u);
      if (c.trainerType !== 'Item' || !c.name.includes('Ball') || seen.has(c.name)) return false;
      seen.add(c.name);
      return true;
    });
  }, { title: 'Choose up to 3 different Ball Items', max: 3, seen: deckOf }),
  moveCards('b', 'deck', 'hand'),
  shuffleDeck,
]);
trainer('Sidney', [
  chooseCards('d', (ctx) => opp(ctx).hand.filter((u) => ['Tool', 'Stadium'].includes(card(ctx, u).trainerType ?? '') || (card(ctx, u).category === 'Energy' && !card(ctx, u).basicEnergy)), {
    title: 'Discard up to 2 Pokémon Tools, Special Energy and Stadiums',
    max: 2,
    seen: (ctx) => opp(ctx).hand,
  }),
  act((ctx) => {
    for (const u of picked(ctx, 'd')) {
      opp(ctx).hand.splice(opp(ctx).hand.indexOf(u), 1);
      opp(ctx).discard.push(u);
    }
  }),
]);
for (const [name, k] of [['Battle Compressor Team Flare Gear', 3], ['Brilliant Blender', 5]] as const)
  trainer(name, [chooseCards('d', deckOf, { title: `Discard up to ${k} cards from your deck`, max: k, seen: deckOf }), moveCards('d', 'deck', 'discard'), shuffleDeck]);
trainer("Team Yell's Cheer", [
  chooseCards('c', matching((ctx) => me(ctx).discard, (c) => c.category === 'Pokemon' || (c.trainerType === 'Supporter' && c.name !== "Team Yell's Cheer")), { title: 'Choose up to 3', max: 3 }),
  moveCards('c', 'discard', 'deck'),
]);
trainer('Echoing Horn', [
  chooseCards('b', (ctx) => opp(ctx).discard.filter((u) => isBasicPokemon(card(ctx, u))), { title: "Put a Basic Pokémon onto your opponent's Bench", min: 1 }),
  act((ctx) => {
    const [u] = picked(ctx, 'b');
    if (u === undefined || opp(ctx).bench.length >= 5) return;
    opp(ctx).discard.splice(opp(ctx).discard.indexOf(u), 1);
    opp(ctx).bench.push({ stack: [u], energy: [], damage: 0, conditions: [], since: ctx.s.turn });
  }),
], (s, db, p) => s.players[oppOf(p)].bench.length < 5 && s.players[oppOf(p)].discard.some((u) => isBasicPokemon(cardOf(s, db, u))));
trainer('Megaton Blower', [
  act((ctx) => {
    for (const x of inPlay(ctx.s, foe(ctx))) {
      if (x.slot.tool !== undefined) opp(ctx).discard.push(x.slot.tool);
      x.slot.tool = undefined;
      const special = x.slot.energy.filter((u) => !card(ctx, u).basicEnergy);
      x.slot.energy = x.slot.energy.filter((u) => !special.includes(u));
      opp(ctx).discard.push(...special);
    }
    discardStadium(ctx);
  }),
]);
trainer('Miss Fortune Sisters', [
  chooseCards('d', (ctx) => opp(ctx).deck.slice(0, 5).filter((u) => card(ctx, u).trainerType === 'Item'), { title: 'Discard any Items', max: 5, seen: (ctx) => opp(ctx).deck.slice(0, 5) }),
  act((ctx) => {
    const o = opp(ctx);
    for (const u of picked(ctx, 'd')) {
      o.deck.splice(o.deck.indexOf(u), 1);
      o.discard.push(u);
    }
  }),
  act((ctx) => shuffle(ctx.s, opp(ctx).deck)),
]);
trainer('Roxanne', [
  act((ctx) => {
    handIntoDeck(ctx, 0);
    handIntoDeck(ctx, 1);
    draw(ctx.s, foe(ctx), 2);
  }),
  drawCards(6),
], (s, _db, p) => s.players[oppOf(p)].prizes.length <= 3);
trainer("Erika's Invitation", [
  chooseCards('b', (ctx) => opp(ctx).hand.filter((u) => isBasicPokemon(card(ctx, u))), { title: "Put a Basic Pokémon from your opponent's hand onto their Bench", min: 1, seen: (ctx) => opp(ctx).hand }),
  act((ctx) => {
    const [u] = picked(ctx, 'b');
    const o = opp(ctx);
    if (u === undefined || o.bench.length >= 5) return;
    o.hand.splice(o.hand.indexOf(u), 1);
    o.bench.push({ stack: [u], energy: [], damage: 0, conditions: [], since: ctx.s.turn });
    const i = o.bench.length - 1;
    const leaving = o.active;
    o.active = o.bench.splice(i, 1)[0];
    if (leaving) {
      leaving.conditions = [];
      o.bench.push(leaving);
    }
    log(ctx.s, `Switched in ${card(ctx, u).name}.`, ctx.f.player);
  }),
]);
trainer('Electropower', [lasting('bonusType:Lightning', 'thisTurn', 'player', 30)]);
trainer('Electric Generator', [
  chooseCards('e', (ctx) => deckOf(ctx).slice(0, 5).filter((u) => basicEnergy('Lightning')(card(ctx, u))), { title: 'Attach up to 2 Basic Lightning Energy', max: 2, seen: (ctx) => deckOf(ctx).slice(0, 5) }),
  ...[0, 1].map((i) =>
    when(
      (ctx) => picked(ctx, 'e').length > i,
      chooseSpots(`to${i}`, 'me', { title: `Attach Energy ${i + 1} to`, filter: (ctx, t) => t.spot !== ACTIVE && typed('Lightning')(pokemonOf(ctx.s, ctx.db, t.slot)) }),
      act((ctx) => (ctx.f.vars[`e${i}`] = [picked(ctx, 'e')[i]])),
      attachCards(`e${i}`, 'deck', `to${i}`),
    ),
  ),
  shuffleDeck,
]);
register('Collapsed Stadium', { trainer: { steps: [] }, passive: {} });
register('Thunder Mountain ◇', {
  trainer: { steps: [] },
  passive: {
    cost: (q, t, _a, printed) => {
      if (!typed('Lightning')(pokemonOf(q.s, q.db, t.slot))) return undefined;
      const out = [...printed];
      const i = out.lastIndexOf('Lightning');
      if (i >= 0) out.splice(i, 1);
      return out;
    },
  },
});

// ---- Tools and Energy -----------------------------------------------------------------------------------------------

register('Fighting Fury Belt', {
  passive: {
    hp: (q, t) => (onIt(q, t) && t.slot.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) ? 40 : 0),
    dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && a.slot.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, a.slot)) ? 10 : 0),
  },
});
register('Choice Belt', { passive: { dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && isV(pokemonOf(q.s, q.db, d.slot)) ? 30 : 0) } });
register('Counter Gain', {
  passive: { cost: (q, t, _a, printed) => (onIt(q, t) && q.s.players[t.owner].prizes.length > q.s.players[oppOf(t.owner)].prizes.length ? lessColorless(printed, 1) : undefined) },
});
register('Triple Acceleration Energy', {
  passive: {
    provides: (q, t, e) => (e === q.src.uid ? (pokemonOf(q.s, q.db, t.slot).stage !== 'Basic' ? ['Colorless', 'Colorless', 'Colorless'] : []) : undefined),
    endTurn: (q) => {
      const slot = q.src.slot;
      if (!slot) return;
      slot.energy = slot.energy.filter((u) => u !== q.src.uid);
      q.s.players[q.src.owner].discard.push(q.src.uid);
    },
  },
});
register('Rainbow Energy', {
  attach: [
    act((ctx) => {
      const t = ctx.f.spot === undefined ? undefined : targetAt(ctx.s, ctx.f.player, ctx.f.spot);
      if (t) t.slot.damage += 10;
    }),
  ],
});
register('Strong Energy', {
  passive: {
    provides: (q, t, e) => (e === q.src.uid ? (typed('Fighting')(pokemonOf(q.s, q.db, t.slot)) ? ['Fighting'] : []) : undefined),
    dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && typed('Fighting')(pokemonOf(q.s, q.db, a.slot)) ? 20 : 0),
  },
});
register('Hiding Darkness Energy', { passive: { retreat: (q, t) => (onIt(q, t) && typed('Darkness')(pokemonOf(q.s, q.db, t.slot)) ? -99 : 0) } });

