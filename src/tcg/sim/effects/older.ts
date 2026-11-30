// Expanded and Gym Leader Challenge cards from older eras (Black & White to Sword & Shield) whose text the compiler
// can't read, most-played first (see `npm run sim:coverage expanded`)
import { cardOf, isBasicPokemon, pokemonOf, top } from '../cards';
import { targetAt } from '../mods';
import { shuffle } from '../rng';
import { draw, inPlay, log, switchActive } from '../zones';
import { ACTIVE } from '../types';
import type { Db, GameState, Player, SimCard, Slot } from '../types';
import {
  act,
  attachCards,
  basicEnergy,
  card,
  chooseCards,
  chooseOption,
  chooseSpots,
  damageTo,
  deckOf,
  discardEnergy,
  discardHand,
  drawCards,
  flipCoins,
  foe,
  gust,
  handIntoDeck,
  handOf,
  heads,
  lasting,
  matching,
  may,
  me,
  moveCards,
  opp,
  picked,
  search,
  shuffleDeck,
  switchSteps,
  when,
  yes,
} from './ops';
import { attackName, callAttack, discardStadium, pickAttackOf } from './more';
import { register, type Ctx, type Q, type Step, type Target } from './registry';

const trainer = (name: string, steps: Step[], canPlay?: (s: GameState, db: Db, p: Player) => boolean) => register(name, { trainer: { steps, canPlay } });
const pokemon = (c: SimCard) => c.category === 'Pokemon';
const oppOf = (p: Player): Player => (p === 0 ? 1 : 0);
const onIt = (q: Q, t: Target) => q.src.slot === t.slot;
const hasBench = (s: GameState, _db: Db, p: Player) => s.players[p].bench.length > 0;
const isV = (c: SimCard) => /^V(MAX|STAR)?$/.test(c.suffix ?? '');
const isGX = (c: SimCard) => c.suffix === 'GX' || / GX$/.test(c.name);

/** Put a Pokémon into the hand, discarding what's attached (Scoop Up Net) */
function scoopBare(ctx: Ctx, spot: number | undefined) {
  if (spot === undefined) return;
  const p = me(ctx);
  const slot: Slot | undefined = spot === ACTIVE ? p.active : p.bench[spot];
  if (!slot) return;
  p.hand.push(...slot.stack);
  p.discard.push(...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : []));
  if (spot === ACTIVE) p.active = undefined;
  else p.bench.splice(spot, 1);
}

// ---- Supporters -----------------------------------------------------------------------------------------------------

trainer('Guzma', [
  ...[chooseSpots('target', 'opp', { title: 'Switch in', filter: (_c, t) => t.spot !== ACTIVE }), gust('target')],
  when((ctx) => me(ctx).bench.length > 0, ...switchSteps()),
], (s, _db, p) => s.players[oppOf(p)].bench.length > 0);
trainer('Guzma & Hala', [
  ...search('st', 'Choose a Stadium', (c) => c.trainerType === 'Stadium', 1, 'hand'),
  when((ctx) => me(ctx).hand.length >= 2, may('more', 'Discard 2 cards to also find a Pokémon Tool and a Special Energy?')),
  when(
    (ctx) => yes(ctx, 'more'),
    chooseCards('cost', handOf, { title: 'Discard 2 cards', min: 2, max: 2 }),
    moveCards('cost', 'hand', 'discard'),
    ...search('tl', 'Choose a Pokémon Tool', (c) => c.trainerType === 'Tool', 1, 'hand'),
    ...search('se', 'Choose a Special Energy', (c) => c.category === 'Energy' && !c.basicEnergy, 1, 'hand'),
  ),
]);
trainer('Raihan', [
  chooseCards('e', matching((ctx) => me(ctx).discard, basicEnergy()), { title: 'Choose a basic Energy', min: 1 }),
  chooseSpots('to', 'me', { title: 'Attach it to' }),
  attachCards('e', 'discard', 'to'),
  when((ctx) => picked(ctx, 'e').length > 0, ...search('s', 'Choose a card', () => true, 1, 'hand')),
], (s, db, p) => s.players[p].lastKo === s.turn - 1 && s.players[p].discard.some((u) => basicEnergy()(cardOf(s, db, u))));
trainer('Hex Maniac', [lasting('noAbilities', 'oppNextTurn', 'player')]);
trainer('Marnie', [
  act((ctx) => {
    const put = handIntoDeck(ctx, 0, true) + handIntoDeck(ctx, 1, true);
    if (!put) return;
    draw(ctx.s, foe(ctx), 4);
    draw(ctx.s, ctx.f.player, 5);
  }),
]);
trainer('Gladion', [
  chooseCards('p', (ctx) => me(ctx).prizes, { title: 'Put 1 of your Prize cards into your hand', min: 1, seen: (ctx) => me(ctx).prizes }),
  act((ctx) => {
    const [u] = picked(ctx, 'p');
    const p = me(ctx);
    if (u === undefined) return;
    p.prizes.splice(p.prizes.indexOf(u), 1);
    p.hand.push(u);
    // Gladion itself becomes a Prize card (it's the Supporter in play this turn)
    if (ctx.s.flags.supporterCard === ctx.f.source) {
      p.prizes.push(ctx.f.source);
      ctx.s.flags.supporterCard = undefined;
      shuffle(ctx.s, p.prizes);
    }
  }),
]);
trainer('Klara', [
  chooseOption('mode', 'Choose 1 or both', ['Up to 2 Pokémon', 'Up to 2 basic Energy', 'Both']),
  when((ctx) => picked(ctx, 'mode')[0] !== 1, chooseCards('pk', matching((ctx) => me(ctx).discard, pokemon), { title: 'Choose up to 2 Pokémon', max: 2 }), moveCards('pk', 'discard', 'hand')),
  when((ctx) => picked(ctx, 'mode')[0] !== 0, chooseCards('en', matching((ctx) => me(ctx).discard, basicEnergy()), { title: 'Choose up to 2 basic Energy', max: 2 }), moveCards('en', 'discard', 'hand')),
]);
trainer('Cynthia & Caitlin', [
  when((ctx) => me(ctx).hand.length > 0, may('more', 'Discard a card to also draw 3?')),
  when((ctx) => yes(ctx, 'more'), chooseCards('cost', handOf, { title: 'Discard a card', min: 1 }), moveCards('cost', 'hand', 'discard')),
  chooseCards('su', matching((ctx) => me(ctx).discard, (c) => c.trainerType === 'Supporter' && c.name !== 'Cynthia & Caitlin'), {
    title: 'Put a Supporter into your hand',
    min: 1,
  }),
  act((ctx) => {
    // not the card just discarded for the effect
    const [u] = picked(ctx, 'su');
    if (u === undefined || picked(ctx, 'cost').includes(u)) return;
    me(ctx).discard.splice(me(ctx).discard.indexOf(u), 1);
    me(ctx).hand.push(u);
  }),
  when((ctx) => yes(ctx, 'more'), drawCards(3)),
]);
trainer('Faba', [
  chooseCards('c', (ctx) => [
    ...inPlay(ctx.s, foe(ctx)).flatMap((x) => [...(x.slot.tool !== undefined ? [x.slot.tool] : []), ...x.slot.energy.filter((u) => !card(ctx, u).basicEnergy)]),
    ...(ctx.s.stadium ? [ctx.s.stadium.uid] : []),
  ], { title: 'Put a Pokémon Tool, Special Energy or Stadium in the Lost Zone', min: 1 }),
  act((ctx) => {
    const [u] = picked(ctx, 'c');
    if (u === undefined) return;
    if (ctx.s.stadium?.uid === u) {
      ctx.s.players[ctx.s.stadium.owner].lostZone.push(u);
      ctx.s.stadium = undefined;
      return;
    }
    for (const x of inPlay(ctx.s, foe(ctx))) {
      if (x.slot.tool === u) x.slot.tool = undefined;
      else if (x.slot.energy.includes(u)) x.slot.energy.splice(x.slot.energy.indexOf(u), 1);
      else continue;
      opp(ctx).lostZone.push(u);
    }
  }),
]);
trainer('Plumeria', [
  chooseCards('cost', handOf, { title: 'Discard 2 cards', min: 2, max: 2 }),
  moveCards('cost', 'hand', 'discard'),
  chooseCards('e', (ctx) => inPlay(ctx.s, foe(ctx)).flatMap((x) => x.slot.energy), { title: "Discard an Energy from your opponent's Pokémon", min: 1 }),
  discardEnergy('e'),
], (s, _db, p) => s.players[p].hand.length - 1 >= 2 && inPlay(s, oppOf(p)).some((x) => x.slot.energy.length > 0));
trainer('Avery', [
  drawCards(3),
  // the opponent chooses which Benched Pokémon go
  chooseSpots('keep', 'opp', { title: 'Choose 3 Benched Pokémon to keep', by: 'opp', min: 3, max: 3, filter: (_c, t) => t.spot !== ACTIVE }),
  act((ctx) => {
    const o = opp(ctx);
    if (o.bench.length <= 3) return;
    const keep = picked(ctx, 'keep');
    const gone = o.bench.filter((_b, i) => !keep.includes(i));
    o.bench = o.bench.filter((_b, i) => keep.includes(i));
    for (const b of gone) o.discard.push(...b.stack, ...b.energy, ...(b.tool !== undefined ? [b.tool] : []));
  }),
]);
trainer('Cyllene', [
  flipCoins('c', 2),
  chooseCards('back', (ctx) => me(ctx).discard, { title: 'Put cards on top of your deck (first chosen on top)', max: (ctx) => heads(ctx, 'c') }),
  act((ctx) => {
    const p = me(ctx);
    const cs = picked(ctx, 'back');
    p.discard = p.discard.filter((u) => !cs.includes(u));
    p.deck = [...cs, ...p.deck];
  }),
]);

// ---- Items ----------------------------------------------------------------------------------------------------------

trainer('Hisuian Heavy Ball', [
  chooseCards('b', (ctx) => me(ctx).prizes.filter((u) => isBasicPokemon(card(ctx, u))), { title: 'You may take a Basic Pokémon from your Prize cards', seen: (ctx) => me(ctx).prizes }),
  act((ctx) => {
    const p = me(ctx);
    const [u] = picked(ctx, 'b');
    if (u === undefined) return;
    // the Ball takes its place (it's in the discard pile already, as a played Item)
    p.prizes.splice(p.prizes.indexOf(u), 1, ctx.f.source);
    p.hand.push(u);
    p.discard.splice(p.discard.indexOf(ctx.f.source), 1);
    shuffle(ctx.s, p.prizes);
  }),
]);
trainer('Rescue Stretcher', [
  chooseOption('mode', 'Choose 1', ['Put a Pokémon into your hand', 'Shuffle 3 Pokémon into your deck']),
  when((ctx) => picked(ctx, 'mode')[0] === 0, chooseCards('a', matching((ctx) => me(ctx).discard, pokemon), { title: 'Choose a Pokémon', min: 1 }), moveCards('a', 'discard', 'hand')),
  when((ctx) => picked(ctx, 'mode')[0] === 1, chooseCards('b', matching((ctx) => me(ctx).discard, pokemon), { title: 'Choose 3 Pokémon', min: 3, max: 3 }), moveCards('b', 'discard', 'deck')),
], (s, db, p) => s.players[p].discard.some((u) => pokemon(cardOf(s, db, u))));
trainer('Field Blower', [
  chooseCards('c', (ctx) => [...[0, 1].flatMap((pl) => inPlay(ctx.s, pl as Player).flatMap((x) => (x.slot.tool !== undefined ? [x.slot.tool] : []))), ...(ctx.s.stadium ? [ctx.s.stadium.uid] : [])], {
    title: 'Discard up to 2 Pokémon Tools and Stadiums',
    max: 2,
  }),
  act((ctx) => {
    for (const u of picked(ctx, 'c')) {
      if (ctx.s.stadium?.uid === u) discardStadium(ctx);
      for (const pl of [0, 1] as Player[])
        for (const x of inPlay(ctx.s, pl))
          if (x.slot.tool === u) {
            x.slot.tool = undefined;
            ctx.s.players[pl].discard.push(u);
          }
    }
  }),
], (s) => !!s.stadium || [0, 1].some((pl) => inPlay(s, pl as Player).some((x) => x.slot.tool !== undefined)));
trainer('Escape Rope', [
  chooseSpots('o', 'opp', { title: 'Choose your new Active Pokémon', by: 'opp', filter: (_c, t) => t.spot !== ACTIVE }),
  act((ctx) => {
    const [spot] = picked(ctx, 'o');
    if (spot !== undefined) switchActive(ctx.s, foe(ctx), spot);
  }),
  when((ctx) => me(ctx).bench.length > 0, ...switchSteps()),
], (s, _db, p) => s.players[p].bench.length > 0 || s.players[oppOf(p)].bench.length > 0);
trainer('Scoop Up Net', [
  chooseSpots('t', 'me', { title: 'Put a Pokémon into your hand', filter: (ctx, t) => !isV(pokemonOf(ctx.s, ctx.db, t.slot)) && !isGX(pokemonOf(ctx.s, ctx.db, t.slot)) }),
  act((ctx) => scoopBare(ctx, picked(ctx, 't')[0])),
]);
trainer('Tag Call', search('s', 'Choose up to 2 TAG TEAM cards', (c) => c.name.includes(' & '), 2, 'hand'));
trainer('Acro Bike', [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 2), { title: 'Put 1 into your hand (the other is discarded)', min: 1 }),
  moveCards('c', 'deck', 'hand'),
  act((ctx) => me(ctx).discard.push(...me(ctx).deck.splice(0, 1))),
], (s, _db, p) => s.players[p].deck.length > 0);
trainer('Switch Cart', [
  chooseSpots('sw', 'me', { title: 'Switch in', filter: (_c, t) => t.spot !== ACTIVE }),
  act((ctx) => {
    const [spot] = picked(ctx, 'sw');
    if (spot === undefined) return;
    const leaving = me(ctx).active;
    switchActive(ctx.s, ctx.f.player, spot);
    if (leaving) leaving.damage = Math.max(0, leaving.damage - 30);
  }),
], (s, db, p) => hasBench(s, db, p) && !!s.players[p].active && isBasicPokemon(pokemonOf(s, db, s.players[p].active!)));
trainer("Trainers' Mail", [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 4).filter((u) => card(ctx, u).category === 'Trainer' && card(ctx, u).name !== "Trainers' Mail"), {
    title: 'You may take a Trainer',
    seen: (ctx) => deckOf(ctx).slice(0, 4),
  }),
  moveCards('c', 'deck', 'hand'),
  shuffleDeck,
]);
trainer('Trekking Shoes', [
  may('take', 'Put the top card of your deck into your hand?'),
  act((ctx) => {
    const p = me(ctx);
    const [u] = p.deck.splice(0, 1);
    if (u === undefined) return;
    if (yes(ctx, 'take')) p.hand.push(u);
    else {
      p.discard.push(u);
      draw(ctx.s, ctx.f.player, 1);
    }
  }),
], (s, _db, p) => s.players[p].deck.length > 0);

// ---- Stadiums -------------------------------------------------------------------------------------------------------

register('Silent Lab', { trainer: { steps: [] }, passive: { noAbilities: (q, t) => t.slot.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) } });
register('Path to the Peak', { trainer: { steps: [] }, passive: { noAbilities: (q, t) => !!pokemonOf(q.s, q.db, t.slot).ruleBox } });
register('Lost City', { trainer: { steps: [] }, passive: {} });
register('Temple of Sinnoh', { trainer: { steps: [] }, passive: {} });
register('Chaotic Swell', { trainer: { steps: [] }, passive: {} });
register('PokéStop', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      act((ctx) => {
        const p = me(ctx);
        const top3 = p.deck.splice(0, 3);
        for (const u of top3) (card(ctx, u).trainerType === 'Item' ? p.hand : p.discard).push(u);
      }),
    ],
    canUse: (s, _db, p) => s.players[p].deck.length > 0,
  },
});

// ---- Tools and Energy -----------------------------------------------------------------------------------------------

register('Forest Seal Stone', {
  abilities: {
    'Star Alchemy': {
      steps: search('s', 'Choose a card', () => true, 1, 'hand'),
      canUse: (s, db, p, spot) => {
        const t = targetAt(s, p, spot);
        return !!t && isV(pokemonOf(s, db, t.slot));
      },
    },
  },
});
register('Luxurious Cape', {
  passive: {
    hp: (q, t) => (onIt(q, t) && !pokemonOf(q.s, q.db, t.slot).ruleBox ? 100 : 0),
    prizes: (q, ko) => (onIt(q, ko) && !pokemonOf(q.s, q.db, ko.slot).ruleBox ? 1 : 0),
  },
});
register('U-Turn Board', { passive: { retreat: (q, t) => (onIt(q, t) ? -1 : 0) } });
register("Hop's Choice Band", {
  passive: {
    dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && pokemonOf(q.s, q.db, a.slot).name.startsWith("Hop's") ? 30 : 0),
    cost: (q, t, _attack, printed) => {
      if (!onIt(q, t) || !pokemonOf(q.s, q.db, t.slot).name.startsWith("Hop's")) return undefined;
      const out = [...printed];
      const i = out.lastIndexOf('Colorless');
      if (i >= 0) out.splice(i, 1);
      return out;
    },
  },
});
register('Counter Energy', {
  passive: {
    provides: (q, t, e) => {
      if (e !== q.src.uid) return undefined;
      const c = pokemonOf(q.s, q.db, t.slot);
      const behind = q.s.players[t.owner].prizes.length > q.s.players[oppOf(t.owner)].prizes.length;
      return behind && !isGX(c) && c.suffix !== 'EX' ? ['Any', 'Any'] : ['Colorless'];
    },
  },
});
register('Reversal Energy', {
  passive: {
    provides: (q, t, e) => {
      if (e !== q.src.uid) return undefined;
      const c = pokemonOf(q.s, q.db, t.slot);
      const behind = q.s.players[t.owner].prizes.length > q.s.players[oppOf(t.owner)].prizes.length;
      return behind && c.stage !== 'Basic' && !c.ruleBox ? ['Any', 'Any', 'Any'] : ['Colorless'];
    },
  },
});
register('Capture Energy', { attach: search('b', 'Choose a Basic Pokémon for your Bench', isBasicPokemon, 1, 'bench') });
register('Speed Lightning Energy', {
  attach: [when((ctx) => ctx.f.spot !== undefined && !!targetAt(ctx.s, ctx.f.player, ctx.f.spot) && !!pokemonOf(ctx.s, ctx.db, targetAt(ctx.s, ctx.f.player, ctx.f.spot)!.slot).types?.includes('Lightning'), drawCards(2))],
});
register('Powerful Colorless Energy', {
  passive: { dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && pokemonOf(q.s, q.db, a.slot).types?.includes('Colorless') ? 20 : 0) },
});

// ---- Pokémon --------------------------------------------------------------------------------------------------------

register('Squawkabilly ex', {
  abilities: {
    'Squawk and Seize': {
      oncePerName: true,
      steps: [discardHand, drawCards(6)],
      canUse: (s, _db, p) => s.turn === (s.first === p ? 1 : 2),
    },
  },
});
register('Radiant Greninja', {
  abilities: {
    'Concealed Cards': {
      steps: [chooseCards('cost', matching(handOf, (c) => c.category === 'Energy'), { title: 'Discard an Energy card', min: 1 }), moveCards('cost', 'hand', 'discard'), drawCards(2)],
      canUse: (s, db, p) => s.players[p].hand.some((u) => cardOf(s, db, u).category === 'Energy'),
    },
  },
});
register('Xatu', {
  abilities: {
    'Clairvoyant Sense': {
      steps: [
        chooseCards('e', matching(handOf, basicEnergy('Psychic')), { title: 'Choose a Basic Psychic Energy', min: 1 }),
        chooseSpots('to', 'me', { title: 'Attach it to a Benched Pokémon', filter: (_c, t) => t.spot !== ACTIVE }),
        attachCards('e', 'hand', 'to'),
        when((ctx) => picked(ctx, 'e').length > 0, drawCards(2)),
      ],
      canUse: (s, db, p) => s.players[p].bench.length > 0 && s.players[p].hand.some((u) => basicEnergy('Psychic')(cardOf(s, db, u))),
    },
  },
});
register('Oranguru', {
  abilities: {
    'Primate Wisdom': {
      steps: [
        chooseCards('c', handOf, { title: 'Switch a card from your hand with the top card of your deck', min: 1 }),
        act((ctx) => {
          const p = me(ctx);
          const [u] = picked(ctx, 'c');
          const [t] = p.deck.splice(0, 1, u);
          p.hand.splice(p.hand.indexOf(u), 1, t);
        }),
      ],
      canUse: (s, _db, p) => s.players[p].hand.length > 0 && s.players[p].deck.length > 0,
    },
  },
});
register('Skwovet', {
  abilities: {
    'Nest Stash': {
      steps: [
        act((ctx) => {
          if (handIntoDeck(ctx, ctx.f.player, true)) draw(ctx.s, ctx.f.player, 1);
        }),
      ],
    },
  },
});
register('Marshadow', {
  abilities: {
    'Resetting Hole': {
      steps: [
        act((ctx) => {
          discardStadium(ctx);
          const spot = ctx.f.spot;
          const p = me(ctx);
          if (spot === undefined || spot === ACTIVE) return;
          const [slot] = p.bench.splice(spot, 1);
          p.discard.push(...slot.stack, ...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : []));
        }),
      ],
      canUse: (s, _db, _p, spot) => spot !== ACTIVE && !!s.stadium,
    },
  },
});
register('Flutter Mane', {
  passive: {
    noAbilities: (q, t, ability) => q.src.spot === ACTIVE && t.owner !== q.src.owner && t.spot === ACTIVE && ability !== 'Midnight Fluttering',
  },
});
register('Mew ex', {
  attacks: {
    'Genome Hacking': [
      pickAttackOf('a', (ctx) => (opp(ctx).active ? top(opp(ctx).active!) : undefined)),
      callAttack((ctx) => (opp(ctx).active ? top(opp(ctx).active!) : undefined), (ctx) => attackName(ctx, opp(ctx).active ? top(opp(ctx).active!) : undefined, 'a')),
    ],
  },
});
register('Mimikyu', {
  attacks: {
    // the attack the opponent used last turn, unless it was a GX attack
    Copycat: [
      callAttack(
        (ctx) => {
          const l = ctx.s.lastAttack?.[foe(ctx)];
          return l && l.turn === ctx.s.turn - 1 && !/ GX$/.test(l.name) ? l.source : undefined;
        },
        (ctx) => ctx.s.lastAttack?.[foe(ctx)]?.name,
      ),
    ],
  },
});
register('Rotom V', {
  attacks: {
    'Scrap Short': [
      chooseCards('t', matching((ctx) => me(ctx).discard, (c) => c.trainerType === 'Tool'), { title: 'Put any number of Pokémon Tools in the Lost Zone', max: 60 }),
      moveCards('t', 'discard', 'lostZone'),
      (ctx) => {
        const t = targetAt(ctx.s, foe(ctx), ACTIVE);
        if (t) log(ctx.s, `It did ${damageAct(ctx, 40 + 40 * picked(ctx, 't').length)} damage.`, ctx.f.player);
        return 'next';
      },
    ],
  },
});
const damageAct = (ctx: Ctx, n: number) => damageTo(ctx, foe(ctx), ACTIVE, n);
