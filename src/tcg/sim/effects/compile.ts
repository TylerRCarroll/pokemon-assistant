// Turning attack text into a program. Each sentence has to match a known wording; if any sentence doesn't, the
// whole attack is reported as not understood (the attack then only does its printed damage, and says so).
import { baseDamage } from '../damage';
import { pokemonOf } from '../cards';
import { targetAt } from '../mods';
import { inPlay } from '../zones';
import { ACTIVE } from '../types';
import type { Condition, SimCard } from '../types';
import {
  act,
  attachCards,
  basicEnergy,
  card,
  chooseCards,
  chooseSpots,
  damageChosen,
  damageCounters,
  damageTo,
  deckOf,
  discardEnergy,
  drawCards,
  energyOn,
  flipCoins,
  foe,
  forceSwitchSteps,
  gust,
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
  prizesTaken,
  putCounters,
  self,
  selfEnergy,
  selfSlot,
  shuffleDeck,
  stopIf,
  switchSteps,
  when,
  yes,
} from './ops';
import type { Ctx, Step } from './registry';
import { addCondition, log } from '../zones';
import { shuffle } from '../rng';

export const TYPES = 'Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy|Dragon|Colorless';
const SYMBOLS: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy', N: 'Dragon', C: 'Colorless' };
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
export const n = (x: string) => WORDS[x.toLowerCase()] ?? Number(x);

/** Clean card text: energy symbols to words, no reminder text, straight quotes */
export function normalize(text: string): string {
  return text
    .replace(/<span[^>]*>([^<]*)<\/span>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\{([A-Z])\}/g, (_m, c: string) => SYMBOLS[c] ?? c)
    .replace(/[‘’]/g, "'")
    .replace(/\s*\((?:Don't apply|Your opponent chooses|before applying|after applying|You can't|This counts|Pokémon ex)[^)]*\)/g, '')
    .replace(/\s+\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

/** What an attack does, worked out sentence by sentence */
interface Plan {
  /** steps before the damage (coin flips, choices) */
  pre: Step[];
  /** the damage to the Active Pokémon: printed base, extra, or a replacement */
  amount: (ctx: Ctx) => number;
  /** damage goes to a chosen Pokémon instead of the Active */
  target?: 'chosenAny' | 'chosenBench';
  typeMods: boolean;
  /** Weakness only, or Resistance only, is skipped */
  noWeakness?: boolean;
  noResistance?: boolean;
  modifiers: boolean;
  post: Step[];
}

type Rule = [RegExp, (m: RegExpExecArray, plan: Plan, printed: number) => void];

/** "for each ..." counters */
function counter(what: string): ((ctx: Ctx) => number) | undefined {
  const w = what.replace(/\.$/, '').trim();
  let m: RegExpExecArray | null;
  if (/^Energy attached to this Pokémon$/.test(w)) return (ctx) => energyOn(ctx, self(ctx));
  if ((m = new RegExp(`^(${TYPES}) Energy attached to this Pokémon$`).exec(w))) {
    const t = m[1];
    return (ctx) => selfEnergy(ctx).filter((u) => card(ctx, u).provides?.some((x) => x === t || x === 'Any')).length;
  }
  if (/^Energy attached to your opponent's Active Pokémon$/.test(w)) return (ctx) => energyOn(ctx, targetAt(ctx.s, foe(ctx), ACTIVE));
  if (/^Energy attached to all of your Pokémon$/.test(w)) return (ctx) => inPlay(ctx.s, ctx.f.player).reduce((k, x) => k + energyOn(ctx, { ...x, owner: ctx.f.player }), 0);
  if (/^damage counter on this Pokémon$/.test(w)) return (ctx) => damageCounters(self(ctx));
  if (/^damage counter on your opponent's Active Pokémon$/.test(w)) return (ctx) => damageCounters(targetAt(ctx.s, foe(ctx), ACTIVE));
  if (/^of your Benched Pokémon$/.test(w)) return (ctx) => me(ctx).bench.length;
  if (/^of your opponent's Benched Pokémon$/.test(w)) return (ctx) => opp(ctx).bench.length;
  if (/^Benched Pokémon \(both yours and your opponent's\)$/.test(w)) return (ctx) => me(ctx).bench.length + opp(ctx).bench.length;
  if (/^Prize card your opponent has taken$/.test(w)) return (ctx) => prizesTaken(ctx, 'opp');
  if (/^Prize card you have taken$/.test(w)) return (ctx) => prizesTaken(ctx, 'me');
  if (/^of your Basic Pokémon in play$/.test(w)) return (ctx) => inPlay(ctx.s, ctx.f.player).filter((x) => pokemonOf(ctx.s, ctx.db, x.slot).stage === 'Basic' && x.slot.stack.length === 1).length;
  if (/^of your Pokémon in play$/.test(w)) return (ctx) => inPlay(ctx.s, ctx.f.player).length;
  if (/^of your opponent's Pokémon in play$/.test(w)) return (ctx) => inPlay(ctx.s, foe(ctx)).length;
  if (/^card in your hand$/.test(w)) return (ctx) => me(ctx).hand.length;
  if (/^card in your opponent's hand$/.test(w)) return (ctx) => opp(ctx).hand.length;
  if ((m = /^(.+) in your discard pile$/.exec(w))) {
    const test = cardTest(m[1].replace(/ cards?$/, ''));
    if (test) return (ctx) => me(ctx).discard.filter((u) => test(card(ctx, u))).length;
  }
  return undefined;
}

/** "Basic Fire Energy", "Pokémon", "Basic Pokémon", "Fire Pokémon", "Trainer", "Supporter" */
/** "Basic Fire Energy", "Pokémon", "Basic Pokémon", "Fire Pokémon", "Trainer", "Supporter", "Pokémon with 90 HP or less",
 *  "Supporter and Stadium cards", "Psychic or Dragon Pokémon", "Pokémon V" */
export function cardTest(what: string): ((c: SimCard) => boolean) | undefined {
  let m: RegExpExecArray | null;
  const w = what
    .replace(/^(?:in any combination of |each )/, '')
    .replace(/, each with (\d+) HP or less$/, ' with $1 HP or less')
    .replace(/ (?:or|and) (?:a|an) /, ' or ')
    .replace(/ cards?$/, '')
    .replace(/ cards? (or|and) /, ' $1 ')
    .replace(/^basic /, 'Basic ')
    .trim();
  // "X and Y" / "X or Y": either kind ("Supporter and Stadium cards", "Psychic or Dragon Pokémon")
  if ((m = /^(.+?) (?:and|or) (.+)$/.exec(w)) && !/ HP or less$/.test(w) && !/doesn't have/.test(w)) {
    // "Psychic or Dragon Pokémon": the first part borrows the noun; "Psychic Pokémon and Basic Psychic Energy" doesn't
    const bare = !/Pokémon|Energy|Trainer|Item|Supporter|Stadium|Tool|card/.test(m[1]);
    const tail = !bare ? '' : / Pokémon$/.test(m[2]) ? ' Pokémon' : / Energy$/.test(m[2]) ? ' Energy' : '';
    const [a, b] = [cardTest(m[1] + tail), cardTest(m[2])];
    if (a && b) return (c) => a(c) || b(c);
  }
  if ((m = /^(.+) with (\d+) HP or less$/.exec(w))) {
    const base = cardTest(m[1]);
    const hp = Number(m[2]);
    if (base) return (c) => base(c) && (c.hp ?? 999) <= hp;
  }
  if ((m = /^(.+?) that doesn't have a Rule Box$/.exec(w))) {
    const base = cardTest(m[1]);
    if (base) return (c) => base(c) && !c.ruleBox;
  }
  if ((m = /^(.*?)Pokémon[- ](V|GX|EX|ex|VMAX|VSTAR)$/.exec(w))) {
    const base = m[1] ? cardTest(`${m[1]}Pokémon`) : (c: SimCard) => c.category === 'Pokemon';
    const suffix = m[2];
    if (base) return (c) => base(c) && (c.suffix === suffix || (suffix === 'V' && /^V(MAX|STAR)?$/.test(c.suffix ?? '')));
  }
  if ((m = /^Stage (1|2) Pokémon$/.exec(w))) return (c) => c.stage === `Stage${m![1]}`;
  if (/^Special Energy$/.test(w)) return (c) => c.category === 'Energy' && !c.basicEnergy;
  if ((m = new RegExp(`^(${TYPES}) Energy$`).exec(w))) return (c) => c.category === 'Energy' && !!c.provides?.includes(m![1] as never);
  if ((m = new RegExp(`^Basic (?:(${TYPES}) )?Energy$`).exec(w))) return basicEnergy(m[1]);
  if (/^Energy$/.test(w)) return (c) => c.category === 'Energy';
  if ((m = new RegExp(`^(Basic |Evolution )?(?:(${TYPES}) )?Pokémon$`).exec(w))) {
    const [, stage, type] = m;
    return (c) => c.category === 'Pokemon' && (!type || !!c.types?.includes(type as never)) && (!stage || (stage === 'Basic ' ? c.stage === 'Basic' : c.stage !== 'Basic'));
  }
  if (/^Trainer$/.test(w)) return (c) => c.category === 'Trainer';
  if (/^cards?$/.test(w)) return () => true;
  if (/^(Item|Supporter|Stadium|Pokémon Tool)$/.test(w)) return (c) => c.trainerType === (w === 'Pokémon Tool' ? 'Tool' : w);
  return undefined;
}

const COND = 'Asleep|Burned|Confused|Paralyzed|Poisoned';
const cond = (s: string) => s.toLowerCase() as Condition;
const conds = (s: string) => s.split(/ and |, /).map(cond);

const RULES: Rule[] = [
  // Special Conditions
  [new RegExp(`^Your opponent's Active Pokémon is now (${COND})(?:(?:,| and) (${COND}))?(?: and (${COND}))?\\.`), (m, p) => p.post.push(inflict(...[m[1], m[2], m[3]].filter(Boolean).map(cond)))],
  [
    new RegExp(`^Flip a coin\\. If heads, (?:your opponent's Active Pokémon|the Defending Pokémon) is now ((?:${COND})(?: and (?:${COND}))?)\\.(?: If tails, (?:it|your opponent's Active Pokémon) is now ((?:${COND})(?: and (?:${COND}))?)\\.)?`),
    (m, p) => {
      p.pre.push(flipCoins('c', 1));
      p.post.push(when((ctx) => heads(ctx, 'c') > 0, inflict(...conds(m[1]))));
      if (m[2]) p.post.push(when((ctx) => heads(ctx, 'c') === 0, inflict(...conds(m[2]))));
    },
  ],
  // coins
  [/^Flip a coin\. If tails, this attack does nothing\./, (_m, p) => (p.pre.push(flipCoins('c', 1), stopIf((ctx) => heads(ctx, 'c') === 0)))],
  [/^Flip a coin\. If heads, this attack does (\d+) more damage\. If tails, this Pokémon does (\d+) damage to itself\./, (m, p) => {
    p.pre.push(flipCoins('c', 1));
    const base = p.amount;
    p.amount = (ctx) => base(ctx) + (heads(ctx, 'c') ? Number(m[1]) : 0);
    p.post.push(when((ctx) => heads(ctx, 'c') === 0, act((ctx) => selfSlot(ctx) && (selfSlot(ctx)!.damage += Number(m[2])))));
  }],
  [/^Flip a coin\. If heads, this attack does (\d+) more damage\./, (m, p) => {
    p.pre.push(flipCoins('c', 1));
    const base = p.amount;
    p.amount = (ctx) => base(ctx) + (heads(ctx, 'c') ? Number(m[1]) : 0);
  }],
  [/^Flip (\w+) coins\. This attack does (\d+) (more )?damage for each heads\./, (m, p, printed) => {
    p.pre.push(flipCoins('c', n(m[1])));
    p.amount = m[3] ? (ctx) => printed + Number(m[2]) * heads(ctx, 'c') : (ctx) => Number(m[2]) * heads(ctx, 'c');
  }],
  [/^Flip a coin until you get tails\. This attack does (\d+) (more )?damage for each heads\./, (m, p, printed) => {
    p.pre.push(flipCoins('c', 'tails'));
    p.amount = m[2] ? (ctx) => printed + Number(m[1]) * heads(ctx, 'c') : (ctx) => Number(m[1]) * heads(ctx, 'c');
  }],
  [/^Flip a coin\. If heads, during your opponent's next turn, prevent all damage from and effects of attacks done to this Pokémon\./, (_m, p) => {
    p.pre.push(flipCoins('p', 1));
    p.post.push(when((ctx) => heads(ctx, 'p') > 0, lasting('protect', 'oppNextTurn', 'self')));
  }],
  // "for each"
  [/^This attack does (\d+) (more )?damage for each (.+?)\.(?=\s|$)/, (m, p, printed) => {
    const count = counter(m[3]);
    if (!count) throw new Error('count');
    p.amount = m[2] ? (ctx) => printed + Number(m[1]) * count(ctx) : (ctx) => Number(m[1]) * count(ctx);
  }],
  // conditional extra damage
  [/^If your opponent's Active Pokémon is a Pokémon ex, this attack does (\d+) more damage\./, (m, p) => more(p, Number(m[1]), (ctx) => {
    const t = targetAt(ctx.s, foe(ctx), ACTIVE);
    return !!t && isEx(pokemonOf(ctx.s, ctx.db, t.slot));
  })],
  [/^If your opponent's Active Pokémon (?:already )?has (?:any )?damage counters on it, this attack does (\d+) more damage\./, (m, p) => more(p, Number(m[1]), (ctx) => (targetAt(ctx.s, foe(ctx), ACTIVE)?.slot.damage ?? 0) > 0)],
  [/^If this Pokémon has (?:any )?damage counters on it, this attack does (\d+) more damage\./, (m, p) => more(p, Number(m[1]), (ctx) => (selfSlot(ctx)?.damage ?? 0) > 0)],
  [new RegExp(`^If your opponent's Active Pokémon is (${COND}), this attack does (\\d+) more damage\\.`), (m, p) => more(p, Number(m[2]), (ctx) => !!targetAt(ctx.s, foe(ctx), ACTIVE)?.slot.conditions.includes(cond(m[1])))],
  [/^If you have a Stadium in play, this attack does (\d+) more damage\./, (m, p) => more(p, Number(m[1]), (ctx) => ctx.s.stadium?.owner === ctx.f.player)],
  [/^If your opponent has (\d+) or more Benched Pokémon, this attack does (\d+) more damage\./, (m, p) => more(p, Number(m[2]), (ctx) => opp(ctx).bench.length >= Number(m[1]))],
  [/^If this Pokémon has at least (\d+) extra Energy attached(?: to it)? \(in addition to this attack's cost\), this attack does (\d+) more damage\./, (m, p) =>
    more(p, Number(m[2]), (ctx) => {
      const t = self(ctx);
      const atk = t && pokemonOf(ctx.s, ctx.db, t.slot).attacks?.find((a) => ctx.f.program.endsWith(`|${a.name}`));
      return !!t && energyOn(ctx, t) >= (atk?.cost?.length ?? 0) + Number(m[1]);
    })],
  [/^If you have exactly (\d+) Prize cards? remaining, this attack does (\d+) more damage\./, (m, p) => more(p, Number(m[2]), (ctx) => me(ctx).prizes.length === Number(m[1]))],
  // damage rules
  [/^This attack's damage isn't affected by Weakness or Resistance\./, (_m, p) => (p.typeMods = false)],
  [/^This attack's damage isn't affected by Weakness, Resistance, or any other effects on your opponent's Active Pokémon\./, (_m, p) => ((p.typeMods = false), (p.modifiers = false))],
  [/^This attack's damage isn't affected by any effects on your opponent's Active Pokémon\./, (_m, p) => (p.modifiers = false)],
  [/^This attack does (\d+) damage to 1 of your opponent's Pokémon\./, (m, p) => ((p.target = 'chosenAny'), (p.amount = () => Number(m[1])))],
  [/^This attack does (\d+) damage to 1 of your opponent's Benched Pokémon\./, (m, p) => ((p.target = 'chosenBench'), (p.amount = () => Number(m[1])))],
  // lasting
  [/^During your next turn, this Pokémon can't attack\./, (_m, p) => p.post.push(lasting('cantAttack', 'myNextTurn', 'self'))],
  [/^During your next turn, this Pokémon can't use (.+?)\./, (m, p) => p.post.push(lasting(`cantUse:${m[1]}`, 'myNextTurn', 'self'))],
  [/^During your opponent's next turn, the Defending Pokémon can't retreat\./, (_m, p) => p.post.push(lasting('cantRetreat', 'oppNextTurn', 'defender'))],
  [/^During your opponent's next turn, the Defending Pokémon can't attack\./, (_m, p) => p.post.push(lasting('cantAttack', 'oppNextTurn', 'defender'))],
  [/^During your opponent's next turn, this Pokémon takes (\d+) less damage from attacks(?: \(after applying Weakness and Resistance\))?\./, (m, p) => p.post.push(lasting('reduce', 'oppNextTurn', 'self', Number(m[1])))],
  [/^During your opponent's next turn, prevent all damage (?:from and effects of attacks )?done to this Pokémon(?: by attacks)?\./, (_m, p) => p.post.push(lasting('protect', 'oppNextTurn', 'self'))],
  [/^During your opponent's next turn, attacks used by the Defending Pokémon do (\d+) less damage(?: \(before applying Weakness and Resistance\))?\./, (m, p) => p.post.push(lasting('weaken', 'oppNextTurn', 'defender', Number(m[1])))],
  [/^During your opponent's next turn, they can't play any Item cards from their hand\./, (_m, p) => p.post.push(lasting('noItems', 'oppNextTurn', 'opponent'))],
  // energy
  [new RegExp(`^Discard (an|a|\\d+|all) (?:(${TYPES}) )?Energy (?:cards? )?(?:from|attached to) this Pokémon\\.`), (m, p) => {
    const type = m[2];
    p.post.push(
      act((ctx) => {
        const list = selfEnergy(ctx, type ? (c) => !!c.provides?.some((x) => x === type || x === 'Any') : undefined);
        ctx.f.vars.lose = m[1] === 'all' ? list : list.slice(0, n(m[1]));
      }),
      discardEnergy('lose'),
    );
  }],
  [new RegExp(`^Attach (a|up to \\d+|\\d+) ([Bb]asic (?:(?:${TYPES}) )?Energy|(?:${TYPES}) Energy) cards? from your (discard pile|hand|deck) to (this Pokémon|1 of your (?:Benched )?Pokémon)\\.(?: Then, shuffle your deck\\.)?`), (m, p) => {
    const test = cardTest(m[2])!;
    const from = ({ 'discard pile': 'discard', hand: 'hand', deck: 'deck' } as const)[m[3] as 'hand' | 'deck' | 'discard pile'];
    const max = n(m[1].replace('up to ', ''));
    const bench = m[4].includes('Benched');
    p.post.push(
      chooseCards('e', matching((ctx) => me(ctx)[from], test), { title: `Attach ${m[2]}`, max, min: m[1].startsWith('up to') ? 0 : 1, seen: from === 'deck' ? deckOf : undefined }),
      m[4] === 'this Pokémon' ? attachCards('e', from, 'self') : chooseSpots('to', 'me', { title: 'Attach it to', filter: bench ? (_c, t) => t.spot !== ACTIVE : undefined }),
      ...(m[4] === 'this Pokémon' ? [] : [attachCards('e', from, 'to')]),
      ...(from === 'deck' ? [shuffleDeck] : []),
    );
  }],
  // healing and recoil
  [/^Heal (\d+) damage from this Pokémon\./, (m, p) => p.post.push(act((ctx) => selfSlot(ctx) && (selfSlot(ctx)!.damage = Math.max(0, selfSlot(ctx)!.damage - Number(m[1])))))],
  [/^Heal from this Pokémon the same amount of damage you did to your opponent's Active Pokémon\./, (_m, p) => p.post.push(act((ctx) => selfSlot(ctx) && (selfSlot(ctx)!.damage = Math.max(0, selfSlot(ctx)!.damage - ((ctx.f.vars.done as number) ?? 0)))))],
  [/^This Pokémon also does (\d+) damage to itself\./, (m, p) => p.post.push(act((ctx) => selfSlot(ctx) && (selfSlot(ctx)!.damage += Number(m[1]))))],
  // Bench damage
  [/^This attack also does (\d+) damage to (\d+|1) of your opponent's Benched Pokémon\./, (m, p) => {
    p.post.push(chooseSpots('b', 'opp', { title: `Do ${m[1]} damage to`, min: n(m[2]), max: n(m[2]), filter: (_c, t) => t.spot !== ACTIVE }), damageChosen('b', Number(m[1])));
  }],
  [/^This attack also does (\d+) damage to each of your opponent's Benched Pokémon\./, (m, p) => p.post.push(act((ctx) => opp(ctx).bench.forEach((_b, i) => damageTo(ctx, foe(ctx), i, Number(m[1])))))],
  [/^This attack also does (\d+) damage to each Benched Pokémon \(both yours and your opponent's\)\./, (m, p) =>
    p.post.push(act((ctx) => {
      opp(ctx).bench.forEach((_b, i) => damageTo(ctx, foe(ctx), i, Number(m[1])));
      me(ctx).bench.forEach((b) => (b.damage += Number(m[1])));
    }))],
  [/^This attack also does (\d+) damage to 1 of your Pokémon\./, (m, p) => p.post.push(chooseSpots('own', 'me', { title: `Do ${m[1]} damage to` }), act((ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'own')[0] ?? -2);
    if (t) t.slot.damage += Number(m[1]);
  }))],
  [/^This attack also does (\d+) damage to 1 of your Benched Pokémon\./, (m, p) => p.post.push(chooseSpots('own', 'me', { title: `Do ${m[1]} damage to`, filter: (_c, t) => t.spot !== ACTIVE }), act((ctx) => {
    const t = targetAt(ctx.s, ctx.f.player, picked(ctx, 'own')[0] ?? -2);
    if (t) t.slot.damage += Number(m[1]);
  }))],
  // damage counters
  [/^Put (\d+) damage counters? on your opponent's Active Pokémon\./, (m, p) => p.post.push(act((ctx) => putCounters(ctx, foe(ctx), ACTIVE, Number(m[1]))))],
  [/^Put (\d+) damage counters? on 1 of your opponent's (Benched )?Pokémon\./, (m, p) => p.post.push(
    chooseSpots('pc', 'opp', { title: `Put ${m[1]} damage counters on`, filter: m[2] ? (_c, t) => t.spot !== ACTIVE : undefined }),
    act((ctx) => putCounters(ctx, foe(ctx), picked(ctx, 'pc')[0] ?? -2, Number(m[1]))),
  )],
  // cards
  [/^Draw (a|\d+|\w+) cards?\./, (m, p) => p.post.push(drawCards(n(m[1])))],
  [/^Discard the top (\d+|a) cards? of your opponent's deck\./, (m, p) => p.post.push(act((ctx) => opp(ctx).discard.push(...opp(ctx).deck.splice(0, n(m[1])))))],
  [/^Discard the top (\d+|a) cards? of your deck\./, (m, p) => p.post.push(act((ctx) => me(ctx).discard.push(...me(ctx).deck.splice(0, n(m[1])))))],
  [new RegExp(`^(?:You may search|Search) your deck for (a|an|up to \\d+) ((?:[Bb]asic )?(?:(?:${TYPES}) )?Energy) cards? and attach (?:it|them) to this Pokémon\\. Then, shuffle your deck\\.`), (m, p) => {
    const test = cardTest(m[2]);
    if (!test) throw new Error('search');
    p.post.push(chooseCards('sa', matching(deckOf, test), { title: `Choose ${m[1]} ${m[2]}`, max: n(m[1].replace('up to ', '')), seen: deckOf }), attachCards('sa', 'deck', 'self'), shuffleDeck);
  }],
  [/^(?:You may search|Search) your deck for (a|an|up to \d+|\d+|any number of) (.+?) and put (?:it|them) (into your hand|onto your Bench)\. Then, shuffle your deck\./, (m, p) => {
    const test = cardTest(m[2].replace(/,? reveal (?:it|them),?$/, ''));
    if (!test) throw new Error('search');
    const max = m[1] === 'any number of' ? 60 : n(m[1].replace('up to ', ''));
    const bench = m[3] === 'onto your Bench';
    p.post.push(
      chooseCards('s', matching(deckOf, test), { title: `Choose ${m[1]} ${m[2]}`, max: bench ? (ctx) => Math.min(max, 5 - me(ctx).bench.length) : max, seen: deckOf }),
      moveCards('s', 'deck', bench ? 'bench' : 'hand'),
      shuffleDeck,
    );
  }],
  [/^Put up to (\d+) (.+?) from your discard pile into your hand\./, (m, p) => {
    const test = cardTest(m[2]);
    if (!test) throw new Error('recover');
    p.post.push(chooseCards('r', matching((ctx) => me(ctx).discard, test), { title: `Choose up to ${m[1]}`, max: Number(m[1]) }), moveCards('r', 'discard', 'hand'));
  }],
  [/^(?:You may search|Search) your deck for (a|an|up to \d+|\d+) (.+?), reveal (?:it|them), and put (?:it|them) into your hand\. Then, shuffle your deck\./, (m, p) => {
    const test = cardTest(m[2]);
    if (!test) throw new Error('search');
    p.post.push(chooseCards('s', matching(deckOf, test), { title: `Choose ${m[1]} ${m[2]}`, max: n(m[1].replace('up to ', '')), seen: deckOf }), moveCards('s', 'deck', 'hand'), shuffleDeck);
  }],
  [/^Put (a|an) (.+?) from your discard pile into your hand\./, (m, p) => {
    const test = cardTest(m[2]);
    if (!test) throw new Error('recover');
    p.post.push(chooseCards('r', matching((ctx) => me(ctx).discard, test), { title: `Choose ${m[1]} ${m[2]}` }), moveCards('r', 'discard', 'hand'));
  }],
  [/^Place (\d+) damage counters? on your opponent's Active Pokémon\./, (m, p) => p.post.push(act((ctx) => putCounters(ctx, foe(ctx), ACTIVE, Number(m[1]))))],
  [/^Place (\d+) damage counters? on 1 of your opponent's (Benched )?Pokémon\./, (m, p) => p.post.push(
    chooseSpots('pc', 'opp', { title: `Put ${m[1]} damage counters on`, filter: m[2] ? (_c, t) => t.spot !== ACTIVE : undefined }),
    act((ctx) => putCounters(ctx, foe(ctx), picked(ctx, 'pc')[0] ?? -2, Number(m[1]))),
  )],
  [/^Flip a coin\. If heads, discard an Energy from your opponent's Active Pokémon\./, (_m, p) => {
    p.pre.push(flipCoins('h', 1));
    p.post.push(
      when(
        (ctx) => heads(ctx, 'h') > 0 && (opp(ctx).active?.energy.length ?? 0) > 0,
        chooseCards('oe', (ctx) => opp(ctx).active?.energy ?? [], { title: 'Discard an Energy', min: 1 }),
        discardEnergy('oe'),
      ),
    );
  }],
  [/^Discard an Energy from your opponent's Active Pokémon\./, (_m, p) =>
    p.post.push(when((ctx) => (opp(ctx).active?.energy.length ?? 0) > 0, chooseCards('oe', (ctx) => opp(ctx).active?.energy ?? [], { title: 'Discard an Energy', min: 1 }), discardEnergy('oe')))],
  [/^(?:You may draw|Draw) cards until you have (\d+) cards in your hand\./, (m, p) => p.post.push(drawCards((ctx) => Math.max(0, Number(m[1]) - me(ctx).hand.length)))],
  [/^If heads, during your opponent's next turn, prevent all damage from and effects of attacks done to this Pokémon\./, (_m, p) =>
    p.post.push(when((ctx) => heads(ctx, 'c') > 0, lasting('protect', 'oppNextTurn', 'self')))],
  [/^This attack does (\d+) damage to (\d+) of your opponent's Pokémon\./, (m, p) => {
    p.amount = () => 0;
    p.post.push(chooseSpots('multi', 'opp', { title: `Do ${m[1]} damage to ${m[2]} Pokémon`, min: Number(m[2]), max: Number(m[2]) }), damageChosen('multi', Number(m[1])));
  }],
  [/^This attack's damage isn't affected by Weakness or Resistance, or by any effects on your opponent's Active Pokémon\./, (_m, p) => ((p.typeMods = false), (p.modifiers = false))],
  [/^If a Stadium is in play, this attack does (\d+) more damage\. Then, discard that Stadium\./, (m, p) => {
    more(p, Number(m[1]), (ctx) => !!ctx.s.stadium);
    p.post.push(act((ctx) => {
      const st = ctx.s.stadium;
      if (!st) return;
      ctx.s.players[st.owner].discard.push(st.uid);
      ctx.s.stadium = undefined;
    }));
  }],
  // older wordings
  [/^This attack does (\d+) (more )?damage times the amount of Energy attached to (both Active Pokémon|your opponent's Active Pokémon|this Pokémon)\./, (m, p, printed) => {
    const both = m[3] === 'both Active Pokémon';
    const theirs = m[3] !== 'this Pokémon';
    const k = (ctx: Ctx) =>
      (theirs ? energyOn(ctx, targetAt(ctx.s, foe(ctx), ACTIVE)) : 0) + (both || !theirs ? energyOn(ctx, targetAt(ctx.s, ctx.f.player, ACTIVE)) : 0);
    p.amount = m[2] ? (ctx) => printed + Number(m[1]) * k(ctx) : (ctx) => Number(m[1]) * k(ctx);
  }],
  [/^This (?:attack's )?damage isn't affected by Weakness or Resistance\./, (_m, p) => (p.typeMods = false)],
  [/^This attack's damage isn't affected by Weakness\./, (_m, p) => (p.noWeakness = true)],
  [/^This attack's damage isn't affected by Resistance\./, (_m, p) => (p.noResistance = true)],
  [/^(?:Put this Pokémon and all cards attached to it into your hand|Put this Pokémon and all attached cards into your hand)\./, (_m, p) => p.post.push(act((ctx) => scoopSelf(ctx, 'hand')))],
  [/^Shuffle this Pokémon and all (?:cards attached to it|attached cards) into your deck\./, (_m, p) => p.post.push(act((ctx) => scoopSelf(ctx, 'deck')))],
  [/^The Defending Pokémon can't retreat during your opponent's next turn\./, (_m, p) => p.post.push(lasting('cantRetreat', 'oppNextTurn', 'defender'))],
  [/^If your opponent's (?:Active )?Pokémon is Knocked Out by damage from this attack, take (\d+|1) more Prize cards?\./, (m, p) => p.pre.push(lasting('extraPrize', 'thisTurn', 'player', Number(m[1])))],
  [/^Discard the top card of your opponent's deck\./, (_m, p) => p.post.push(act((ctx) => opp(ctx).discard.push(...opp(ctx).deck.splice(0, 1))))],
  [/^Move an Energy from this Pokémon to 1 of your Benched Pokémon\./, (_m, p) =>
    p.post.push(
      when(
        (ctx) => selfEnergy(ctx).length > 0 && me(ctx).bench.length > 0,
        chooseCards('mv', (ctx) => selfEnergy(ctx), { title: 'Move an Energy', min: 1 }),
        chooseSpots('mvto', 'me', { title: 'To which Benched Pokémon', filter: (_c, t) => t.spot !== ACTIVE }),
        act((ctx) => {
          const [e] = picked(ctx, 'mv');
          const to = targetAt(ctx.s, ctx.f.player, picked(ctx, 'mvto')[0] ?? -9);
          const from = selfSlot(ctx);
          if (e === undefined || !to || !from) return;
          from.energy.splice(from.energy.indexOf(e), 1);
          to.slot.energy.push(e);
        }),
      ),
    )],
  [/^This Pokémon is now (Asleep|Confused|Paralyzed)\./, (m, p) => p.post.push(act((ctx) => selfSlot(ctx) && addCondition(selfSlot(ctx)!, cond(m[1]))))],
  [/^Your opponent's Active Pokémon is Knocked Out\./, (_m, p) => p.post.push(act((ctx) => {
    const t = targetAt(ctx.s, foe(ctx), ACTIVE);
    if (t) t.slot.damage = 9999;
  }))],
  [/^Put (\d+) damage counters on your opponent's (Benched )?Pokémon in any way you like\./, (m, p) => {
    for (let i = 1; i <= Number(m[1]); i++)
      p.post.push(
        chooseSpots(`dc${i}`, 'opp', { title: `Damage counter ${i} of ${m[1]}`, filter: m[2] ? (_c, t) => t.spot !== ACTIVE : undefined }),
        act((ctx) => putCounters(ctx, foe(ctx), picked(ctx, `dc${i}`)[0] ?? -9, 1)),
      );
  }],
  [/^This attack does (\d+) damage to each of your opponent's Pokémon\./, (m, p) => {
    p.amount = () => 0;
    p.post.push(act((ctx) => inPlay(ctx.s, foe(ctx)).forEach((x) => damageTo(ctx, foe(ctx), x.spot, Number(m[1])))));
  }],
  [/^Heal all damage from (\d+) of your Benched Pokémon\./, (m, p) =>
    p.post.push(
      chooseSpots('hb', 'me', { title: `Heal ${m[1]} Benched Pokémon`, min: 0, max: Number(m[1]), filter: (_c, t) => t.spot !== ACTIVE && t.slot.damage > 0 }),
      act((ctx) => picked(ctx, 'hb').forEach((spot) => {
        const t = targetAt(ctx.s, ctx.f.player, spot);
        if (t) t.slot.damage = 0;
      })),
    )],
  [/^You may discard a Stadium in play\./, (_m, p) =>
    p.post.push(when((ctx) => !!ctx.s.stadium, may('ds', 'Discard the Stadium in play?')), when((ctx) => yes(ctx, 'ds'), act((ctx) => {
      const st = ctx.s.stadium;
      if (!st) return;
      ctx.s.players[st.owner].discard.push(st.uid);
      ctx.s.stadium = undefined;
    })))],
  [/^If your opponent has (\d+) or fewer Prize cards remaining, this attack does (\d+) more damage\./, (m, p) => more(p, Number(m[2]), (ctx) => opp(ctx).prizes.length <= Number(m[1]))],
  [/^If any of your Pokémon were Knocked Out (?:by damage from an attack )?(?:from your opponent's Pokémon )?during (?:your opponent's|their) last turn, this attack does (\d+) more damage\./, (m, p) =>
    more(p, Number(m[1]), (ctx) => me(ctx).lastKo === ctx.s.turn - 1)],
  [/^Discard a card from your hand\. If you do, draw (\d+) cards\./, (m, p) =>
    p.post.push(
      when((ctx) => me(ctx).hand.length > 0, chooseCards('dh', (ctx) => me(ctx).hand, { title: 'Discard a card', min: 1 }), moveCards('dh', 'hand', 'discard'), drawCards(Number(m[1]))),
    )],
  [/^Discard your hand\./, (_m, p) => p.post.push(act((ctx) => {
    me(ctx).discard.push(...me(ctx).hand);
    me(ctx).hand = [];
  }))],
  [/^If you don't have (.+?) on your Bench, this attack does nothing\./, (m, p) => p.pre.push(stopIf((ctx) => !me(ctx).bench.some((b) => pokemonOf(ctx.s, ctx.db, b).name === m[1])))],
  // switching
  [/^Switch this Pokémon with 1 of your Benched Pokémon\./, (_m, p) => p.post.push(...switchSteps())],
  [/^You may switch this Pokémon with 1 of your Benched Pokémon\./, (_m, p) =>
    p.post.push(when((ctx) => me(ctx).bench.length > 0, may('sw', 'Switch with a Benched Pokémon?')), when((ctx) => yes(ctx, 'sw'), ...switchSteps()))],
  [/^Switch out your opponent's Active Pokémon to the Bench\./, (_m, p) => p.post.push(...forceSwitchSteps())],
  [/^Switch in 1 of your opponent's Benched Pokémon to the Active Spot\./, (_m, p) =>
    p.pre.push(chooseSpots('g', 'opp', { title: 'Switch in', filter: (_c, t) => t.spot !== ACTIVE }), gust('g'))],
];

/** Put the attacking Pokémon and everything attached into the hand or the deck */
function scoopSelf(ctx: Ctx, to: 'hand' | 'deck') {
  const spot = ctx.f.spot;
  const p = me(ctx);
  const slot = spot === undefined ? undefined : spot === ACTIVE ? p.active : p.bench[spot];
  if (!slot || spot === undefined) return;
  const cards = [...slot.stack, ...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : [])];
  if (spot === ACTIVE) p.active = undefined;
  else p.bench.splice(spot, 1);
  if (to === 'hand') p.hand.push(...cards);
  else {
    p.deck.push(...cards);
    shuffle(ctx.s, p.deck);
  }
}

function more(p: Plan, extra: number, test: (ctx: Ctx) => boolean) {
  const base = p.amount;
  p.amount = (ctx) => base(ctx) + (test(ctx) ? extra : 0);
}

/** A program for an attack's text, or undefined when some sentence isn't understood */
export function compileAttack(text: string | undefined, printed: string | undefined): Step[] | undefined {
  const base = baseDamage(printed);
  const plan: Plan = { pre: [], amount: () => base, typeMods: true, modifiers: true, post: [] };
  let rest = normalize(text ?? '');
  try {
    while (rest) {
      const rule = RULES.find(([re]) => re.test(rest));
      if (!rule) return undefined;
      const m = rule[0].exec(rest)!;
      rule[1](m, plan, base);
      rest = rest.slice(m[0].length).trim();
    }
  } catch {
    return undefined;
  }
  const hit: Step = (ctx) => {
    const amount = plan.amount(ctx);
    if (plan.target) return 'next';
    if (amount > 0) {
      const done = damageTo(ctx, foe(ctx), ACTIVE, amount, { typeMods: plan.typeMods, modifiers: plan.modifiers, noWeakness: plan.noWeakness, noResistance: plan.noResistance });
      ctx.f.vars.done = done;
      log(ctx.s, `It did ${done} damage.`, ctx.f.player);
    }
    return 'next';
  };
  const chosen: Step[] = plan.target
    ? [
        chooseSpots('dt', 'opp', { title: `Do ${base || ''} damage to`, filter: plan.target === 'chosenBench' ? (_c, t) => t.spot !== ACTIVE : undefined }),
        damageChosen('dt', (ctx) => plan.amount(ctx)),
      ]
    : [];
  return [...plan.pre, hit, ...chosen, ...plan.post];
}

/** Whether an attack is understood: no text, or text the compiler can read */
export const understood = (text: string | undefined) => !text?.trim() || !!compileAttack(text, '0');
