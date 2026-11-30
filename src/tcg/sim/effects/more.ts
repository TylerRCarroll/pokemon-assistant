// The next most-played cards, toward 95% of Standard play. Card text for the newest set (Delta Reign) isn't in
// TCGdex yet; those were written from Limitless's card pages.
import { cardOf, isBasicPokemon, pokemonOf, top } from '../cards';
import { baseDamage } from '../damage';
import { abilityOff, targetAt } from '../mods';
import { flip } from '../rng';
import { draw, inPlay, log, switchActive } from '../zones';
import { ACTIVE } from '../types';
import type { Db, GameState, Player, SimCard, Spot } from '../types';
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
  damageTo,
  deckOf,
  discardEnergy,
  discardOf,
  drawCards,
  foe,
  gust,
  handIntoDeck,
  handOf,
  heal,
  isEx,
  lasting,
  matching,
  may,
  me,
  moveCards,
  opp,
  picked,
  putCounters,
  search,
  selfEnergy,
  selfSlot,
  shuffleDeck,
  when,
  yes,
} from './ops';
import { programName, register, type Ctx, type Q, type Step, type Target } from './registry';
import { enqueue } from '../triggers';

const trainer = (name: string, steps: Step[], canPlay?: (s: GameState, db: Db, p: Player) => boolean) => register(name, { trainer: { steps, canPlay } });
const pokemon = (c: SimCard) => c.category === 'Pokemon';
const named = (prefix: string) => (c: SimCard) => c.name.startsWith(prefix);
const rocket = named("Team Rocket's ");
const onIt = (q: Q, t: Target) => q.src.slot === t.slot;
const oppOf = (p: Player): Player => (p === 0 ? 1 : 0);
const hasAbility = (s: GameState, db: Db, t: Target) => (pokemonOf(s, db, t.slot).abilities ?? []).some((a) => !abilityOff(s, db, t, a.name));
const teraInPlay = (s: GameState, db: Db, p: Player) => inPlay(s, p).some((x) => pokemonOf(s, db, x.slot).tera);
const hideNSneakInDiscard = (ctx: Ctx) => me(ctx).discard.filter((u) => card(ctx, u).abilities?.some((a) => a.name === "Hide 'n' Sneak")).length;
/** Use an attack of another card (by uid) as this one */
export const callAttack = (source: (ctx: Ctx) => number | undefined, attack: (ctx: Ctx) => string | undefined): Step => (ctx) => {
  const uid = source(ctx);
  const name = attack(ctx);
  if (uid === undefined || !name) return 'next';
  ctx.f.vars.call = `${uid}#${name}`;
  return 'call';
};
/** Attacks that use another attack: copying one of these could go round forever, so they can't be copied */
const COPIES = new Set(['Night Joker', 'Seek Inspiration', 'Gemstone Mimicry']);
/** Pick one attack of a card in play or in a zone: options are its attacks, the answer goes in vars[name] */
export const pickAttackOf = (name: string, uid: (ctx: Ctx) => number | undefined) =>
  chooseOption(name, 'Choose the attack', (ctx) => {
    const u = uid(ctx);
    return u === undefined ? [] : (card(ctx, u).attacks?.map((a) => a.name) ?? []);
  }, (ctx, i) => {
    const u = uid(ctx);
    const atk = u === undefined ? undefined : card(ctx, u).attacks?.[i];
    return !!atk && !COPIES.has(atk.name);
  });
export const attackName = (ctx: Ctx, uid: number | undefined, var_: string) => {
  const [i] = picked(ctx, var_);
  const atk = uid === undefined || i === undefined ? undefined : card(ctx, uid).attacks?.[i];
  return atk && !COPIES.has(atk.name) ? atk.name : undefined;
};

// ---- Stadiums ---------------------------------------------------------------------------------------------------

register('Legendary Pyroduct', { trainer: { steps: [] }, passive: { noAbilities: (q, t) => pokemonOf(q.s, q.db, t.slot).stage !== 'Basic' } });
register('Forest of Vitality', {
  trainer: { steps: [] },
  passive: {
    evolveNow: (q, t, into) => !!pokemonOf(q.s, q.db, t.slot).types?.includes('Grass') && !!cardOf(q.s, q.db, into).types?.includes('Grass'),
  },
});
register('Area Zero Underdepths', { trainer: { steps: [] }, passive: {} });
register("Team Rocket's Factory", {
  trainer: { steps: [] },
  stadium: { steps: [drawCards(2)], canUse: (s) => !!s.flags.supporters?.some((n) => n.includes('Team Rocket')) },
});
register('Grand Tree', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      chooseSpots('b', 'me', { title: 'Choose a Basic Pokémon to evolve', filter: (ctx, t) => t.slot.stack.length === 1 && t.slot.since < ctx.s.turn && isBasicPokemon(pokemonOf(ctx.s, ctx.db, t.slot)) }),
      chooseCards('s1', (ctx) => {
        const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'b')[0] ?? -9);
        return t ? deckOf(ctx).filter((u) => card(ctx, u).stage === 'Stage1' && card(ctx, u).evolvesFrom === pokemonOf(ctx.s, ctx.db, t.slot).name) : [];
      }, { title: 'Choose a Stage 1 to evolve into', seen: deckOf }),
      act((ctx) => evolveFromDeck(ctx, picked(ctx, 'b')[0], picked(ctx, 's1')[0])),
      chooseCards('s2', (ctx) => {
        const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'b')[0] ?? -9);
        if (!t || !picked(ctx, 's1').length) return [];
        return deckOf(ctx).filter((u) => card(ctx, u).stage === 'Stage2' && card(ctx, u).evolvesFrom === pokemonOf(ctx.s, ctx.db, t.slot).name);
      }, { title: 'Choose a Stage 2 to evolve into', seen: deckOf }),
      act((ctx) => evolveFromDeck(ctx, picked(ctx, 'b')[0], picked(ctx, 's2')[0])),
      shuffleDeck,
    ],
    canUse: (s) => s.turn > 2,
  },
});
register('Surfing Beach', {
  trainer: { steps: [] },
  stadium: {
    steps: [
      chooseSpots('w', 'me', { title: 'Switch in a Benched Water Pokémon', filter: (ctx, t) => t.spot !== ACTIVE && !!pokemonOf(ctx.s, ctx.db, t.slot).types?.includes('Water') }),
      act((ctx) => {
        const [spot] = picked(ctx, 'w');
        if (spot !== undefined) switchActive(ctx.s, ctx.f.player, spot);
      }),
    ],
    canUse: (s, db, p) =>
      !!s.players[p].active && !!pokemonOf(s, db, s.players[p].active!).types?.includes('Water') && s.players[p].bench.some((b) => pokemonOf(s, db, b).types?.includes('Water')),
  },
});

/** Put a card from the deck onto a Pokémon to evolve it */
function evolveFromDeck(ctx: Ctx, spot: Spot | undefined, uid: number | undefined): void {
  const t = spot === undefined ? undefined : targetAt(ctx.s, ctx.f.player, spot);
  if (!t || uid === undefined) return;
  const p = me(ctx);
  p.deck.splice(p.deck.indexOf(uid), 1);
  const from = pokemonOf(ctx.s, ctx.db, t.slot).name;
  t.slot.stack.push(uid);
  t.slot.conditions = [];
  t.slot.since = ctx.s.turn;
  log(ctx.s, `Evolved ${from} into ${card(ctx, uid).name}.`, ctx.f.player);
}

// ---- Items ------------------------------------------------------------------------------------------------------

trainer('Adventure Lantern', [
  ...search('f', 'Choose a Basic Fire Energy', basicEnergy('Fire'), 1, 'hand'),
  ...search('l', 'Choose a Basic Lightning Energy', basicEnergy('Lightning'), 1, 'hand'),
]);
trainer('Glass Trumpet', [
  chooseSpots('to', 'me', { title: 'Choose up to 2 Benched Colorless Pokémon', min: 0, max: 2, filter: (ctx, t) => t.spot !== ACTIVE && !!pokemonOf(ctx.s, ctx.db, t.slot).types?.includes('Colorless') }),
  ...[0, 1].map((i) =>
    when(
      (ctx) => picked(ctx, 'to').length > i,
      chooseCards(`e${i}`, matching(discardOf, basicEnergy()), { title: 'Choose a Basic Energy to attach', min: 1 }),
      act((ctx) => (ctx.f.vars[`t${i}`] = [picked(ctx, 'to')[i]])),
      attachCards(`e${i}`, 'discard', `t${i}`),
    ),
  ),
], teraInPlay);
trainer('Tasty Rice Ball', [
  act((ctx) => heal(ctx, targetAt(ctx.s, ctx.f.player, ACTIVE), 30 + 30 * me(ctx).discard.filter((u) => card(ctx, u).name === 'Tasty Rice Ball' && u !== ctx.f.source).length)),
]);
trainer('Blowtorch', [
  chooseCards('cost', matching(handOf, basicEnergy('Fire')), { title: 'Discard a Basic Fire Energy', min: 1 }),
  moveCards('cost', 'hand', 'discard'),
  chooseOption('what', 'Discard', ["A Pokémon Tool or Special Energy from your opponent's Pokémon", 'The Stadium in play'], (ctx, i) =>
    i === 1 ? !!ctx.s.stadium : inPlay(ctx.s, foe(ctx)).some((x) => x.slot.tool !== undefined || x.slot.energy.some((u) => !card(ctx, u).basicEnergy)),
  ),
  when(
    (ctx) => picked(ctx, 'what')[0] === 0,
    chooseCards('c', (ctx) => inPlay(ctx.s, foe(ctx)).flatMap((x) => [...(x.slot.tool !== undefined ? [x.slot.tool] : []), ...x.slot.energy.filter((u) => !card(ctx, u).basicEnergy)]), { title: 'Choose the card', min: 1 }),
    act((ctx) => {
      const [u] = picked(ctx, 'c');
      for (const x of inPlay(ctx.s, foe(ctx))) {
        if (x.slot.tool === u) x.slot.tool = undefined;
        else if (x.slot.energy.includes(u)) x.slot.energy.splice(x.slot.energy.indexOf(u), 1);
        else continue;
        opp(ctx).discard.push(u);
      }
    }),
  ),
  when((ctx) => picked(ctx, 'what')[0] === 1, act(discardStadium)),
], (s, db, p) => s.players[p].hand.some((u) => basicEnergy('Fire')(cardOf(s, db, u))));
trainer('Enhanced Hammer', [
  chooseCards('c', (ctx) => inPlay(ctx.s, foe(ctx)).flatMap((x) => x.slot.energy.filter((u) => !card(ctx, u).basicEnergy)), { title: 'Discard a Special Energy', min: 1 }),
  discardEnergy('c'),
], (s, db, p) => inPlay(s, oppOf(p)).some((x) => x.slot.energy.some((u) => !cardOf(s, db, u).basicEnergy)));
trainer('Miracle Headset', [chooseCards('c', matching(discardOf, (c) => c.trainerType === 'Supporter'), { title: 'Choose up to 2 Supporters', max: 2 }), moveCards('c', 'discard', 'hand')], (s, db, p) =>
  s.players[p].discard.some((u) => cardOf(s, db, u).trainerType === 'Supporter'),
);
trainer('Roto-Stick', [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 4).filter((u) => card(ctx, u).trainerType === 'Supporter'), { title: 'Take any Supporters', max: 4, seen: (ctx) => deckOf(ctx).slice(0, 4) }),
  moveCards('c', 'deck', 'hand'),
  shuffleDeck,
]);
trainer('Mega Signal', search('s', 'Choose a Mega Evolution Pokémon ex', (c) => pokemon(c) && c.name.startsWith('Mega ') && isEx(c), 1, 'hand'));

export function discardStadium(ctx: Ctx): void {
  const st = ctx.s.stadium;
  if (!st) return;
  ctx.s.players[st.owner].discard.push(st.uid);
  ctx.s.stadium = undefined;
}

// ---- Supporters -------------------------------------------------------------------------------------------------

register('Briar', {
  trainer: { steps: [lasting('extraPrize', 'thisTurn', 'player', 1)], canPlay: (s, _db, p) => s.players[oppOf(p)].prizes.length === 2 },
});
trainer("Janine's Secret Art", [
  chooseSpots('to', 'me', { title: 'Choose up to 2 Darkness Pokémon', min: 0, max: 2, filter: (ctx, t) => !!pokemonOf(ctx.s, ctx.db, t.slot).types?.includes('Darkness') }),
  act((ctx) => {
    const p = me(ctx);
    for (const spot of picked(ctx, 'to')) {
      const t = targetAt(ctx.s, ctx.f.player, spot);
      const e = p.deck.find((u) => basicEnergy('Darkness')(card(ctx, u)));
      if (!t || e === undefined) continue;
      p.deck.splice(p.deck.indexOf(e), 1);
      t.slot.energy.push(e);
      if (spot === ACTIVE && !t.slot.conditions.includes('poisoned')) t.slot.conditions.push('poisoned');
    }
  }),
  shuffleDeck,
]);
trainer("Team Rocket's Giovanni", [
  chooseSpots('mine', 'me', { title: "Switch in a Benched Team Rocket's Pokémon", filter: (ctx, t) => t.spot !== ACTIVE && rocket(pokemonOf(ctx.s, ctx.db, t.slot)) }),
  when((ctx) => picked(ctx, 'mine').length > 0, act((ctx) => switchActive(ctx.s, ctx.f.player, picked(ctx, 'mine')[0]))),
  when((ctx) => picked(ctx, 'mine').length > 0, chooseSpots('target', 'opp', { title: 'Switch in', filter: (_c, t) => t.spot !== ACTIVE }), gust('target')),
], (s, db, p) => !!s.players[p].active && rocket(pokemonOf(s, db, s.players[p].active!)) && s.players[p].bench.some((b) => rocket(pokemonOf(s, db, b))));
register("Team Rocket's Proton", {
  trainer: { steps: search('s', "Choose up to 3 Basic Team Rocket's Pokémon", (c) => isBasicPokemon(c) && rocket(c), 3, 'hand'), firstTurn: true },
});
trainer("Team Rocket's Archer", [
  act((ctx) => {
    handIntoDeck(ctx, 0);
    handIntoDeck(ctx, 1);
    draw(ctx.s, foe(ctx), 3);
  }),
  drawCards(5),
], (s, _db, p) => s.players[p].lastKo === s.turn - 1);
trainer('Aarune', search('s', 'Choose up to 3 Supporter and Stadium cards', (c) => c.trainerType === 'Supporter' || c.trainerType === 'Stadium', 3, 'hand'));
trainer("Explorer's Guidance", [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 6), { title: 'Put 2 into your hand (the rest are discarded)', min: 2, max: 2 }),
  moveCards('c', 'deck', 'hand'),
  act((ctx) => me(ctx).discard.push(...me(ctx).deck.splice(0, 4))),
]);
trainer("Ethan's Adventure", search('s', "Choose up to 3 Ethan's Pokémon or Basic Fire Energy", (c) => (pokemon(c) && c.name.startsWith("Ethan's")) || basicEnergy('Fire')(c), 3, 'hand'));
trainer("Acerola's Mischief", [
  chooseSpots('t', 'me', { title: 'Choose a Pokémon to protect from Pokémon ex' }),
  act((ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 't')[0] ?? -9);
    if (t) ctx.s.lasting.push({ kind: 'protectFromEx', player: ctx.f.player, target: t.slot.stack[0], until: ctx.s.turn + 1 });
  }),
], (s, _db, p) => s.players[oppOf(p)].prizes.length <= 2);
trainer('Hassel', [
  chooseCards('c', (ctx) => deckOf(ctx).slice(0, 8), { title: 'Put up to 3 into your hand', max: 3 }),
  moveCards('c', 'deck', 'hand'),
  shuffleDeck,
], (s, _db, p) => s.players[p].lastKo === s.turn - 1);

// ---- Tools and Energy -------------------------------------------------------------------------------------------

register("Cynthia's Power Weight", { passive: { hp: (q, t) => (onIt(q, t) && pokemonOf(q.s, q.db, t.slot).name.startsWith("Cynthia's") ? 70 : 0) } });
register('Handheld Fan', {
  passive: {
    damaged: (q, d, a) => {
      if (!onIt(q, d) || d.spot !== ACTIVE || !a.slot.energy.length || !q.s.players[a.owner].bench.length) return;
      enqueue(q.s, { program: programName('trigger', 'Handheld Fan', 'move'), pc: 0, player: d.owner, source: q.src.uid, vars: {} });
    },
  },
  triggers: {
    // the Attacking Pokémon is the opponent's Active Pokémon
    move: [
      chooseCards('e', (ctx) => opp(ctx).active?.energy ?? [], { title: 'Handheld Fan: move an Energy from the Attacking Pokémon', min: 1 }),
      chooseSpots('to', 'opp', { title: 'to which of their Benched Pokémon', filter: (_c, t) => t.spot !== ACTIVE }),
      act((ctx) => {
        const [e] = picked(ctx, 'e');
        const to = targetAt(ctx.s, foe(ctx), picked(ctx, 'to')[0] ?? -9);
        const from = opp(ctx).active;
        if (e === undefined || !to || !from || !from.energy.includes(e)) return;
        from.energy.splice(from.energy.indexOf(e), 1);
        to.slot.energy.push(e);
        log(ctx.s, `Handheld Fan moved ${card(ctx, e).name} to ${pokemonOf(ctx.s, ctx.db, to.slot).name}.`, ctx.f.player);
      }),
    ],
  },
});
register('Voltaic Lightning Energy', {
  passive: { dealt: (q, a, d) => (onIt(q, a) && d.spot === ACTIVE && pokemonOf(q.s, q.db, a.slot).types?.includes('Lightning') ? 20 : 0) },
});
register('Bubbly Water Energy', { passive: { noConditions: (q, t) => onIt(q, t) && !!pokemonOf(q.s, q.db, t.slot).types?.includes('Water') } });
register("Team Rocket's Energy", {
  // only a Team Rocket's Pokémon can use it (attaching it elsewhere is allowed here, but it provides nothing)
  passive: { provides: (q, t, e) => (e === q.src.uid && !rocket(pokemonOf(q.s, q.db, t.slot)) ? [] : undefined) },
});

// ---- Pokémon: Abilities -----------------------------------------------------------------------------------------

register('Mew ex', { abilities: { 'Memory Helix': { steps: [], canUse: () => false } } });
const festivalLead = { steps: [], canUse: () => false };
for (const p of ['Dipplin', 'Goldeen', 'Seaking', 'Applin']) register(p, { abilities: { 'Festival Lead': festivalLead } });
register('Genesect', {
  passive: {
    blockTrainer: (q, player, uid) => player !== q.src.owner && q.src.slot?.tool !== undefined && !!cardOf(q.s, q.db, uid).aceSpec,
  },
});
register('Metang', {
  abilities: {
    'Metal Maker': {
      steps: [
        chooseCards('e', (ctx) => deckOf(ctx).slice(0, 4).filter((u) => basicEnergy('Metal')(card(ctx, u))), { title: 'Choose the Basic Metal Energy to attach', max: 4, seen: (ctx) => deckOf(ctx).slice(0, 4) }),
        ...[0, 1, 2, 3].map((i) =>
          when(
            (ctx) => picked(ctx, 'e').length > i,
            chooseSpots(`to${i}`, 'me', { title: `Attach Energy ${i + 1} to` }),
            act((ctx) => (ctx.f.vars[`e${i}`] = [picked(ctx, 'e')[i]])),
            attachCards(`e${i}`, 'deck', `to${i}`),
          ),
        ),
        act((ctx) => {
          const p = me(ctx);
          const rest = p.deck.splice(0, 4 - picked(ctx, 'e').length);
          p.deck.push(...rest);
        }),
      ],
      canUse: (s, _db, p) => s.players[p].deck.length > 0,
    },
  },
});
register('Toxtricity', {
  abilities: {
    'Sinister Surge': {
      steps: [
        chooseSpots('to', 'me', { title: 'Choose a Benched Darkness Pokémon', filter: (ctx, t) => t.spot !== ACTIVE && !!pokemonOf(ctx.s, ctx.db, t.slot).types?.includes('Darkness') }),
        chooseCards('e', matching(deckOf, basicEnergy('Darkness')), { title: 'Choose a Basic Darkness Energy', min: 1, seen: deckOf }),
        attachCards('e', 'deck', 'to'),
        act((ctx) => {
          const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'to')[0] ?? -9);
          if (t && picked(ctx, 'e').length) t.slot.damage += 20;
        }),
        shuffleDeck,
      ],
      canUse: (s, db, p) => s.players[p].bench.some((b) => pokemonOf(s, db, b).types?.includes('Darkness')),
    },
  },
});
register('Thwackey', {
  abilities: {
    'Boom Boom Groove': {
      steps: search('s', 'Choose a card', () => true, 1, 'hand'),
      canUse: (s, db, p) => !!s.players[p].active && !!pokemonOf(s, db, s.players[p].active!).abilities?.some((a) => a.name === 'Festival Lead'),
    },
  },
});
// Hide 'n' Sneak: no effects of the opponent's attacks or Abilities
for (const p of ['Poltchageist', 'Banette', 'Shuppet', 'Sinistcha', 'Dhelmise']) register(p, { passive: { noEffects: (q, t) => onIt(q, t) } });
register("Team Rocket's Articuno", {
  passive: { noEffects: (q, t, by) => by === 'attack' && t.owner === q.src.owner && t.slot.stack.length === 1 && rocket(pokemonOf(q.s, q.db, t.slot)) },
  attacks: { 'Dark Frost': [damage((ctx) => 60 + (selfEnergy(ctx).some((u) => card(ctx, u).name === "Team Rocket's Energy") ? 60 : 0))] },
});
register('Rabsca', {
  passive: {
    prevent: (q, d, a) => d.owner === q.src.owner && a.owner !== d.owner && d.spot !== ACTIVE,
    noEffects: (q, t, by) => by === 'attack' && t.owner === q.src.owner && t.spot !== ACTIVE,
  },
});
register('Annihilape', { passive: { survive: (q, t) => onIt(q, t) && flip(q.s) } });
register('Crustle', { passive: { prevent: (q, d, a) => onIt(q, d) && isEx(pokemonOf(q.s, q.db, a.slot)) } });
register('Cornerstone Mask Ogerpon ex', { passive: { prevent: (q, d, a) => onIt(q, d) && hasAbility(q.s, q.db, a) } });
register('Iron Crown ex', {
  passive: {
    dealt: (q, a, d) => {
      const c = pokemonOf(q.s, q.db, a.slot);
      return a.owner === q.src.owner && d.spot === ACTIVE && c.name !== 'Iron Crown ex' && (c.name.startsWith('Iron ') || c.name.startsWith('Miraidon')) ? 20 : 0;
    },
  },
  attacks: {
    'Twin Shotels': [
      chooseSpots('t', 'opp', { title: 'Do 50 damage to 2 Pokémon', min: 2, max: 2 }),
      act((ctx) => picked(ctx, 't').forEach((spot) => damageTo(ctx, foe(ctx), spot, 50, { typeMods: false, modifiers: false }))),
    ],
  },
});
register('Patrat', { passive: {} });
register('Blaziken ex', {
  abilities: {
    'Seething Spirit': {
      steps: [chooseCards('e', matching(discardOf, basicEnergy()), { title: 'Choose a Basic Energy', min: 1 }), chooseSpots('to', 'me', { title: 'Attach it to' }), attachCards('e', 'discard', 'to')],
      canUse: (s, db, p) => s.players[p].discard.some((u) => basicEnergy()(cardOf(s, db, u))),
    },
  },
});
register('Froslass', {
  passive: {
    checkup: (q) => {
      if (q.src.kind !== 'ability') return;
      for (const pl of [0, 1] as Player[])
        for (const x of inPlay(q.s, pl)) {
          const c = pokemonOf(q.s, q.db, x.slot);
          if (c.name !== 'Froslass' && c.abilities?.length) x.slot.damage += 10;
        }
    },
  },
});
register("Cynthia's Gabite", { abilities: { "Champion's Call": { steps: search('s', "Choose a Cynthia's Pokémon", (c) => pokemon(c) && c.name.startsWith("Cynthia's"), 1, 'hand') } } });
register("Cynthia's Roserade", {
  passive: { dealt: (q, a, d) => (a.owner === q.src.owner && d.spot === ACTIVE && pokemonOf(q.s, q.db, a.slot).name.startsWith("Cynthia's") ? 30 : 0) },
});

// ---- Pokémon: attacks -------------------------------------------------------------------------------------------

register("N's Zoroark ex", {
  attacks: {
    'Night Joker': [
      chooseSpots('n', 'me', { title: "Choose a Benched N's Pokémon", filter: (ctx, t) => t.spot !== ACTIVE && pokemonOf(ctx.s, ctx.db, t.slot).name.startsWith("N's ") }),
      pickAttackOf('a', (ctx) => benchTop(ctx, picked(ctx, 'n')[0])),
      callAttack((ctx) => benchTop(ctx, picked(ctx, 'n')[0]), (ctx) => attackName(ctx, benchTop(ctx, picked(ctx, 'n')[0]), 'a')),
    ],
  },
});
const benchTop = (ctx: Ctx, spot: number | undefined) => {
  const slot = spot === undefined ? undefined : me(ctx).bench[spot];
  return slot ? top(slot) : undefined;
};
register('Slowking', {
  attacks: {
    'Seek Inspiration': [
      act((ctx) => {
        const p = me(ctx);
        const [u] = p.deck.splice(0, 1);
        if (u === undefined) return;
        p.discard.push(u);
        log(ctx.s, `Discarded ${card(ctx, u).name}.`, ctx.f.player);
        if (pokemon(card(ctx, u)) && !card(ctx, u).ruleBox) ctx.f.vars.seek = u;
      }),
      when((ctx) => ctx.f.vars.seek !== undefined, pickAttackOf('a', (ctx) => ctx.f.vars.seek as number)),
      callAttack((ctx) => ctx.f.vars.seek as number | undefined, (ctx) => attackName(ctx, ctx.f.vars.seek as number | undefined, 'a')),
    ],
  },
});
register("Team Rocket's Mimikyu", {
  attacks: {
    'Gemstone Mimicry': [
      when((ctx) => !!opp(ctx).active && !!pokemonOf(ctx.s, ctx.db, opp(ctx).active!).tera, pickAttackOf('a', (ctx) => (opp(ctx).active ? top(opp(ctx).active!) : undefined))),
      callAttack(
        (ctx) => (opp(ctx).active && pokemonOf(ctx.s, ctx.db, opp(ctx).active!).tera ? top(opp(ctx).active!) : undefined),
        (ctx) => attackName(ctx, opp(ctx).active ? top(opp(ctx).active!) : undefined, 'a'),
      ),
    ],
  },
});
register('Zeraora', {
  attacks: {
    'Thunder Raid': [
      act((ctx) => (ctx.f.vars.all = selfEnergy(ctx))),
      discardEnergy('all'),
      chooseSpots('t', 'opp', { title: 'Do 210 damage to a Benched Pokémon ex', filter: (ctx, t) => t.spot !== ACTIVE && isEx(pokemonOf(ctx.s, ctx.db, t.slot)) }),
      damageChosen('t', 210),
    ],
  },
});
register('Mega Skarmory ex', {
  attacks: {
    'Sonic Ripper': [act((ctx) => (ctx.f.vars.all = selfEnergy(ctx))), discardEnergy('all', 'deck'), chooseSpots('t', 'opp', { title: 'Do 220 damage to' }), damageChosen('t', 220)],
  },
});
register('Mega Lopunny ex', { attacks: { 'Gale Thrust': [damage((ctx) => 60 + (selfSlot(ctx)?.movedUp === ctx.s.turn ? 170 : 0))] } });
register('Sinistcha', {
  attacks: {
    'Matcha Spin': [when((ctx) => hideNSneakInDiscard(ctx) >= 6, act((ctx) => inPlay(ctx.s, foe(ctx)).forEach((x) => putCounters(ctx, foe(ctx), x.spot, 4))))],
  },
});
register('Dhelmise', { attacks: { 'Vengeful Anchor': [damage((ctx) => 30 + (hideNSneakInDiscard(ctx) >= 4 ? 140 : 0))] } });
register('Dwebble', {
  attacks: {
    Ascension: [
      chooseCards('e', (ctx) => deckOf(ctx).filter((u) => card(ctx, u).evolvesFrom === pokemonOf(ctx.s, ctx.db, selfSlot(ctx)!).name), { title: 'Choose a card that evolves from this Pokémon', seen: deckOf }),
      act((ctx) => evolveFromDeck(ctx, ctx.f.spot, picked(ctx, 'e')[0])),
      shuffleDeck,
    ],
  },
});
register("Team Rocket's Murkrow", {
  attacks: {
    Torment: [
      damage(30),
      when((ctx) => !!opp(ctx).active, pickAttackOf('a', (ctx) => (opp(ctx).active ? top(opp(ctx).active!) : undefined))),
      act((ctx) => {
        const o = opp(ctx).active;
        const name = attackName(ctx, o ? top(o) : undefined, 'a');
        if (o && name) ctx.s.lasting.push({ kind: `cantUse:${name}`, player: foe(ctx), target: o.stack[0], until: ctx.s.turn + 1 });
      }),
    ],
  },
});
register("Team Rocket's Honchkrow", {
  attacks: {
    'Rocket Feathers': [
      chooseCards('d', matching(handOf, (c) => c.trainerType === 'Supporter' && c.name.includes('Team Rocket')), { title: 'Discard any number of Team Rocket Supporters', max: 99 }),
      moveCards('d', 'hand', 'discard'),
      damage((ctx) => 60 * picked(ctx, 'd').length),
    ],
  },
});
register("Team Rocket's Porygon", {
  attacks: {
    Hacking: [
      chooseCards('d', handOf, { title: 'Discard a card', min: 1 }),
      moveCards('d', 'hand', 'discard'),
      when(
        (ctx) => picked(ctx, 'd').length > 0,
        chooseCards('o', (ctx) => opp(ctx).hand, { title: 'Discard a card', min: 1, by: 'opp' }),
        act((ctx) => {
          const [u] = picked(ctx, 'o');
          if (u === undefined) return;
          opp(ctx).hand.splice(opp(ctx).hand.indexOf(u), 1);
          opp(ctx).discard.push(u);
        }),
      ),
    ],
  },
});
register("Team Rocket's Porygon2", {
  attacks: { 'R Command': [damage((ctx) => 20 * me(ctx).discard.filter((u) => card(ctx, u).trainerType === 'Supporter' && card(ctx, u).name.includes('Team Rocket')).length)] },
});
register('Cacturne', {
  attacks: { 'Punishing Needles': [damage((ctx) => 10 + 50 * inPlay(ctx.s, foe(ctx)).filter((x) => hasAbility(ctx.s, ctx.db, { ...x, owner: foe(ctx) })).length)] },
});
register("Cynthia's Spiritomb", {
  attacks: {
    'Raging Curse': [
      act((ctx) => {
        const counters = me(ctx).bench.filter((b) => pokemonOf(ctx.s, ctx.db, b).name.startsWith("Cynthia's")).reduce((n, b) => n + b.damage / 10, 0);
        const t = targetAt(ctx.s, foe(ctx), ACTIVE);
        if (!t || !counters) return;
        // Weakness doesn't apply; Resistance still does
        const resist = pokemonOf(ctx.s, ctx.db, t.slot).resistances?.some((r) => pokemonOf(ctx.s, ctx.db, selfSlot(ctx)!).types?.includes(r.type));
        damageTo(ctx, foe(ctx), ACTIVE, Math.max(0, 10 * counters - (resist ? 30 : 0)), { typeMods: false });
      }),
    ],
  },
});
register("Cynthia's Gible", {
  attacks: {
    'Rock Hurl': [
      act((ctx) => {
        const t = targetAt(ctx.s, foe(ctx), ACTIVE);
        if (!t) return;
        const weak = pokemonOf(ctx.s, ctx.db, t.slot).weaknesses?.some((w) => w.type === 'Fighting');
        damageTo(ctx, foe(ctx), ACTIVE, weak ? 40 : 20, { typeMods: false });
      }),
    ],
  },
});
register('Mega Manectric ex', {
  attacks: {
    'Riotous Blasting': [
      may('m', 'Discard all Energy from this Pokémon for 130 more damage?'),
      when((ctx) => yes(ctx, 'm'), act((ctx) => (ctx.f.vars.all = selfEnergy(ctx))), discardEnergy('all')),
      damage((ctx) => (yes(ctx, 'm') ? 130 : 0) + baseDamage(card(ctx, ctx.f.source).attacks?.find((a) => a.name === 'Riotous Blasting')?.damage)),
    ],
  },
});

