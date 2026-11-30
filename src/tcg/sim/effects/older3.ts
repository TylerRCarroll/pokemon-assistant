// The long tail of Expanded and Gym Leader Challenge: cards played in only a few lists each, toward 90% of play
import { cardOf, isBasicPokemon, pokemonOf } from '../cards';
import { random, shuffle } from '../rng';
import { targetAt, unitsOf } from '../mods';
import { inPlay, log } from '../zones';
import { ACTIVE } from '../types';
import type { EnergyType } from '../../types';
import type { Db, GameState, Player, SimCard, Slot } from '../types';
import {
  act,
  attachCards,
  basicEnergy,
  card,
  chooseCards,
  chooseOption,
  chooseSpots,
  damage,
  damageChosen,
  deckOf,
  discardEnergy,
  drawCards,
  flipCoins,
  foe,
  gust,
  handOf,
  heads,
  heal,
  inflict,
  lasting,
  matching,
  may,
  me,
  moveCards,
  opp,
  picked,
  printedDamage,
  putCounters,
  search,
  selfSlot,
  shuffleDeck,
  stopIf,
  when,
  yes,
} from './ops';
import { discardStadium } from './more';
import { register, type Ctx, type Q, type Step, type Target } from './registry';
import { scoop } from './trainers';

const trainer = (name: string, steps: Step[], canPlay?: (s: GameState, db: Db, p: Player) => boolean) => register(name, { trainer: { steps, canPlay } });
const attack = (pokemon: string, name: string, steps: Step[]) => register(pokemon, { attacks: { [name]: steps } });
const passive = (pokemon: string, p: Parameters<typeof register>[1]['passive']) => register(pokemon, { passive: p });
const oppOf = (p: Player): Player => (p === 0 ? 1 : 0);
const onIt = (q: Q, t: Target) => q.src.slot === t.slot;
const typed = (type: EnergyType) => (c: SimCard) => !!c.types?.includes(type);
const pokemon = (c: SimCard) => c.category === 'Pokemon';
const isGXorEX = (c: SimCard) => c.suffix === 'GX' || c.suffix === 'EX' || / (GX|EX)$/.test(c.name);
const isVMAX = (c: SimCard) => c.suffix === 'VMAX' || / VMAX$/.test(c.name);
const isV = (c: SimCard) => /^V(MAX|STAR)?$/.test(c.suffix ?? '');
const ANCIENT = /^(Roaring Moon|Great Tusk|Flutter Mane|Brute Bonnet|Scream Tail|Sandy Shocks|Slither Wing|Walking Wake|Gouging Fire|Raging Bolt|Koraidon)( ex)?$/;
const FUTURE = /^(Iron |Miraidon)/;
export const isAncient = (c: SimCard) => ANCIENT.test(c.name);
export const isFuture = (c: SimCard) => FUTURE.test(c.name);
const energyOfType = (ctx: Ctx, slot: Slot | undefined, type: EnergyType) => (slot?.energy ?? []).filter((u) => card(ctx, u).provides?.some((x) => x === type || x === 'Any'));
/** Put a Pokémon from the discard pile onto the Bench (Abilities used from the discard pile) */
function fromDiscardToBench(ctx: Ctx): Slot | undefined {
  const p = me(ctx);
  const u = ctx.f.source;
  if (!p.discard.includes(u) || p.bench.length >= 5) return undefined;
  p.discard.splice(p.discard.indexOf(u), 1);
  const slot: Slot = { stack: [u], energy: [], damage: 0, conditions: [], since: ctx.s.turn };
  p.bench.push(slot);
  ctx.f.spot = p.bench.length - 1;
  log(ctx.s, `Put ${card(ctx, u).name} onto the Bench from the discard pile.`, ctx.f.player);
  return slot;
}
const benchFree = (s: GameState, _db: Db, p: Player) => s.players[p].bench.length < 5;

// ---- Pokémon that come back from the discard pile -------------------------------------------------------------------

register('Gengar', { abilities: { 'Netherworld Gate': { steps: [act((ctx) => { const s = fromDiscardToBench(ctx); if (s) s.damage += 30; })], fromDiscard: benchFree } } });
register('Giratina', {
  abilities: {
    'Distortion Door': {
      steps: [
        act((ctx) => void fromDiscardToBench(ctx)),
        chooseSpots('t', 'opp', { title: 'Put 1 damage counter on 2 Benched Pokémon', min: 2, max: 2, filter: (_c, t) => t.spot !== ACTIVE }),
        act((ctx) => picked(ctx, 't').forEach((spot) => putCounters(ctx, foe(ctx), spot, 1))),
      ],
      fromDiscard: benchFree,
    },
  },
  attacks: {
    'Shadow Impact': [
      printedDamage('130'),
      chooseSpots('own', 'me', { title: 'Put 4 damage counters on 1 of your Pokémon' }),
      act((ctx) => {
        const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'own')[0] ?? -9);
        if (t) t.slot.damage += 40;
      }),
    ],
  },
});
register('Darkrai GX', {
  abilities: {
    Restoration: {
      steps: [
        act((ctx) => void fromDiscardToBench(ctx)),
        chooseCards('e', matching((ctx) => me(ctx).discard, (c) => c.category === 'Energy' && !!c.provides?.includes('Darkness')), { title: 'Attach a Darkness Energy', min: 1 }),
        attachCards('e', 'discard', 'self'),
      ],
      fromDiscard: benchFree,
    },
  },
  attacks: { 'Dead End GX': [act((ctx) => { const t = targetAt(ctx.s, foe(ctx), ACTIVE); if (t?.slot.conditions.length) t.slot.damage = 9999; })] },
});

// ---- Pokémon: attacks -----------------------------------------------------------------------------------------------

attack('Gardevoir ex', 'Miracle Force', [printedDamage('190'), act((ctx) => selfSlot(ctx) && (selfSlot(ctx)!.conditions = []))]);
attack('Trevenant & Dusknoir GX', 'Night Watch', [
  printedDamage('150'),
  act((ctx) => {
    // 2 cards at random from the opponent's hand, shuffled into their deck
    const o = opp(ctx);
    for (let i = 0; i < 2 && o.hand.length; i++) o.deck.push(...o.hand.splice(Math.floor(random(ctx.s) * o.hand.length), 1));
    shuffle(ctx.s, o.deck);
  }),
]);
attack('Cresselia', 'Moonglow Reverse', [
  chooseSpots('t', 'opp', { title: 'Move the damage counters to' }),
  act((ctx) => {
    const t = targetAt(ctx.s, foe(ctx), picked(ctx, 't')[0] ?? -9);
    if (!t) return;
    for (const x of inPlay(ctx.s, ctx.f.player)) {
      const n = Math.min(20, x.slot.damage);
      x.slot.damage -= n;
      t.slot.damage += n;
    }
  }),
]);
attack('Cobalion', 'Follow-Up', [
  printedDamage('30'),
  chooseSpots('to', 'me', { title: 'Choose up to 2 Benched Pokémon', min: 0, max: 2, filter: (_c, t) => t.spot !== ACTIVE }),
  act((ctx) => {
    const p = me(ctx);
    for (const spot of picked(ctx, 'to')) {
      const e = p.deck.find((u) => basicEnergy()(card(ctx, u)));
      const t = targetAt(ctx.s, ctx.f.player, spot);
      if (e === undefined || !t) continue;
      p.deck.splice(p.deck.indexOf(e), 1);
      t.slot.energy.push(e);
    }
  }),
  shuffleDeck,
]);
passive('Cobalion', {
  dealt: (q, a, d) => (a.owner === q.src.owner && d.spot === ACTIVE && a.slot.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, a.slot)) && typed('Darkness')(pokemonOf(q.s, q.db, d.slot)) ? 30 : 0),
});
attack('Eternatus V', 'Power Accelerator', [
  printedDamage('30'),
  when((ctx) => me(ctx).bench.length > 0, chooseCards('e', matching(handOf, (c) => c.category === 'Energy' && !!c.provides?.includes('Darkness')), { title: 'You may attach a Darkness Energy' })),
  when((ctx) => picked(ctx, 'e').length > 0, chooseSpots('to', 'me', { title: 'To which Benched Pokémon', filter: (_c, t) => t.spot !== ACTIVE }), attachCards('e', 'hand', 'to')),
]);
attack('Eternatus V', 'Dynamax Cannon', [damage((ctx) => 120 + (opp(ctx).active && isVMAX(pokemonOf(ctx.s, ctx.db, opp(ctx).active!)) ? 120 : 0))]);
attack('Eternatus VMAX', 'Dread End', [damage((ctx) => 30 * inPlay(ctx.s, ctx.f.player).filter((x) => typed('Darkness')(pokemonOf(ctx.s, ctx.db, x.slot))).length)]);
// Eternal Zone's 8-Pokémon Bench is in benchMax (mods.ts); its "no non-Darkness Pokémon" half isn't enforced
register('Eternatus VMAX', { passive: {} });
register('Weavile GX', {
  abilities: {
    'Shadow Connection': {
      once: false,
      steps: [
        chooseSpots('from', 'me', { title: 'Move a basic Darkness Energy from', filter: (ctx, t) => t.slot.energy.some((u) => basicEnergy('Darkness')(card(ctx, u))) }),
        chooseSpots('to', 'me', { title: 'to', filter: (ctx, t) => t.spot !== picked(ctx, 'from')[0] }),
        act((ctx) => {
          const from = targetAt(ctx.s, ctx.f.player, picked(ctx, 'from')[0] ?? -9);
          const to = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -9);
          const e = from?.slot.energy.find((u) => basicEnergy('Darkness')(card(ctx, u)));
          if (!from || !to || e === undefined) return;
          from.slot.energy.splice(from.slot.energy.indexOf(e), 1);
          to.slot.energy.push(e);
        }),
      ],
      canUse: (s, db, p) => inPlay(s, p).length > 1 && inPlay(s, p).some((x) => x.slot.energy.some((u) => basicEnergy('Darkness')(cardOf(s, db, u)))),
    },
  },
});
attack('Umbreon & Darkrai GX', 'Black Lance', [
  printedDamage('150'),
  when(
    (ctx) => opp(ctx).bench.some((b) => isGXorEX(pokemonOf(ctx.s, ctx.db, b))),
    chooseSpots('t', 'opp', { title: 'Do 60 damage to a Benched Pokémon-GX or -EX', filter: (ctx, t) => t.spot !== ACTIVE && isGXorEX(pokemonOf(ctx.s, ctx.db, t.slot)) }),
    damageChosen('t', 60),
  ),
]);
attack('Raging Bolt', 'Thunderburst Storm', [chooseSpots('t', 'opp', { title: 'Choose a Pokémon' }), damageChosen('t', (ctx) => 30 * (selfSlot(ctx) ? unitsOf(ctx.s, ctx.db, { slot: selfSlot(ctx)!, owner: ctx.f.player, spot: ACTIVE }).length : 0))]);
attack('Raichu V', 'Fast Charge', [chooseCards('e', matching(deckOf, (c) => c.category === 'Energy' && !!c.provides?.includes('Lightning')), { title: 'Choose a Lightning Energy', seen: deckOf }), attachCards('e', 'deck', 'self'), shuffleDeck]);
attack('Raichu V', 'Dynamic Spark', [
  chooseCards('d', (ctx) => inPlay(ctx.s, ctx.f.player).flatMap((x) => energyOfType(ctx, x.slot, 'Lightning')), { title: 'Discard any amount of Lightning Energy', max: 60 }),
  discardEnergy('d'),
  damage((ctx) => 60 * picked(ctx, 'd').length),
]);
attack('Terapagos ex', 'Unified Beatdown', [stopIf((ctx) => ctx.f.player !== ctx.s.first && ctx.s.turn === 2), damage((ctx) => 30 * me(ctx).bench.length)]);
attack('Terapagos ex', 'Crown Opal', [printedDamage('180'), lasting('protectBasicNonColorless', 'oppNextTurn', 'self')]);
attack('Iron Boulder', 'Adjusted Horn', [stopIf((ctx) => me(ctx).hand.length !== opp(ctx).hand.length), printedDamage('170')]);
attack('Blacephalon', 'Fireworks Bomb', [
  act((ctx) => (ctx.f.vars.k = opp(ctx).prizes.length === 3 ? 12 : 4)),
  ...Array.from({ length: 12 }, (_, i) => [
    when((ctx) => i < (ctx.f.vars.k as number), chooseSpots(`c${i}`, 'opp', { title: `Damage counter ${i + 1}` }), act((ctx) => putCounters(ctx, foe(ctx), picked(ctx, `c${i}`)[0] ?? -9, 1))),
  ]).flat(),
]);
attack('Shadow Rider Calyrex VMAX', 'Max Geist', [damage((ctx) => 10 + 30 * inPlay(ctx.s, ctx.f.player).reduce((n, x) => n + energyOfType(ctx, x.slot, 'Psychic').length, 0))]);
attack('Shadow Rider Calyrex V', 'Shadow Mist', [printedDamage('10'), lasting('noSpecialEnergy', 'oppNextTurn', 'opponent'), lasting('noStadiums', 'oppNextTurn', 'opponent')]);
attack('Shadow Rider Calyrex V', 'Astral Barrage', [
  chooseSpots('t', 'opp', { title: 'Put 5 damage counters on each of 2 Pokémon', min: 2, max: 2 }),
  act((ctx) => picked(ctx, 't').forEach((spot) => putCounters(ctx, foe(ctx), spot, 5))),
]);
attack('Pidgeot V', 'Flight Surf', [damage((ctx) => 80 + (ctx.s.stadium?.owner === ctx.f.player ? 80 : 0))]);
attack('Jellicent ex', 'Power Press', [damage((ctx) => 80 + (selfSlot(ctx) && unitsOf(ctx.s, ctx.db, { slot: selfSlot(ctx)!, owner: ctx.f.player, spot: ACTIVE }).length >= 4 ? 80 : 0))]);
attack('Roaring Moon ex', 'Frenzied Gouging', [
  act((ctx) => {
    const t = targetAt(ctx.s, foe(ctx), ACTIVE);
    if (!t) return;
    t.slot.damage = 9999;
    if (selfSlot(ctx)) selfSlot(ctx)!.damage += 200;
  }),
]);
attack('Roaring Moon ex', 'Calamity Storm', [
  when((ctx) => !!ctx.s.stadium, may('d', 'Discard the Stadium for 120 more damage?')),
  act((ctx) => {
    if (!yes(ctx, 'd') || !ctx.s.stadium) return;
    discardStadium(ctx);
    ctx.f.vars.storm = true;
  }),
  damage((ctx) => 100 + (ctx.f.vars.storm ? 120 : 0)),
]);
attack('Zamazenta', 'Retaliate', [damage((ctx) => 100 + (me(ctx).lastKo === ctx.s.turn - 1 ? 120 : 0))]);
passive('Zamazenta', { taken: (q, d) => (onIt(q, d) && d.slot.energy.length ? 30 : 0) });
attack('Moltres', 'Top Burner', [
  act((ctx) => (ctx.f.vars.fire = energyOfType(ctx, selfSlot(ctx), 'Fire'))),
  discardEnergy('fire'),
  act((ctx) => opp(ctx).discard.push(...opp(ctx).deck.splice(0, picked(ctx, 'fire').length))),
]);
attack('Mega Gardevoir ex', 'Overflowing Wishes', [
  act((ctx) => {
    const p = me(ctx);
    for (const b of p.bench) {
      const e = p.deck.find((u) => basicEnergy('Psychic')(card(ctx, u)));
      if (e === undefined) break;
      p.deck.splice(p.deck.indexOf(e), 1);
      b.energy.push(e);
    }
  }),
  shuffleDeck,
]);
attack('Mega Gardevoir ex', 'Mega Symphonia', [damage((ctx) => 50 * inPlay(ctx.s, ctx.f.player).reduce((n, x) => n + energyOfType(ctx, x.slot, 'Psychic').length, 0))]);
attack('Noivern GX', 'Distort', [printedDamage('50'), lasting('noItems', 'oppNextTurn', 'opponent')]);
attack('Noivern GX', 'Sonic Volume', [printedDamage('120'), lasting('noSpecialEnergy', 'oppNextTurn', 'opponent')]);
attack('Rayquaza', 'Breakthrough Assault', [damage((ctx) => 20 + (selfSlot(ctx)?.movedUp === ctx.s.turn ? 90 : 0))]);
attack('Mega Absol ex', 'Terminal Period', [act((ctx) => { const t = targetAt(ctx.s, foe(ctx), ACTIVE); if (t && t.slot.damage === 60) t.slot.damage = 9999; })]);
attack('Mega Absol ex', 'Claw of Darkness', [
  printedDamage('200'),
  when((ctx) => opp(ctx).hand.length > 0, chooseCards('d', (ctx) => opp(ctx).hand, { title: 'Discard a card from their hand', min: 1, seen: (ctx) => opp(ctx).hand })),
  act((ctx) => {
    const [u] = picked(ctx, 'd');
    if (u === undefined) return;
    opp(ctx).hand.splice(opp(ctx).hand.indexOf(u), 1);
    opp(ctx).discard.push(u);
  }),
]);
attack('Iron Crown', 'Deleting Slash', [damage((ctx) => 40 + (opp(ctx).bench.length >= 3 ? 80 : 0))]);
attack('Hisuian Basculegion', 'Grudge Dive', [damage((ctx) => 30 + (me(ctx).lastKo === ctx.s.turn - 1 ? 90 : 0)), when((ctx) => me(ctx).lastKo === ctx.s.turn - 1, inflict('confused'))]);
attack('Electivire', 'Explosive Bolt', [damage((ctx) => 30 + (me(ctx).bench.some((b) => pokemonOf(ctx.s, ctx.db, b).name === 'Magmortar' && b.damage > 0) ? 90 : 0))]);
attack('Chimecho', 'Bell of Silence', [printedDamage('10'), lasting('noAbilityPokemon', 'oppNextTurn', 'opponent')]);

// ---- Pokémon: Abilities ---------------------------------------------------------------------------------------------

register('Charizard ex', {
  abilities: {
    'Infernal Reign': {
      when: 'evolved',
      steps: [
        chooseCards('e', matching(deckOf, basicEnergy('Fire')), { title: 'Choose up to 3 Basic Fire Energy', max: 3, seen: deckOf }),
        ...[0, 1, 2].map((i) =>
          when(
            (ctx) => picked(ctx, 'e').length > i,
            chooseSpots(`to${i}`, 'me', { title: `Attach Energy ${i + 1} to` }),
            act((ctx) => (ctx.f.vars[`e${i}`] = [picked(ctx, 'e')[i]])),
            attachCards(`e${i}`, 'deck', `to${i}`),
          ),
        ),
        shuffleDeck,
      ],
    },
  },
});
register('Hariyama', {
  abilities: {
    'Heave-Ho Catcher': {
      when: 'evolved',
      steps: [chooseSpots('g', 'opp', { title: 'Switch in', filter: (_c, t) => t.spot !== ACTIVE }), gust('g')],
      canUse: (s, _db, p) => s.players[oppOf(p)].bench.length > 0,
    },
  },
});
register('Revavroom', {
  abilities: {
    'Rumbling Engine': {
      steps: [chooseCards('d', matching(handOf, (c) => c.category === 'Energy'), { title: 'Discard an Energy card', min: 1 }), moveCards('d', 'hand', 'discard'), drawCards((ctx) => Math.max(0, 6 - me(ctx).hand.length))],
      canUse: (s, db, p) => s.players[p].hand.some((u) => cardOf(s, db, u).category === 'Energy'),
    },
  },
});
register('Tapu Koko ◇', {
  abilities: {
    'Dance of the Ancients': {
      steps: [
        chooseSpots('to', 'me', { title: 'Choose 2 Benched Pokémon', min: 2, max: 2, filter: (_c, t) => t.spot !== ACTIVE && t.spot !== _c.f.spot }),
        act((ctx) => {
          const p = me(ctx);
          const targets = picked(ctx, 'to').map((spot) => targetAt(ctx.s, ctx.f.player, spot)).filter((t) => !!t);
          for (const t of targets) {
            const e = p.discard.find((u) => card(ctx, u).category === 'Energy' && !!card(ctx, u).provides?.includes('Lightning'));
            if (e === undefined) break;
            p.discard.splice(p.discard.indexOf(e), 1);
            t!.slot.energy.push(e);
          }
          // then Tapu Koko goes to the Lost Zone, its cards to the discard pile
          const spot = ctx.f.spot;
          if (spot === undefined || spot === ACTIVE) return;
          const self = p.bench[spot];
          if (!self) return;
          p.bench.splice(spot, 1);
          p.lostZone.push(...self.stack);
          p.discard.push(...self.energy, ...(self.tool !== undefined ? [self.tool] : []));
        }),
      ],
      canUse: (s, _db, p, spot) => spot !== ACTIVE && s.players[p].bench.length >= 3,
    },
  },
});
register('Pidgeot V', {
  abilities: {
    'Vanishing Wings': {
      steps: [
        act((ctx) => {
          const spot = ctx.f.spot;
          const p = me(ctx);
          if (spot === undefined || spot === ACTIVE) return;
          const [slot] = p.bench.splice(spot, 1);
          p.deck.push(...slot.stack, ...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : []));
        }),
        shuffleDeck,
      ],
      canUse: (_s, _db, _p, spot) => spot !== ACTIVE,
    },
  },
});
register('Comfey', {
  abilities: {
    'Flower Selecting': {
      steps: [
        chooseCards('c', (ctx) => deckOf(ctx).slice(0, 2), { title: 'Put 1 into your hand (the other goes to the Lost Zone)', min: 1 }),
        moveCards('c', 'deck', 'hand'),
        act((ctx) => me(ctx).lostZone.push(...me(ctx).deck.splice(0, 1))),
      ],
      canUse: (s, _db, p, spot) => spot === ACTIVE && s.players[p].deck.length > 0,
    },
  },
});
register('Naganadel & Guzzlord GX', {
  abilities: {
    'Violent Appetite': {
      steps: [chooseCards('d', matching(handOf, pokemon), { title: 'Discard a Pokémon', min: 1 }), moveCards('d', 'hand', 'discard'), act((ctx) => heal(ctx, ctx.f.spot === undefined ? undefined : targetAt(ctx.s, ctx.f.player, ctx.f.spot), 60))],
      canUse: (s, db, p) => s.players[p].hand.some((u) => pokemon(cardOf(s, db, u))),
    },
  },
});
register('Frosmoth', {
  abilities: {
    'Ice Dance': {
      once: false,
      steps: [
        chooseCards('e', matching(handOf, (c) => c.category === 'Energy' && !!c.provides?.includes('Water')), { title: 'Attach a Water Energy', min: 1 }),
        chooseSpots('to', 'me', { title: 'To a Benched Water Pokémon', filter: (ctx, t) => t.spot !== ACTIVE && typed('Water')(pokemonOf(ctx.s, ctx.db, t.slot)) }),
        attachCards('e', 'hand', 'to'),
      ],
      canUse: (s, db, p) => s.players[p].hand.some((u) => cardOf(s, db, u).category === 'Energy' && !!cardOf(s, db, u).provides?.includes('Water')) && s.players[p].bench.some((b) => typed('Water')(pokemonOf(s, db, b))),
    },
  },
});
register('Brute Bonnet', {
  abilities: {
    'Toxic Powder': {
      steps: [
        act((ctx) => {
          for (const pl of [0, 1] as Player[]) {
            const a = ctx.s.players[pl].active;
            if (a && !a.conditions.includes('poisoned')) a.conditions.push('poisoned');
          }
        }),
      ],
      canUse: (s, db, p, spot) => {
        const t = targetAt(s, p, spot);
        return t?.slot.tool !== undefined && cardOf(s, db, t.slot.tool).name === 'Ancient Booster Energy Capsule';
      },
    },
  },
});
passive('Jirachi', {
  // only counters from the effects of attacks by the opponent's Basic Pokémon: checked against their Active
  noCounters: (q, t, by) => {
    if (t.owner !== q.src.owner || t.spot === ACTIVE || by === t.owner) return false;
    const a = q.s.players[by].active;
    return !!a && a.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, a));
  },
});
passive('Spiritomb', { noAbilities: (q, t) => t.slot.stack.length === 1 && isV(pokemonOf(q.s, q.db, t.slot)) && isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) });
passive('Alolan Muk', { noAbilities: (q, t) => t.slot.stack.length === 1 && isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) });
passive('Archaludon', { retreat: (q, t) => (t.owner === q.src.owner && t.slot.energy.some((u) => cardOf(q.s, q.db, u).provides?.includes('Metal')) ? -99 : 0) });
passive('Zapdos', {
  dealt: (q, a, d) => {
    const c = pokemonOf(q.s, q.db, a.slot);
    return a.owner === q.src.owner && d.spot === ACTIVE && c.name !== 'Zapdos' && isBasicPokemon(c) && typed('Lightning')(c) ? 10 : 0;
  },
});
passive('Cramorant', { cost: (q, t) => (onIt(q, t) && q.s.players[t.owner].lostZone.length >= 4 ? [] : undefined) });
passive('Jellicent ex', {
  blockTrainer: (q, player, uid) => q.src.spot === ACTIVE && player !== q.src.owner && ['Item', 'Tool'].includes(cardOf(q.s, q.db, uid).trainerType ?? ''),
});

// ---- Trainers -------------------------------------------------------------------------------------------------------

trainer('Rescue Carrier', [chooseCards('r', matching((ctx) => me(ctx).discard, (c) => pokemon(c) && (c.hp ?? 999) <= 90), { title: 'Choose up to 2 Pokémon with 90 HP or less', max: 2 }), moveCards('r', 'discard', 'hand')]);
trainer('Thorton', [
  chooseCards('new', matching((ctx) => me(ctx).discard, isBasicPokemon), { title: 'Choose a Basic Pokémon in your discard pile', min: 1 }),
  chooseSpots('old', 'me', { title: 'Switch it with which Basic Pokémon', filter: (ctx, t) => t.slot.stack.length === 1 && isBasicPokemon(pokemonOf(ctx.s, ctx.db, t.slot)) }),
  act((ctx) => {
    const [u] = picked(ctx, 'new');
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'old')[0] ?? -9);
    if (u === undefined || !t) return;
    const p = me(ctx);
    p.discard.splice(p.discard.indexOf(u), 1);
    p.discard.push(t.slot.stack[0]);
    t.slot.stack[0] = u;
  }),
]);
trainer('Town Map', [act((ctx) => (me(ctx).prizesUp = true))]);
trainer('Accompanying Flute', [
  chooseCards('b', (ctx) => opp(ctx).deck.slice(0, 5).filter((u) => isBasicPokemon(card(ctx, u))), { title: "Put any Basic Pokémon onto your opponent's Bench", max: 5, seen: (ctx) => opp(ctx).deck.slice(0, 5) }),
  act((ctx) => {
    const o = opp(ctx);
    for (const u of picked(ctx, 'b')) {
      if (o.bench.length >= 5) break;
      o.deck.splice(o.deck.indexOf(u), 1);
      o.bench.push({ stack: [u], energy: [], damage: 0, conditions: [], since: ctx.s.turn });
    }
  }),
]);
trainer('Canceling Cologne', [lasting('noAbilitiesActive', 'thisTurn', 'opponent')]);
for (const [name, type] of [['Great Haul Net', 'Water'], ['Ordinary Rod', '']] as const) {
  const k = type ? 3 : 2;
  const mon = (c: SimCard) => pokemon(c) && (!type || typed(type as EnergyType)(c));
  const en = (c: SimCard) => basicEnergy(type || undefined)(c);
  trainer(name, [
    chooseOption('mode', 'Choose 1 or both', [`Up to ${k} Pokémon`, `Up to ${k} basic Energy`, 'Both']),
    when((ctx) => picked(ctx, 'mode')[0] !== 1, chooseCards('a', matching((ctx) => me(ctx).discard, mon), { title: `Choose up to ${k} Pokémon`, max: k }), moveCards('a', 'discard', 'deck')),
    when((ctx) => picked(ctx, 'mode')[0] !== 0, chooseCards('b', matching((ctx) => me(ctx).discard, en), { title: `Choose up to ${k} basic Energy`, max: k }), moveCards('b', 'discard', 'deck')),
  ]);
}
trainer('Max Potion', [
  chooseSpots('t', 'me', { title: 'Heal all damage from', filter: (_c, t) => t.slot.damage > 0 }),
  act((ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 't')[0] ?? -9);
    if (!t) return;
    t.slot.damage = 0;
    me(ctx).discard.push(...t.slot.energy);
    t.slot.energy = [];
  }),
], (s, _db, p) => inPlay(s, p).some((x) => x.slot.damage > 0));
trainer('Scoop Up Cyclone', [chooseSpots('t', 'me', { title: 'Put a Pokémon and its cards into your hand' }), act((ctx) => scoop(ctx, picked(ctx, 't')[0]))]);
trainer('Acerola', [chooseSpots('t', 'me', { title: 'Put a damaged Pokémon and its cards into your hand', filter: (_c, t) => t.slot.damage > 0 }), act((ctx) => scoop(ctx, picked(ctx, 't')[0]))], (s, _db, p) =>
  inPlay(s, p).some((x) => x.slot.damage > 0),
);
trainer("Professor Sada's Vitality", [
  chooseSpots('to', 'me', { title: 'Choose up to 2 Ancient Pokémon', min: 0, max: 2, filter: (ctx, t) => isAncient(pokemonOf(ctx.s, ctx.db, t.slot)) }),
  act((ctx) => {
    const p = me(ctx);
    let n = 0;
    for (const spot of picked(ctx, 'to')) {
      const t = targetAt(ctx.s, ctx.f.player, spot);
      const e = p.discard.find((u) => basicEnergy()(card(ctx, u)));
      if (!t || e === undefined) continue;
      p.discard.splice(p.discard.indexOf(e), 1);
      t.slot.energy.push(e);
      n++;
    }
    ctx.f.vars.attached = n;
  }),
  when((ctx) => (ctx.f.vars.attached as number) > 0, drawCards(3)),
]);
trainer("Colress's Experiment", [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 5), { title: 'Put 3 into your hand (the rest go to the Lost Zone)', min: 3, max: 3 }),
  moveCards('c', 'deck', 'hand'),
  act((ctx) => me(ctx).lostZone.push(...me(ctx).deck.splice(0, Math.max(0, 5 - picked(ctx, 'c').length)))),
]);
trainer('Mirage Gate', [
  chooseCards('e1', matching(deckOf, basicEnergy()), { title: 'Choose a basic Energy', seen: deckOf }),
  chooseCards('e2', (ctx) => matching(deckOf, basicEnergy())(ctx).filter((u) => card(ctx, u).provides?.[0] !== picked(ctx, 'e1').map((x) => card(ctx, x).provides?.[0])[0]), { title: 'Choose a basic Energy of another type', seen: deckOf }),
  ...[1, 2].map((i) => when((ctx) => picked(ctx, `e${i}`).length > 0, chooseSpots(`to${i}`, 'me', { title: `Attach Energy ${i} to` }), attachCards(`e${i}`, 'deck', `to${i}`))),
  shuffleDeck,
], (s, _db, p) => s.players[p].lostZone.length >= 7);
trainer('Pokémon Communication', [
  chooseCards('give', matching(handOf, pokemon), { title: 'Put a Pokémon from your hand into your deck', min: 1 }),
  moveCards('give', 'hand', 'deck'),
  ...search('take', 'Choose a Pokémon', pokemon, 1, 'hand'),
], (s, db, p) => s.players[p].hand.some((u) => pokemon(cardOf(s, db, u))));
trainer('Cram-o-matic', [
  chooseCards('cost', matching(handOf, (c) => c.trainerType === 'Item'), { title: 'Discard an Item card', min: 1 }),
  moveCards('cost', 'hand', 'discard'),
  flipCoins('coin', 1),
  when((ctx) => heads(ctx, 'coin') > 0, ...search('s', 'Choose a card', () => true, 1, 'hand')),
], (s, db, p) => s.players[p].hand.filter((u) => cardOf(s, db, u).trainerType === 'Item').length >= 2);
trainer('Delinquent', [
  act(discardStadium),
  chooseCards('d', (ctx) => opp(ctx).hand, { title: 'Discard 3 cards', by: 'opp', min: (ctx) => Math.min(3, opp(ctx).hand.length), max: 3 }),
  act((ctx) => {
    for (const u of picked(ctx, 'd')) {
      opp(ctx).hand.splice(opp(ctx).hand.indexOf(u), 1);
      opp(ctx).discard.push(u);
    }
  }),
], (s) => !!s.stadium);
trainer('Cheryl', [
  act((ctx) => {
    for (const x of inPlay(ctx.s, ctx.f.player)) {
      if (x.slot.stack.length < 2 || !x.slot.damage) continue;
      x.slot.damage = 0;
      me(ctx).discard.push(...x.slot.energy);
      x.slot.energy = [];
    }
  }),
]);
trainer('Welder', [
  chooseCards('e', matching(handOf, (c) => c.category === 'Energy' && !!c.provides?.includes('Fire')), { title: 'Attach up to 2 Fire Energy', max: 2 }),
  when((ctx) => picked(ctx, 'e').length > 0, chooseSpots('to', 'me', { title: 'Attach them to' }), attachCards('e', 'hand', 'to'), drawCards(3)),
]);
trainer('Blacksmith', [
  chooseSpots('to', 'me', { title: 'Choose a Fire Pokémon', filter: (ctx, t) => typed('Fire')(pokemonOf(ctx.s, ctx.db, t.slot)) }),
  chooseCards('e', matching((ctx) => me(ctx).discard, (c) => c.category === 'Energy' && !!c.provides?.includes('Fire')), { title: 'Attach 2 Fire Energy', min: 1, max: 2 }),
  attachCards('e', 'discard', 'to'),
]);
trainer('Max Elixir', [
  chooseCards('e', (ctx) => deckOf(ctx).slice(0, 6).filter((u) => basicEnergy()(card(ctx, u))), { title: 'Attach a basic Energy', seen: (ctx) => deckOf(ctx).slice(0, 6) }),
  when((ctx) => picked(ctx, 'e').length > 0, chooseSpots('to', 'me', { title: 'To a Basic Pokémon on your Bench', filter: (ctx, t) => t.spot !== ACTIVE && t.slot.stack.length === 1 && isBasicPokemon(pokemonOf(ctx.s, ctx.db, t.slot)) }), attachCards('e', 'deck', 'to')),
  shuffleDeck,
]);
trainer('Evosoda', [
  chooseSpots('t', 'me', { title: 'Evolve which Pokémon', filter: (ctx, t) => t.slot.since < ctx.s.turn && me(ctx).deck.some((u) => card(ctx, u).evolvesFrom === pokemonOf(ctx.s, ctx.db, t.slot).name) }),
  chooseCards('e', (ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 't')[0] ?? -9);
    return t ? deckOf(ctx).filter((u) => card(ctx, u).evolvesFrom === pokemonOf(ctx.s, ctx.db, t.slot).name) : [];
  }, { title: 'Choose the Evolution', min: 1, seen: deckOf }),
  act((ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 't')[0] ?? -9);
    const [u] = picked(ctx, 'e');
    if (!t || u === undefined) return;
    me(ctx).deck.splice(me(ctx).deck.indexOf(u), 1);
    t.slot.stack.push(u);
    t.slot.conditions = [];
    t.slot.since = ctx.s.turn;
  }),
  shuffleDeck,
], (s) => s.turn > 2);
register('Magma Basin', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      chooseCards('e', matching((ctx) => me(ctx).discard, (c) => c.category === 'Energy' && !!c.provides?.includes('Fire')), { title: 'Attach a Fire Energy', min: 1 }),
      chooseSpots('to', 'me', { title: 'To a Benched Fire Pokémon', filter: (ctx, t) => t.spot !== ACTIVE && typed('Fire')(pokemonOf(ctx.s, ctx.db, t.slot)) }),
      attachCards('e', 'discard', 'to'),
      act((ctx) => {
        const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -9);
        if (t && picked(ctx, 'e').length) t.slot.damage += 20;
      }),
    ],
    canUse: (s, db, p) => s.players[p].discard.some((u) => cardOf(s, db, u).category === 'Energy' && !!cardOf(s, db, u).provides?.includes('Fire')) && s.players[p].bench.some((b) => typed('Fire')(pokemonOf(s, db, b))),
  },
});
register('Giant Hearth', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      chooseCards('d', handOf, { title: 'Discard a card', min: 1 }),
      moveCards('d', 'hand', 'discard'),
      ...search('f', 'Choose up to 2 Fire Energy', (c) => c.category === 'Energy' && !!c.provides?.includes('Fire'), 2, 'hand'),
    ],
    canUse: (s, _db, p) => s.players[p].hand.length > 0,
  },
});

// ---- Tools and Energy -----------------------------------------------------------------------------------------------

passive('Stealthy Hood', { noEffects: (q, t, by) => by === 'ability' && onIt(q, t) });
passive('Tool Jammer', { noTools: (q, t) => q.src.spot === ACTIVE && t.owner !== q.src.owner && t.spot === ACTIVE });
passive('Escape Board', { retreat: (q, t) => (onIt(q, t) ? -1 : 0) });
passive('Big Parasol', { noEffects: (q, t, by) => by === 'attack' && q.src.spot === ACTIVE && t.owner === q.src.owner });
passive('Ancient Booster Energy Capsule', {
  hp: (q, t) => (onIt(q, t) && isAncient(pokemonOf(q.s, q.db, t.slot)) ? 60 : 0),
  noConditions: (q, t) => onIt(q, t) && isAncient(pokemonOf(q.s, q.db, t.slot)),
});
passive('Future Booster Energy Capsule', {
  retreat: (q, t) => (onIt(q, t) && isFuture(pokemonOf(q.s, q.db, t.slot)) ? -99 : 0),
  dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && isFuture(pokemonOf(q.s, q.db, a.slot)) ? 20 : 0),
});
passive('Gift Energy', {
  ko: (q, t, byAttack) => {
    if (!byAttack || !onIt(q, t)) return;
    const p = q.s.players[t.owner];
    const need = Math.max(0, 7 - p.hand.length);
    p.hand.push(...p.deck.splice(0, need));
  },
});
passive('Splash Energy', {
  provides: (q, t, e) => (e === q.src.uid ? (typed('Water')(pokemonOf(q.s, q.db, t.slot)) ? ['Water'] : []) : undefined),
  ko: (q, t, byAttack) => {
    if (!byAttack || !onIt(q, t) || !typed('Water')(pokemonOf(q.s, q.db, t.slot))) return;
    // the Pokémon goes to the hand, everything attached to the discard pile
    const p = q.s.players[t.owner];
    p.hand.push(...t.slot.stack);
    p.discard.push(...t.slot.energy, ...(t.slot.tool !== undefined ? [t.slot.tool] : []));
    t.slot.stack = [];
    t.slot.energy = [];
    t.slot.tool = undefined;
  },
});
passive('Double Dragon Energy', { provides: (q, t, e) => (e === q.src.uid ? (typed('Dragon')(pokemonOf(q.s, q.db, t.slot)) ? ['Any', 'Any'] : []) : undefined) });
passive('Magnetic Metal Energy', { retreat: (q, t) => (onIt(q, t) && typed('Metal')(pokemonOf(q.s, q.db, t.slot)) ? -99 : 0) });
passive('Unit Energy FightingDarknessFairy', { provides: (q, _t, e) => (e === q.src.uid ? (['Fighting|Darkness|Fairy'] as never) : undefined) });
register('Medical Energy', { attach: [act((ctx) => heal(ctx, ctx.f.spot === undefined ? undefined : targetAt(ctx.s, ctx.f.player, ctx.f.spot), 30))] });

