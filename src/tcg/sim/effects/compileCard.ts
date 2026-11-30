// Reading Trainer, Ability, Tool and Stadium text into effects, the same way compile.ts reads attacks: every
// sentence has to match a known wording, or the card is left alone (and the coverage report lists it).
// Compiled effects are registered by card name the first time a card is seen (prepare()).
import { pokemonOf } from '../cards';
import { targetAt } from '../mods';
import { draw, other } from '../zones';
import { ACTIVE } from '../types';
import type { Db, GameState, Player, SimCard, Spot } from '../types';
import { cardTest, n, normalize, TYPES } from './compile';
import {
  act,
  attachCards,
  chooseCards,
  chooseSpots,
  deckOf,
  discardHand,
  drawCards,
  endsTurn,
  flipCoins,
  foe,
  gust,
  handIntoDeck,
  handOf,
  heads,
  matching,
  me,
  moveCards,
  opp,
  picked,
  shuffleDeck,
  switchMine,
  when,
} from './ops';
import { effectsOf, register, type AbilityEffect, type Ctx, type Passive, type Step, type TrainerEffect } from './registry';

type Check = (s: GameState, db: Db, p: Player, spot: Spot) => boolean;
interface Plan {
  steps: Step[];
  checks: Check[];
  /** a coin flip or condition the next sentence's steps depend on */
  cond?: (ctx: Ctx) => boolean;
}
type Rule = [RegExp, (m: RegExpExecArray, p: Plan) => void];

/** Add steps, under the pending condition if there is one ("Flip a coin. If heads, ...") */
function add(p: Plan, ...steps: Step[]) {
  if (p.cond) {
    p.steps.push(when(p.cond, ...steps));
    p.cond = undefined;
  } else p.steps.push(...steps);
}

const count = (x: string) => (/^any number of$/i.test(x) ? 60 : n(x.replace(/^up to /i, '')));
const upTo = (x: string) => /^(up to|any number of)/i.test(x);
const test = (what: string) => {
  const t = cardTest(what);
  if (!t) throw new Error(`unknown card description: ${what}`);
  return t;
};

/** Sentences that do things, for Trainers and Abilities (and Stadium uses, read from "your" side) */
const RULES: Rule[] = [
  [/^(?:Then, )?shuffle your deck(?: afterward)?\./i, (_m, p) => add(p, shuffleDeck)],
  // "Once during your turn, you may use this Ability. Draw a card."
  [/^use this Ability\.\s*/i, () => undefined],
  [new RegExp(`^(?:You may )?search your deck for (a|an|up to \\d+) (.+?) and attach (?:it|them) to (1 of your (?:Benched )?(?:(?:${TYPES}) )?Pokémon|this Pokémon)\\.`, 'i'), (m, p) => {
    const t = test(m[2]);
    const target = /^1 of your (Benched )?(?:(\w+) )?Pokémon$/.exec(m[3]);
    const type = target?.[2];
    add(
      p,
      chooseCards('e', matching(deckOf, t), { title: `Choose ${m[1]} ${m[2]}`, max: count(m[1]), min: upTo(m[1]) ? 0 : 1, seen: deckOf }),
      ...(m[3] === 'this Pokémon'
        ? [attachCards('e', 'deck', 'self')]
        : [
            chooseSpots('to', 'me', {
              title: 'Attach to',
              filter: (ctx, x) => (!target?.[1] || x.spot !== ACTIVE) && (!type || !!pokemonOf(ctx.s, ctx.db, x.slot).types?.includes(type as never)),
            }),
            attachCards('e', 'deck', 'to'),
          ]),
    );
  }],
  // searching
  [/^(?:You may )?search your deck for (a|an|up to \d+|\d+|any number of) (.+?)(?:, reveal (?:it|them),)? and put (?:it|them) (into your hand|onto your Bench)\./i, (m, p) => {
    const bench = /Bench/.test(m[3]);
    const parts = /^(.+?) and (?:a|an) (.+)$/.exec(m[2]);
    const one = (name: string, what: string, max: number) => [
      chooseCards(name, matching(deckOf, test(what)), { title: `Choose ${what}`, max: bench ? (ctx) => Math.min(max, 5 - me(ctx).bench.length) : max, seen: deckOf }),
      moveCards(name, 'deck', bench ? 'bench' : 'hand'),
    ];
    if (parts && /^(a|an)$/i.test(m[1])) add(p, ...one('s1', parts[1], 1), ...one('s2', parts[2], 1));
    else add(p, ...one('s', m[2], count(m[1])));
  }],
  [/^(?:You may )?search your deck for (a|an|up to \d+|\d+) (.+?), put (?:it|them) (into your hand|onto your Bench), and shuffle your deck\./i, (m, p) => {
    const bench = /Bench/.test(m[3]);
    const max = count(m[1]);
    add(
      p,
      chooseCards('s', matching(deckOf, test(m[2])), { title: `Choose ${m[2]}`, max: bench ? (ctx) => Math.min(max, 5 - me(ctx).bench.length) : max, seen: deckOf }),
      moveCards('s', 'deck', bench ? 'bench' : 'hand'),
      shuffleDeck,
    );
  }],
  [/^Discard (a|an|\d+) (?:other )?cards? from your hand\. If you do, /i, (m, p) => cost(p, n(m[1]))],
  [/^Look at the top (\d+) cards of your deck\. You may reveal (a|an|any number of|up to \d+) (.+?) you find there and put (?:it|them) into your hand\. Shuffle the other cards back into your deck\./i, (m, p) => {
    const top = Number(m[1]);
    const t = test(m[3]);
    add(p, chooseCards('look', (ctx) => deckOf(ctx).slice(0, top).filter((u) => t(ctx.db[ctx.s.cards[u]])), { title: `You may take ${m[2]} ${m[3]}`, max: count(m[2]), seen: (ctx) => deckOf(ctx).slice(0, top) }), moveCards('look', 'deck', 'hand'), shuffleDeck);
  }],
  // the discard pile
  [/^Put (a|an|up to \d+|\d+) (.+?) from your discard pile into your hand\./i, (m, p) =>
    add(p, chooseCards('r', matching((ctx) => me(ctx).discard, test(m[2])), { title: `Choose ${m[1]} ${m[2]}`, max: count(m[1]), min: upTo(m[1]) ? 0 : 1 }), moveCards('r', 'discard', 'hand'))],
  [/^Shuffle (a|an|up to \d+|\d+) (.+?) from your discard pile into your deck\./i, (m, p) =>
    add(p, chooseCards('r', matching((ctx) => me(ctx).discard, test(m[2])), { title: `Choose ${m[1]} ${m[2]}`, max: count(m[1]), min: upTo(m[1]) ? 0 : 1 }), moveCards('r', 'discard', 'deck'))],
  // drawing and hands
  [/^(?:You may )?draw (a|\d+|\w+) cards?\./i, (m, p) => add(p, drawCards(n(m[1])))],
  [/^(?:You may )?draw cards until you have (\d+) cards in your hand\./i, (m, p) => add(p, drawCards((ctx) => Math.max(0, Number(m[1]) - me(ctx).hand.length)))],
  [/^Discard your hand(?: and draw (\d+) cards)?\./i, (m, p) => add(p, discardHand, ...(m[1] ? [drawCards(Number(m[1]))] : []))],
  [/^Shuffle your hand into your deck(?:\. Then, draw (\d+) cards)?\./i, (m, p) => add(p, act((ctx) => handIntoDeck(ctx, ctx.f.player)), ...(m[1] ? [drawCards(Number(m[1]))] : []))],
  [/^Each player shuffles (?:their|his or her) hand into (?:their|his or her) deck(?: and draws (\d+) cards)?\./i, (m, p) =>
    add(p, act((ctx) => {
      handIntoDeck(ctx, 0);
      handIntoDeck(ctx, 1);
      if (m[1]) {
        draw(ctx.s, 0, Number(m[1]));
        draw(ctx.s, 1, Number(m[1]));
      }
    }))],
  [/^Then, each player draws a card for each of (?:their|his or her) remaining Prize cards\./i, (_m, p) =>
    add(p, act((ctx) => {
      draw(ctx.s, 0, ctx.s.players[0].prizes.length);
      draw(ctx.s, 1, ctx.s.players[1].prizes.length);
    }))],
  [/^Your opponent shuffles (?:their|his or her) hand into (?:their|his or her) deck and draws (\d+|a) cards?\./i, (m, p) =>
    add(p, act((ctx) => {
      handIntoDeck(ctx, foe(ctx));
      draw(ctx.s, foe(ctx), n(m[1]));
    }))],
  [/^Your opponent shuffles (?:their|his or her) hand into (?:their|his or her) deck and draws a card for each of (?:their|his or her) remaining Prize cards\./i, (_m, p) =>
    add(p, act((ctx) => {
      handIntoDeck(ctx, foe(ctx));
      draw(ctx.s, foe(ctx), opp(ctx).prizes.length);
    }))],
  // switching
  [/^Switch your Active Pokémon with 1 of your Benched Pokémon\./i, (_m, p) => {
    p.checks.push((s, _db, pl) => s.players[pl].bench.length > 0);
    add(p, chooseSpots('sw', 'me', { title: 'Switch in', filter: (_c, t) => t.spot !== ACTIVE }), switchMine('sw'));
  }],
  [/^(?:Switch 1 of your opponent's Benched Pokémon with (?:their|his or her) Active Pokémon|Switch in 1 of your opponent's Benched Pokémon to the Active Spot)\./i, (_m, p) => {
    p.checks.push((s, _db, pl) => s.players[other(pl)].bench.length > 0);
    add(p, chooseSpots('g', 'opp', { title: 'Switch in', filter: (_c, t) => t.spot !== ACTIVE }), gust('g'));
  }],
  [/^Your opponent switches their Active Pokémon with 1 of their Benched Pokémon\./i, (_m, p) =>
    add(p, chooseSpots('os', 'opp', { title: 'Choose your new Active Pokémon', by: 'opp', filter: (_c, t) => t.spot !== ACTIVE }), switchMine('os', 'opp'))],
  // healing
  [/^Heal (\d+|all) damage from (1 of your Pokémon|your Active Pokémon|this Pokémon)\./i, (m, p) => {
    const amount = m[1] === 'all' ? 9999 : Number(m[1]);
    if (/^1 of/.test(m[2])) add(p, chooseSpots('h', 'me', { title: 'Heal', filter: (_c, t) => t.slot.damage > 0 }), act((ctx) => healAt(ctx, picked(ctx, 'h')[0], amount)));
    else add(p, act((ctx) => healAt(ctx, /Active/.test(m[2]) ? ACTIVE : ctx.f.spot, amount)));
  }],
  // attaching Energy
  [new RegExp(`^Attach (a|an|up to \\d+) ((?:basic |Basic )?(?:(?:${TYPES}) )?Energy) cards? from your (discard pile|hand|deck) to (1 of your (?:Benched )?(?:(?:${TYPES}) )?Pokémon|this Pokémon|your Active Pokémon)\\.`, 'i'), (m, p) => {
    const from = ({ 'discard pile': 'discard', hand: 'hand', deck: 'deck' } as const)[m[3] as 'hand' | 'deck' | 'discard pile'];
    const t = test(m[2]);
    const target = /^1 of your (Benched )?(?:(\w+) )?Pokémon$/.exec(m[4]);
    const type = target?.[2];
    add(
      p,
      chooseCards('e', matching((ctx) => me(ctx)[from], t), { title: `Choose ${m[2]}`, max: count(m[1]), min: upTo(m[1]) ? 0 : 1, seen: from === 'deck' ? deckOf : undefined }),
      ...(m[4] === 'this Pokémon'
        ? [attachCards('e', from, 'self')]
        : m[4] === 'your Active Pokémon'
          ? [act((ctx) => (ctx.f.vars.to = [ACTIVE])), attachCards('e', from, 'to')]
          : [
              chooseSpots('to', 'me', {
                title: 'Attach it to',
                filter: (ctx, x) => (!target?.[1] || x.spot !== ACTIVE) && (!type || !!pokemonOf(ctx.s, ctx.db, x.slot).types?.includes(type as never)),
              }),
              attachCards('e', from, 'to'),
            ]),
    );
  }],
  [/^Discard (?:a|any) Stadium(?: card)? in play\./i, (_m, p) =>
    add(p, act((ctx) => {
      const st = ctx.s.stadium;
      if (!st) return;
      ctx.s.players[st.owner].discard.push(st.uid);
      ctx.s.stadium = undefined;
    }))],
  [/^Discard an Energy attached to your opponent's Active Pokémon\./i, (_m, p) => {
    p.checks.push((s, _db, pl) => (s.players[other(pl)].active?.energy.length ?? 0) > 0);
    add(p, chooseCards('oe', (ctx) => opp(ctx).active?.energy ?? [], { title: 'Discard an Energy', min: 1 }), act((ctx) => {
      const o = opp(ctx).active;
      const [u] = picked(ctx, 'oe');
      if (!o || u === undefined) return;
      o.energy.splice(o.energy.indexOf(u), 1);
      opp(ctx).discard.push(u);
    }));
  }],
  // "discard a Fire Energy card from your hand. If you do, ..."
  [/^(?:you may )?discard (a|an) (.+?) from your hand\. If you do, /i, (m, p) => {
    const t = test(m[2]);
    p.checks.push((s, db, pl) => s.players[pl].hand.some((u) => t(db[s.cards[u]])));
    p.steps.push(chooseCards('dc', matching(handOf, t), { title: `Discard ${m[1]} ${m[2]}`, min: 1 }), moveCards('dc', 'hand', 'discard'));
    p.cond = (ctx) => picked(ctx, 'dc').length > 0;
  }],
  [/^If you attached Energy to a Pokémon in this way, /i, (_m, p) => {
    p.cond = (ctx) => picked(ctx, 'e').length > 0;
  }],
  // coins and conditions on the next sentence
  [/^Flip a coin\. If heads, /i, (_m, p) => {
    p.steps.push(flipCoins('flip', 1));
    p.cond = (ctx) => heads(ctx, 'flip') > 0;
  }],
  [/^If you use this Ability, your turn ends\./i, (_m, p) => add(p, endsTurn)],
  // conditions to play (or use) at all
  [/^You can (?:play|use) this card only if you discard (another|an?|\d+) (?:other )?cards? from your hand\./i, (m, p) => cost(p, /^(another|an?)$/i.test(m[1]) ? 1 : Number(m[1]))],
  [/^You must discard (a|\d+) cards? from your hand in order to use this Ability\./i, (m, p) => cost(p, n(m[1]))],
  [/^You can (?:play|use) this card only if (?:any of your Pokémon were|1 of your Pokémon was) Knocked Out during your opponent's last turn\./i, (_m, p) =>
    p.checks.push((s, _db, pl) => s.players[pl].lastKo === s.turn - 1)],
  [/^You can (?:play|use) this card only if your opponent has (\d+) or fewer Prize cards remaining\./i, (m, p) =>
    p.checks.push((s, _db, pl) => s.players[other(pl)].prizes.length <= Number(m[1]))],
  [/^You can (?:play|use) this card only if you have more Prize cards remaining than your opponent\./i, (_m, p) =>
    p.checks.push((s, _db, pl) => s.players[pl].prizes.length > s.players[other(pl)].prizes.length)],
  [/^You can (?:play|use) this card only during your first turn\./i, (_m, p) => p.checks.push((s, _db, pl) => s.turn === (s.first === pl ? 1 : 2))],
];

/** A cost: discard n other cards from the hand first */
function cost(p: Plan, k: number) {
  p.checks.push((s, _db, pl) => s.players[pl].hand.length - 1 >= k);
  p.steps.unshift(chooseCards('cost', handOf, { title: `Discard ${k} card${k === 1 ? '' : 's'}`, min: k, max: k }), moveCards('cost', 'hand', 'discard'));
}

function healAt(ctx: Ctx, spot: Spot | undefined, amount: number) {
  const t = spot === undefined ? undefined : targetAt(ctx.s, ctx.f.player, spot);
  if (t) t.slot.damage = Math.max(0, t.slot.damage - amount);
}

/** Read sentences with the rules; undefined if any sentence isn't understood */
function read(text: string): Plan | undefined {
  const plan: Plan = { steps: [], checks: [] };
  let rest = text;
  try {
    while (rest) {
      const rule = RULES.find(([re]) => re.test(rest));
      if (!rule) return undefined;
      const m = rule[0].exec(rest)!;
      rule[1](m, plan);
      rest = rest.slice(m[0].length).trim();
    }
  } catch {
    return undefined;
  }
  return plan.cond ? undefined : plan;
}

// ---- Trainers -------------------------------------------------------------------------------------------------------

export function compileTrainer(card: SimCard): TrainerEffect | undefined {
  const plan = read(normalize(card.effect ?? ''));
  if (!plan || !plan.steps.length) return undefined;
  return { steps: plan.steps, canPlay: plan.checks.length ? (s, db, p) => plan.checks.every((c) => c(s, db, p, ACTIVE)) : undefined };
}

/** Stadium text speaks of "that player"; read it from that player's side */
const asPlayer = (text: string) =>
  text
    .replace(/\bthat player\b/g, 'you')
    .replace(/\btheir (deck|hand|Bench|discard pile|Active Pokémon|Benched Pokémon|Pokémon)\b/g, 'your $1')
    .replace(/\bthey\b/g, 'you')
    .replace(/\byou shuffles\b/g, 'shuffle')
    .replace(/\bIf they do\b/g, 'If you do')
    .replace(/\byou (searches|puts|draws|discards|reveals|attaches)\b/g, (_m, v: string) => `you ${v.replace(/es$|s$/, (x) => (x === 'es' && /(ch|sh)es$/.test(v) ? '' : ''))}`)
    .replace(/\byou (search|put|draw|discard|reveal|attach)(e?)s\b/g, 'you $1')
    .replace(/\b(reveals|puts) it\b/g, (_m, v: string) => `${v.slice(0, -1)} it`)
    .replace(/\byou (search|shuffle|put|draw|attach) /g, '$1 ')

export function compileStadium(card: SimCard): { trainer: TrainerEffect; stadium?: { steps: Step[]; canUse?: (s: GameState, db: Db, p: Player) => boolean } } | undefined {
  const text = normalize(card.effect ?? '');
  const m = /^Once during each player's turn, that player may (.+)$/i.exec(text);
  if (!m) return undefined;
  const plan = read(asPlayer(m[1]).replace(/^(\w)/, (c) => c.toUpperCase()));
  if (!plan) return undefined;
  return { trainer: { steps: [] }, stadium: { steps: plan.steps, canUse: plan.checks.length ? (s, db, p) => plan.checks.every((c) => c(s, db, p, ACTIVE)) : undefined } };
}

// ---- Abilities ------------------------------------------------------------------------------------------------------

export function compileAbility(text: string): AbilityEffect | undefined {
  let t = normalize(text);
  let once = false;
  let oncePerName = false;
  let whenPlayed: AbilityEffect['when'];
  const checks: Check[] = [];
  // "You can't use more than 1 X Ability each turn." may sit anywhere
  t = t.replace(/\s*You can't use more than 1 .+? Ability (?:each|during your) turn\./g, () => {
    oncePerName = true;
    return '';
  });
  let m: RegExpExecArray | null;
  if ((m = /^Once during your turn(?: \(before your attack\))?, (?:if this Pokémon is (?:in the Active Spot|your Active Pokémon), |if this Pokémon is on your Bench, |if any of your Pokémon were Knocked Out during your opponent's last turn, )?you may (.+)$/i.exec(t))) {
    once = true;
    if (/if this Pokémon is (?:in the Active Spot|your Active Pokémon)/.test(t)) checks.push((_s, _db, _p, spot) => spot === ACTIVE);
    if (/if this Pokémon is on your Bench/.test(t)) checks.push((_s, _db, _p, spot) => spot !== ACTIVE);
    if (/if any of your Pokémon were Knocked Out during your opponent's last turn/.test(t)) checks.push((s, _db, p) => s.players[p].lastKo === s.turn - 1);
    t = m[1];
  } else if ((m = /^During your turn, you may (.+)$/i.exec(t)) && /VSTAR Power in a game/.test(text)) {
    // a VSTAR Power: once a game (the game enforces it), any time during the turn
    once = true;
    t = m[1];
  } else if ((m = /^When you play this Pokémon from your hand onto your Bench during your turn, you may (.+)$/i.exec(t))) {
    whenPlayed = 'benched';
    t = m[1];
  } else if ((m = /^When you play this Pokémon from your hand to evolve 1 of your Pokémon during your turn, you may (.+)$/i.exec(t))) {
    whenPlayed = 'evolved';
    t = m[1];
  } else if ((m = /^You must discard (a|\d+) cards? from your hand in order to use this Ability\. Once during your turn, you may (.+)$/i.exec(t))) {
    once = true;
    t = `You must discard ${m[1]} card from your hand in order to use this Ability. ${m[2]}`;
  } else return undefined;
  const plan = read(t.replace(/^(\w)/, (c) => c.toUpperCase()));
  if (!plan || !plan.steps.length) return undefined;
  const all = [...checks, ...plan.checks];
  return { steps: plan.steps, once: once || undefined, oncePerName: oncePerName || undefined, when: whenPlayed, canUse: all.length ? (s, db, p, spot) => all.every((c) => c(s, db, p, spot)) : undefined };
}

/** Abilities that are simply on */
export function compilePassiveAbility(text: string): Passive | undefined {
  const t = normalize(text);
  const mine = (q: { src: { owner: Player } }, owner: Player) => q.src.owner === owner;
  let m0: RegExpExecArray | null;
  if (/^If this Pokémon has any Energy attached(?: to it)?, it has no Retreat Cost\.$/.test(t)) return { retreat: (q, x) => (q.src.slot === x.slot && x.slot.energy.length ? -99 : 0) };
  if (/^If this Pokémon has no Energy attached, it has no Retreat Cost\.$/.test(t)) return { retreat: (q, x) => (q.src.slot === x.slot && !x.slot.energy.length ? -99 : 0) };
  if ((m0 = /^If this Pokémon has any Energy attached, it takes (\d+) less damage from attacks\.$/.exec(t)))
    return { taken: (q, d) => (q.src.slot === d.slot && d.slot.energy.length ? Number(m0![1]) : 0) };
  if (/^Prevent all damage done to your Benched Pokémon by (?:your opponent's attacks|attacks from your opponent's Pokémon|attacks)\.$/.test(t))
    return { prevent: (q, d, a) => mine(q, d.owner) && a.owner !== d.owner && d.spot !== ACTIVE };
  if (/^As long as this Pokémon is on your Bench, prevent all damage done to this Pokémon by attacks(?: \(both yours and your opponent's\))?\.$/.test(t))
    return { prevent: (q, d) => q.src.slot === d.slot && d.spot !== ACTIVE };
  if (/^As long as this Pokémon is in the Active Spot, your opponent's Active Pokémon can't retreat\.$/.test(t))
    return { retreat: (q, x) => (q.src.spot === ACTIVE && x.owner !== q.src.owner && x.spot === ACTIVE ? 99 : 0) };
  let m: RegExpExecArray | null;
  if ((m = /^This Pokémon takes (\d+) less damage from attacks\.$/.exec(t))) return { taken: (q, d) => (q.src.slot === d.slot ? Number(m![1]) : 0) };
  if ((m = /^This Pokémon gets \+(\d+) HP\.$/.exec(t))) return { hp: (q, x) => (q.src.slot === x.slot ? Number(m![1]) : 0) };
  return undefined;
}

// ---- Tools ----------------------------------------------------------------------------------------------------------

export function compileTool(text: string): Passive | undefined {
  const t = normalize(text);
  const on = (q: { src: { slot?: unknown } }, x: { slot: unknown }) => q.src.slot === x.slot;
  let m: RegExpExecArray | null;
  if (/^The Pokémon this card is attached to has no Retreat Cost\.$/.test(t)) return { retreat: (q, x) => (on(q, x) ? -99 : 0) };
  if ((m = /^The Retreat Cost of the Pokémon this card is attached to is ((?:Colorless)+) less\.$/.exec(t))) {
    const k = m[1].length / 'Colorless'.length;
    return { retreat: (q, x) => (on(q, x) ? -k : 0) };
  }
  if ((m = /^The Pokémon this card is attached to gets \+(\d+) HP\.$/.exec(t))) return { hp: (q, x) => (on(q, x) ? Number(m![1]) : 0) };
  if ((m = /^The attacks of the Pokémon this card is attached to do (\d+) more damage to your opponent's Active Pokémon(?: \(before applying Weakness and Resistance\))?\.$/.exec(t)))
    return { dealt: (q, a, d) => (on(q, a) && d.spot === ACTIVE ? Number(m![1]) : 0) };
  if ((m = /^The Pokémon this card is attached to takes (\d+) less damage from your opponent's attacks(?: \(after applying Weakness and Resistance\))?\.$/.exec(t)))
    return { taken: (q, d) => (on(q, d) ? Number(m![1]) : 0) };
  return undefined;
}

// ---- registering ----------------------------------------------------------------------------------------------------

const seen = new Set<string>();

/** Compile and register whatever this card's text can give, unless it's written by hand already */
export function prepareCard(card: SimCard): void {
  if (seen.has(card.id)) return;
  seen.add(card.id);
  const had = effectsOf(card.name);
  if (card.category === 'Trainer') {
    if (had?.trainer || had?.passive) return;
    if (card.trainerType === 'Tool') {
      const passive = compileTool(card.effect ?? '');
      if (passive) register(card.name, { passive });
    } else if (card.trainerType === 'Stadium') {
      const st = compileStadium(card);
      if (st) register(card.name, st);
    } else {
      const trainer = compileTrainer(card);
      if (trainer) register(card.name, { trainer });
    }
    return;
  }
  if (card.category === 'Pokemon') {
    for (const a of card.abilities ?? []) {
      if (had?.abilities?.[a.name] || had?.passive) continue;
      const active = compileAbility(a.effect);
      if (active) register(card.name, { abilities: { [a.name]: active } });
      else {
        const passive = compilePassiveAbility(a.effect);
        if (passive) register(card.name, { passive });
      }
    }
  }
}

/** Compile every card in a card list (call once per list, before playing) */
export function prepare(db: Db): void {
  for (const c of Object.values(db)) prepareCard(c);
}

