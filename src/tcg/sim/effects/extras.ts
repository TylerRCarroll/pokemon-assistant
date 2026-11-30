// More hand-written cards: ones that needed the Weakness, cost, Stadium-use, hand-Ability and "when damaged" hooks
import { cardOf, isBasicPokemon, pokemonOf } from '../cards';
import { benchRoom, targetAt } from '../mods';
import { draw, inPlay, log } from '../zones';
import { ACTIVE } from '../types';
import type { EnergyType } from '../../types';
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
  discardEnergy,
  endsTurn,
  foe,
  handOf,
  matching,
  me,
  moveCards,
  opp,
  picked,
  search,
  selfEnergy,
  shuffleDeck,
  when,
} from './ops';
import { register } from './registry';

// ---- Pokémon ----------------------------------------------------------------------------------------------------

register("Lillie's Clefairy ex", {
  passive: {
    weakness: (q, t) => (t.owner !== q.src.owner && pokemonOf(q.s, q.db, t.slot).types?.includes('Dragon') ? [{ type: 'Psychic', value: '×2' }] : undefined),
  },
});
register('Bloodmoon Ursaluna ex', {
  passive: {
    cost: (q, t, attack, printed) => {
      if (t.slot !== q.src.slot || attack !== 'Blood Moon') return undefined;
      const taken = 6 - q.s.players[t.owner === 0 ? 1 : 0].prizes.length;
      const out = [...printed];
      for (let i = 0; i < taken; i++) {
        const c = out.lastIndexOf('Colorless');
        if (c >= 0) out.splice(c, 1);
      }
      return out;
    },
  },
});
register('Talonflame ex', {
  abilities: {
    'Excited Dive': {
      oncePerName: true,
      steps: [
        act((ctx) => {
          const p = me(ctx);
          const i = p.hand.indexOf(ctx.f.source);
          if (i < 0 || benchRoom(ctx.s, ctx.db, ctx.f.player) <= 0) return;
          p.hand.splice(i, 1);
          p.bench.push({ stack: [ctx.f.source], energy: [], damage: 0, conditions: [], since: ctx.s.turn });
        }),
      ],
      fromHand: (s, db, p) =>
        benchRoom(s, db, p) > 0 && inPlay(s, p).some((x) => { const c = pokemonOf(s, db, x.slot); return c.name.startsWith('Mega ') && c.name.endsWith(' ex') && !!c.types?.includes('Colorless'); }),
    },
  },
});
register('Psyduck', { passive: { noAbilities: (_q, _t, ability) => ability === 'Cursed Blast' } });
register('Tatsugiri', {
  abilities: {
    'Attract Customers': {
      steps: [
        chooseCards('c', (ctx) => deckOf(ctx).slice(0, 6).filter((u) => card(ctx, u).trainerType === 'Supporter'), { title: 'You may take a Supporter', seen: (ctx) => deckOf(ctx).slice(0, 6) }),
        moveCards('c', 'deck', 'hand'),
        shuffleDeck,
      ],
      canUse: (s, _db, p, spot) => spot === ACTIVE && s.players[p].deck.length > 0,
    },
  },
});
register('Fan Rotom', {
  abilities: {
    'Fan Call': {
      oncePerName: true,
      steps: search('s', 'Choose up to 3 Colorless Pokémon with 100 HP or less', (c) => c.category === 'Pokemon' && !!c.types?.includes('Colorless') && (c.hp ?? 0) <= 100, 3, 'hand'),
      // "your first turn": turn 1 going first, turn 2 going second
      canUse: (s, _db, p) => s.turn === (s.first === p ? 1 : 2),
    },
  },
  attacks: { 'Assault Landing': [when((ctx) => !!ctx.s.stadium, damage(70))] },
});
register('Genesect ex', {
  abilities: {
    'Metallic Signal': { steps: search('s', 'Choose up to 2 Evolution Metal Pokémon', (c) => c.category === 'Pokemon' && c.stage !== 'Basic' && !!c.types?.includes('Metal'), 2, 'hand') },
  },
});
register('Genesect', {
  attacks: {
    "Bug's Cannon": [
      chooseSpots('t', 'opp', { title: 'Choose a Pokémon' }),
      act((ctx) => {
        const [spot] = picked(ctx, 't');
        if (spot !== undefined) damageTo(ctx, foe(ctx), spot, 20 * selfEnergy(ctx, basicEnergy('Grass')).length);
      }),
    ],
  },
});
register('Hydrapple ex', {
  abilities: {
    'Ripening Charge': {
      steps: [
        chooseCards('e', matching(handOf, basicEnergy('Grass')), { title: 'Choose a Basic Grass Energy', min: 1 }),
        chooseSpots('to', 'me', { title: 'Attach it to' }),
        attachCards('e', 'hand', 'to'),
        act((ctx) => {
          const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -2);
          if (t && picked(ctx, 'e').length) t.slot.damage = Math.max(0, t.slot.damage - 30);
        }),
      ],
      canUse: (s, db, p) => s.players[p].hand.some((u) => basicEnergy('Grass')(cardOf(s, db, u))),
    },
  },
  attacks: {
    'Syrup Storm': [damage((ctx) => 30 + 30 * inPlay(ctx.s, ctx.f.player).flatMap((x) => x.slot.energy).filter((u) => card(ctx, u).provides?.includes('Grass')).length)],
  },
});
register('Kyurem', {
  passive: {
    cost: (q, t, attack) =>
      t.slot === q.src.slot && attack === 'Trifrost' && q.s.players[t.owner === 0 ? 1 : 0].discard.some((u) => cardOf(q.s, q.db, u).name.includes('Colress')) ? (['Colorless'] as EnergyType[]) : undefined,
  },
  attacks: {
    Trifrost: [
      act((ctx) => (ctx.f.vars.all = selfEnergy(ctx))),
      discardEnergy('all'),
      chooseSpots('t', 'opp', { title: 'Do 110 damage to 3 Pokémon', min: 3, max: 3 }),
      act((ctx) => picked(ctx, 't').forEach((spot) => damageTo(ctx, foe(ctx), spot, 110))),
    ],
  },
});
register('Koraidon ex', {
  attacks: { 'Orichalcum Fang': [damage((ctx) => 50 + (me(ctx).lastKo === ctx.s.turn - 1 ? 120 : 0))] },
});
register('Celebi', {
  attacks: {
    'Traverse Time': search('s', 'Choose up to 3 Grass Pokémon or Stadiums', (c) => (c.category === 'Pokemon' && !!c.types?.includes('Grass')) || c.trainerType === 'Stadium', 3, 'hand'),
  },
});
register('Mega Lucario ex', {
  attacks: {
    'Aura Jab': [
      damage(130),
      chooseCards('e', matching((ctx) => me(ctx).discard, basicEnergy('Fighting')), { title: 'Attach up to 3 Basic Fighting Energy', max: 3 }),
      // "in any way you like": each one to a Benched Pokémon
      ...[0, 1, 2].flatMap((i) => [
        when(
          (ctx) => picked(ctx, 'e').length > i && me(ctx).bench.length > 0,
          chooseSpots(`to${i}`, 'me', { title: `Attach Energy ${i + 1} to`, filter: (_c, t) => t.spot !== ACTIVE }),
          act((ctx) => (ctx.f.vars[`e${i}`] = [picked(ctx, 'e')[i]])),
          attachCards(`e${i}`, 'discard', `to${i}`),
        ),
      ]),
    ],
  },
});
register('Mega Excadrill ex', {
  attacks: { 'Maximum Drilling': [damage((ctx) => 200 + (selfEnergy(ctx).length >= 5 ? 130 : 0))] },
});

// ---- Trainers ---------------------------------------------------------------------------------------------------

register('Prism Tower', {
  trainer: { steps: [] },
  stadium: {
    steps: [chooseCards('d', handOf, { title: 'Discard 2 cards', min: 2, max: 2 }), moveCards('d', 'hand', 'discard'), act((ctx) => draw(ctx.s, ctx.f.player, 1))],
    canUse: (s, _db, p) => s.players[p].hand.length >= 2,
  },
});
register('Academy at Night', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      chooseCards('c', handOf, { title: 'Put a card on top of your deck', min: 1 }),
      act((ctx) => {
        const [u] = picked(ctx, 'c');
        const p = me(ctx);
        if (u === undefined) return;
        p.hand.splice(p.hand.indexOf(u), 1);
        p.deck.unshift(u);
      }),
    ],
    canUse: (s, _db, p) => s.players[p].hand.length > 0,
  },
});
register('Lumiose City', {
  trainer: { steps: [] },
  stadium: { steps: [...search('s', 'Choose a Basic Pokémon for your Bench', isBasicPokemon, 1, 'bench'), endsTurn], canUse: (s, db, p) => benchRoom(s, db, p) > 0 },
});
register('Festival Grounds', {
  trainer: { steps: [] },
  passive: { noConditions: (_q, t) => t.slot.energy.length > 0 },
});
register("Colress's Tenacity", {
  trainer: {
    steps: [
      ...search('st', 'Choose a Stadium', (c) => c.trainerType === 'Stadium', 1, 'hand'),
      ...search('e', 'Choose an Energy card', (c) => c.category === 'Energy', 1, 'hand'),
    ],
  },
});
register('Tool Scrapper', {
  trainer: {
    steps: [
      chooseSpots('a', 'opp', { title: "Discard a Tool from your opponent's Pokémon", min: 0, filter: (_c, t) => t.slot.tool !== undefined }),
      act((ctx) => {
        const t = targetAt(ctx.s, foe(ctx), picked(ctx, 'a')[0] ?? -2);
        if (t?.slot.tool === undefined) return;
        opp(ctx).discard.push(t.slot.tool);
        log(ctx.s, `Discarded ${card(ctx, t.slot.tool).name}.`, ctx.f.player);
        t.slot.tool = undefined;
      }),
    ],
    canPlay: (s, _db, p) => inPlay(s, p === 0 ? 1 : 0).some((x) => x.slot.tool !== undefined),
  },
});
register('Lucky Helmet', {
  passive: {
    damaged: (q, d) => {
      if (q.src.slot === d.slot && d.spot === ACTIVE) draw(q.s, d.owner, 2);
    },
  },
});
register("Lillie's Pearl", {
  passive: { prizes: (q, ko) => (q.src.slot === ko.slot && pokemonOf(q.s, q.db, ko.slot).name.startsWith("Lillie's") ? -1 : 0) },
});
register('Spiky Energy', {
  passive: {
    damaged: (q, d, a) => {
      if (q.src.slot === d.slot && d.spot === ACTIVE) a.slot.damage += 20;
    },
  },
});
