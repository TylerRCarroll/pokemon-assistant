// The rules of a Pokémon TCG game: setup, turns, attacks, knockouts, Special Conditions and winning.
// newGame() deals; legalActions() lists what the player to act may do; apply() does one action, changing the state.
import './effects/trainers';
import './effects/pokemon';
import './effects/energy';
import './effects/extras';
import './effects/older';
import './effects/older2';
import './effects/older3';
import './effects/older4';
import './effects/more';
import { cardOf, isBasicPokemon, pays, pokemonOf, retreatEnergy, top } from './cards';
import { abilityOff, benchMax, benchRoom, costOf, frozen, maxHp, noConditions, providesOf, retreatCostOf, sources, targetAt, toolsOff, unitsOf } from './mods';
import { effectsOf, programName, register, type AbilityEffect, type Step } from './effects/registry';
import { answered, chooseOption, may, picked, printedDamage, when, yes } from './effects/ops';
import { enqueue, played } from './triggers';
import { compileAttack } from './effects/compile';
import { prepareCard } from './effects/compileCard';
import { flip, shuffle } from './rng';
import {
  benchFromHand,
  draw,
  hasBasic,
  inPlay,
  log,
  nameOf,
  newSlot,
  other,
  removeFrom,
  removeSlot,
  slotAt,
  slotCards,
  switchActive,
} from './zones';
import { ACTIVE } from './types';
import type { Action, Db, Frame, GameRecord, GameState, Player, PlayerState, Prompt, Spot, Uid } from './types';

/** A game that runs this long is called a draw (no real game gets close; it guards against loops) */
const TURN_LIMIT = 120;

const emptyPlayer = (): PlayerState => ({ deck: [], hand: [], discard: [], prizes: [], lostZone: [], bench: [], mulligans: 0, ready: false });
const freshFlags = () => ({ energy: false, supporter: false, retreated: false, stadium: false, used: [] as string[] });

/** Shuffle, draw 7 (mulliganing until there's a Basic) and decide who goes first. Players then place Pokémon. */
export function newGame(db: Db, record: Omit<GameRecord, 'actions'>): GameState {
  const s: GameState = {
    cards: [],
    players: [emptyPlayer(), emptyPlayer()],
    turn: 0,
    current: 0,
    first: 0,
    phase: 'setup',
    flags: freshFlags(),
    lasting: [],
    rng: record.seed | 0,
    log: [],
  };
  // cards whose text the compiler can read get their effects now
  for (const deck of record.decks) for (const id of new Set(deck.cards)) if (db[id]) prepareCard(db[id]);
  record.decks.forEach((deck, i) => {
    const p = s.players[i];
    for (const id of deck.cards) {
      if (!db[id]) throw new Error(`${deck.name}: card ${id} isn't in the simulator's card list`);
      p.deck.push(s.cards.push(id) - 1);
    }
    if (!hasBasic(s, db, p.deck)) throw new Error(`${deck.name} has no Basic Pokémon, so it can't start a game`);
    shuffle(s, p.deck);
    draw(s, i as Player, 7);
    while (!hasBasic(s, db, p.hand)) {
      p.mulligans++;
      p.deck.push(...p.hand);
      p.hand = [];
      shuffle(s, p.deck);
      draw(s, i as Player, 7);
    }
    if (p.mulligans) log(s, `${deck.name} took ${p.mulligans} mulligan${p.mulligans === 1 ? '' : 's'}.`, i as Player);
  });
  s.first = record.first ?? (flip(s) ? 0 : 1);
  s.current = s.first;
  return s;
}

/** Who has to act next */
export function toAct(s: GameState): Player | undefined {
  if (s.phase === 'over') return undefined;
  if (s.pending) return s.pending.player;
  if (s.phase === 'setup') return s.players[0].ready ? 1 : 0;
  return s.current;
}

// ---------------------------------------------------------------------------------------------------------------
// What can be done

/** Can the current player attack this turn at all (the player going first can't on their first turn) */
const attackTurn = (s: GameState) => s.turn > 1;

export function canAttack(s: GameState, db: Db, index: number, from?: Spot): boolean {
  const p = s.players[s.current];
  const slot = p.active;
  if (!slot || !attackTurn(s)) return false;
  if (slot.conditions.includes('asleep') || slot.conditions.includes('paralyzed')) return false;
  if (s.lasting.some((l) => l.kind === 'cantAttack' && l.player === s.current && l.target === slot.stack[0])) return false;
  const owner = from === undefined ? slot : p.bench[from];
  if (!owner) return false;
  const attack = pokemonOf(s, db, owner).attacks?.[index];
  if (from !== undefined && !(attack && copies(s, db) && pays(unitsOf(s, db, { slot, owner: s.current, spot: ACTIVE }), attack.cost ?? []))) return false;
  if (from !== undefined) return true;
  if (attack && s.lasting.some((l) => l.kind === `cantUse:${attack.name}` && l.player === s.current && l.target === slot.stack[0])) return false;
  if (attack && oncePerGame(attack.name, attack.effect) && s.players[s.current].once?.includes(oncePerGame(attack.name, attack.effect)!)) return false;
  const t = { slot, owner: s.current, spot: ACTIVE };
  return !!attack && pays(unitsOf(s, db, t), costOf(s, db, t, attack.name));
}

/** The Active Pokémon can use its Benched Pokémon's attacks (Mew ex's Memory Helix) */
function copies(s: GameState, db: Db): boolean {
  const slot = s.players[s.current].active;
  if (!slot || pokemonOf(s, db, slot).name !== 'Mew ex') return false;
  return !abilityOff(s, db, { slot, owner: s.current, spot: ACTIVE }, 'Memory Helix');
}

export function canPlayTrainer(s: GameState, db: Db, uid: Uid, spot?: Spot): boolean {
  const c = cardOf(s, db, uid);
  const effects = effectsOf(c.name)?.trainer;
  if (c.category !== 'Trainer') return false;
  // tools need no program to be played; everything else does
  if (!effects && c.trainerType !== 'Tool') return false;
  if (c.trainerType === 'Supporter' && (s.flags.supporter || (s.turn === 1 && !effects?.firstTurn))) return false;
  if (sources(s, db).some((src) => src.passive.blockTrainer?.({ s, db, src }, s.current, uid))) return false;
  if (c.trainerType === 'Item' && s.lasting.some((l) => l.kind === 'noItems' && l.player === s.current)) return false;
  if (s.lasting.some((l) => l.player === s.current && (l.kind === 'noTrainers' || (l.kind === 'noStadiums' && c.trainerType === 'Stadium')))) return false;
  if (c.trainerType === 'Stadium') {
    if (s.flags.stadium) return false;
    if (s.stadium && cardOf(s, db, s.stadium.uid).name === c.name) return false;
  }
  if (c.trainerType === 'Tool') {
    const slot = spot === undefined ? undefined : slotAt(s, s.current, spot);
    if (!slot || slot.tool !== undefined) return false;
  }
  return effects?.canPlay?.(s, db, s.current, uid) ?? true;
}

function canEvolve(s: GameState, db: Db, uid: Uid, spot: Spot): boolean {
  const slot = slotAt(s, s.current, spot);
  const c = cardOf(s, db, uid);
  // nobody evolves on their first turn, or a Pokémon that came into play (or evolved) this turn, unless a card allows it
  if (!slot || s.turn <= 2 || !c.evolvesFrom || pokemonOf(s, db, slot).name !== c.evolvesFrom) return false;
  if (slot.since < s.turn) return true;
  const t = { slot, owner: s.current, spot };
  return sources(s, db).some((src) => src.passive.evolveNow?.({ s, db, src }, t, uid));
}

/**
 * Every action the player to act may take. Copies of the same card are offered once, and retreating offers
 * the Energy to discard picked by retreatEnergy, so the list stays short enough to search.
 */
export function legalActions(s: GameState, db: Db): Action[] {
  return frozen(s, () => listActions(s, db));
}

function listActions(s: GameState, db: Db): Action[] {
  if (s.phase === 'over') return [];
  if (s.pending) return promptActions(s, db, s.pending);
  if (s.phase === 'setup') return setupActions(s, db);
  const me = s.current;
  const p = s.players[me];
  const out: Action[] = [];
  // Festival Lead's second attack: only attacking again or ending the turn
  if (s.flags.again) {
    (p.active ? (pokemonOf(s, db, p.active).attacks ?? []) : []).forEach((_, index) => canAttack(s, db, index) && out.push({ type: 'attack', index }));
    return [...out, { type: 'end' }];
  }
  const seen = new Set<string>();
  const once = (key: string, a: Action) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push(a);
  };
  const spots = inPlay(s, me).map((x) => x.spot);
  for (const uid of p.hand) {
    const c = cardOf(s, db, uid);
    if (c.category === 'Pokemon') {
      // Bell of Silence: no Pokémon with an Ability from the hand this turn
      if (c.abilities?.length && s.lasting.some((l) => l.kind === 'noAbilityPokemon' && l.player === me)) continue;
      if (isBasicPokemon(c) && benchRoom(s, db, me) > 0) once(`bench ${c.id}`, { type: 'bench', card: uid });
      for (const spot of spots) if (canEvolve(s, db, uid, spot)) once(`evolve ${c.id} ${spot}`, { type: 'evolve', card: uid, spot });
    } else if (c.category === 'Energy') {
      const blocked = !c.basicEnergy && s.lasting.some((l) => l.kind === 'noSpecialEnergy' && l.player === me);
      if (!s.flags.energy && !blocked) for (const spot of spots) once(`attach ${c.id} ${spot}`, { type: 'attach', card: uid, spot });
    } else if (c.trainerType === 'Tool') {
      for (const spot of spots) if (canPlayTrainer(s, db, uid, spot)) once(`tool ${c.id} ${spot}`, { type: 'trainer', card: uid, spot });
    } else if (canPlayTrainer(s, db, uid)) once(`trainer ${c.id}`, { type: 'trainer', card: uid });
  }
  for (const [zone, cards] of [['hand', p.hand], ['discard', p.discard]] as const) {
    for (const uid of cards) {
      const c = cardOf(s, db, uid);
      if (c.category !== 'Pokemon' || seen.has(`${zone} ${c.id}`)) continue;
      const fx = effectsOf(c.name)?.abilities ?? {};
      for (const a of c.abilities ?? []) {
        const e = fx[a.name];
        const allowed = zone === 'hand' ? e?.fromHand : e?.fromDiscard;
        if (!allowed || (e!.oncePerName && s.flags.used.includes(`name:${a.name}`)) || s.flags.used.includes(`${uid}:zone`) || abilitiesHexed(s)) continue;
        if (allowed(s, db, me, uid)) once(`${zone} ${c.id}`, zone === 'hand' ? { type: 'handAbility', card: uid } : { type: 'handAbility', card: uid, zone });
      }
    }
  }
  if (s.stadium && !s.flags.used.includes('stadium')) {
    const use = effectsOf(cardOf(s, db, s.stadium.uid).name)?.stadium;
    if (use && (use.canUse?.(s, db, me) ?? true)) out.push({ type: 'stadium' });
  }
  for (const { slot, spot } of inPlay(s, me)) {
    const abilities = effectsOf(pokemonOf(s, db, slot).name)?.abilities ?? {};
    (pokemonOf(s, db, slot).abilities ?? []).forEach((a, index) => {
      if (!abilities[a.name]?.when && canUseAbility(s, db, spot, index, abilities[a.name])) out.push({ type: 'ability', spot, index });
    });
    // an Ability the Tool gives (Forest Seal Stone)
    if (slot.tool !== undefined && !toolsOff(s, db, { slot, owner: me, spot })) {
      const granted = Object.values(effectsOf(cardOf(s, db, slot.tool).name)?.abilities ?? {})[0];
      if (granted && canUseAbility(s, db, spot, -1, granted)) out.push({ type: 'ability', spot, index: -1 });
    }
  }
  if (p.active && !s.flags.retreated && p.bench.length && canRetreat(s, me, db)) {
    const t = { slot: p.active, owner: me, spot: ACTIVE };
    const energy = retreatEnergy(s, db, p.active, retreatCost(s, db, me), (e) => providesOf(s, db, t, e).length);
    if (energy) p.bench.forEach((_, to) => out.push({ type: 'retreat', to, energy }));
  }
  (p.active ? (pokemonOf(s, db, p.active).attacks ?? []) : []).forEach((_, index) => {
    if (canAttack(s, db, index)) out.push({ type: 'attack', index });
  });
  if (copies(s, db))
    p.bench.forEach((b, from) => (pokemonOf(s, db, b).attacks ?? []).forEach((_, index) => canAttack(s, db, index, from) && out.push({ type: 'attack', index, from })));
  out.push({ type: 'end' });
  return out;
}

/** "You can't use more than 1 GX attack / VSTAR Power in a game": which limit an attack or Ability falls under */
export function oncePerGame(name: string, text = ''): 'GX' | 'VSTAR' | undefined {
  if (/ GX$/.test(name) || /GX attack in a game/.test(text)) return 'GX';
  if (/VSTAR Power in a game/.test(text)) return 'VSTAR';
  return undefined;
}

/** An Ability on a Pokémon, or (index -1) one its Tool gives it (Forest Seal Stone's VSTAR Power) */
function abilityAt(s: GameState, db: Db, spot: Spot, index: number): { name: string; text: string; card: string; source: Uid } | undefined {
  const slot = slotAt(s, s.current, spot);
  if (!slot) return undefined;
  if (index === -1) {
    if (slot.tool === undefined) return undefined;
    const tool = cardOf(s, db, slot.tool);
    const [name] = Object.keys(effectsOf(tool.name)?.abilities ?? {});
    return name ? { name, text: tool.effect ?? '', card: tool.name, source: slot.tool } : undefined;
  }
  const a = pokemonOf(s, db, slot).abilities?.[index];
  return a && { name: a.name, text: a.effect, card: pokemonOf(s, db, slot).name, source: top(slot) };
}

function canUseAbility(s: GameState, db: Db, spot: Spot, index: number, effect?: AbilityEffect): boolean {
  if (!effect) return false;
  const slot = slotAt(s, s.current, spot);
  if (!slot) return false;
  if (effect.once !== false && s.flags.used.includes(`${top(slot)}:${index}`)) return false;
  const which = abilityAt(s, db, spot, index);
  const limit = which && oncePerGame(which.name, which.text);
  if (limit && s.players[s.current].once?.includes(limit)) return false;
  if (index === -1) return effect.canUse?.(s, db, s.current, spot) ?? true;
  const name = pokemonOf(s, db, slot).abilities?.[index]?.name ?? '';
  if (effect.oncePerName && s.flags.used.includes(`name:${name}`)) return false;
  if (abilityOff(s, db, { slot, owner: s.current, spot }, name)) return false;
  return effect.canUse?.(s, db, s.current, spot) ?? true;
}

const abilitiesHexed = (s: GameState) => s.lasting.some((l) => l.kind === 'noAbilities');

function canRetreat(s: GameState, player: Player, db?: Db): boolean {
  const slot = s.players[player].active;
  if (!slot) return false;
  // Escape Board lets a Pokémon retreat even while Asleep or Paralyzed
  const board = db && slot.tool !== undefined && cardOf(s, db, slot.tool).name === 'Escape Board';
  if (!board && slot.conditions.some((c) => c === 'asleep' || c === 'paralyzed')) return false;
  return !s.lasting.some((l) => l.kind === 'cantRetreat' && l.player === player && l.target === slot.stack[0]);
}
const abilityOf = (name: string, ability: string) => effectsOf(name)?.abilities?.[ability];

export function retreatCost(s: GameState, db: Db, player: Player): number {
  const t = targetAt(s, player, ACTIVE);
  return t ? retreatCostOf(s, db, t) : 0;
}

function setupActions(s: GameState, db: Db): Action[] {
  const player = toAct(s) as Player;
  const hand = s.players[player].hand;
  const basics = hand.filter((u) => isBasicPokemon(cardOf(s, db, u)));
  const out: Action[] = [];
  const seen = new Set<string>();
  for (const active of basics) {
    if (seen.has(s.cards[active])) continue;
    seen.add(s.cards[active]);
    // the simple opening: everything else onto the Bench (a player choosing by hand can hold some back)
    out.push({ type: 'setup', player, active, bench: basics.filter((u) => u !== active).slice(0, 5) });
  }
  return out;
}

/** Answers to a prompt. Copies of a card count once, and big choices are capped, to keep the list searchable */
function promptActions(s: GameState, db: Db, q: Prompt): Action[] {
  if (q.kind === 'promote') return s.players[q.player].bench.map((_, to) => ({ type: 'promote', player: q.player, to }));
  if (q.from === 'options') return q.options.map((o) => ({ type: 'choose', player: q.player, picks: [o] }));
  const groups = new Map<string, number[]>();
  for (const o of q.options) {
    const key = q.from === 'cards' ? s.cards[o] : String(o);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const lists = [...groups.values()];
  const out: number[][] = [];
  const walk = (i: number, picked: number[]) => {
    if (out.length >= 80) return;
    if (i === lists.length) {
      if (picked.length >= q.min) out.push(picked);
      return;
    }
    // take 0..n copies from this group, most first
    for (let k = Math.min(lists[i].length, q.max - picked.length); k >= 0; k--) walk(i + 1, [...picked, ...lists[i].slice(0, k)]);
  };
  walk(0, []);
  void db;
  return out.map((picks) => ({ type: 'choose', player: q.player, picks }));
}

// ---------------------------------------------------------------------------------------------------------------
// Doing it

const illegal = (why: string): never => {
  throw new Error(`Illegal action: ${why}`);
};

/** Do one action. Changes `s`; clone it first to keep the old state. Throws on an action the rules don't allow. */
export function apply(s: GameState, db: Db, a: Action): void {
  if (s.phase === 'over') illegal('the game is over');
  if (a.type === 'setup') return setup(s, db, a);
  if (a.type === 'promote') return promote(s, db, a.player, a.to);
  if (a.type === 'choose') return choose(s, db, a.player, a.picks);
  if (s.pending) illegal('a choice has to be made first');
  if (s.phase !== 'play') illegal('the game hasn’t started');
  const me = s.current;
  const p = s.players[me];
  switch (a.type) {
    case 'bench': {
      const c = cardOf(s, db, a.card);
      if (!p.hand.includes(a.card) || !isBasicPokemon(c) || benchRoom(s, db, me) <= 0) illegal(`can't bench ${c.name}`);
      benchFromHand(s, me, a.card);
      log(s, `Put ${c.name} on the Bench.`, me);
      return benched(s, db, me, p.bench.length - 1);
    }
    case 'evolve': {
      if (!p.hand.includes(a.card) || !canEvolve(s, db, a.card, a.spot)) illegal(`can't evolve into ${nameOf(s, db, a.card)}`);
      const slot = slotAt(s, me, a.spot)!;
      const from = pokemonOf(s, db, slot).name;
      removeFrom(p.hand, a.card);
      slot.stack.push(a.card);
      slot.conditions = [];
      slot.since = s.turn;
      slot.evolved = s.turn;
      log(s, `Evolved ${from} into ${nameOf(s, db, a.card)}.`, me);
      played(s, db, me, a.spot, 'evolved');
      return advance(s, db);
    }
    case 'attach': {
      const slot = slotAt(s, me, a.spot);
      if (s.flags.energy || !slot || !p.hand.includes(a.card) || cardOf(s, db, a.card).category !== 'Energy') illegal("can't attach that Energy");
      removeFrom(p.hand, a.card);
      slot!.energy.push(a.card);
      s.flags.energy = true;
      log(s, `Attached ${nameOf(s, db, a.card)} to ${pokemonOf(s, db, slot!).name}.`, me);
      const name = nameOf(s, db, a.card);
      if (effectsOf(name)?.attach?.length) run(s, db, { program: programName('attach', name), pc: 0, player: me, source: a.card, spot: a.spot, vars: {} });
      return;
    }
    case 'trainer':
      return playTrainer(s, db, a.card, a.spot);
    case 'retreat':
      return retreat(s, db, a.to, a.energy);
    case 'ability':
      return activateAbility(s, db, a.spot, a.index);
    case 'attack':
      return attack(s, db, a.index, a.from);
    case 'handAbility':
      return handAbility(s, db, a.card, a.zone);
    case 'stadium':
      return stadiumAction(s, db);
    case 'end':
      log(s, 'Ended their turn.', me);
      return endTurn(s, db);
  }
}

/** A Pokémon was played from the hand onto the Bench: mark it (for "when you play this Pokémon" Abilities) and tell the passives */
function benched(s: GameState, db: Db, player: Player, index: number): void {
  const slot = s.players[player].bench[index];
  slot.played = s.turn;
  const t = { slot, owner: player, spot: index };
  for (const src of sources(s, db)) src.passive.benched?.({ s, db, src }, t);
  played(s, db, player, index, 'benched');
  knockouts(s, db);
  advance(s, db);
}

function setup(s: GameState, db: Db, a: Extract<Action, { type: 'setup' }>): void {
  const p = s.players[a.player];
  if (s.phase !== 'setup' || p.ready) illegal('setup is over');
  const all = [a.active, ...a.bench];
  if (new Set(all).size !== all.length || a.bench.length > 5) illegal('bad opening Pokémon');
  for (const u of all) if (!p.hand.includes(u) || !isBasicPokemon(cardOf(s, db, u))) illegal('opening Pokémon must be Basic Pokémon from the hand');
  removeFrom(p.hand, a.active);
  p.active = newSlot(a.active, 0);
  for (const u of a.bench) benchFromHand(s, a.player, u);
  p.ready = true;
  if (!s.players.every((x) => x.ready)) return;
  // both placed: Prize cards, then extra cards for the other player's mulligans
  for (const pl of [0, 1] as Player[]) {
    const ps = s.players[pl];
    ps.prizes = ps.deck.splice(0, 6);
    for (const x of ps.active ? [ps.active, ...ps.bench] : ps.bench) x.since = 0;
  }
  // each player may draw a card for each of the opponent's mulligans: asked once play starts
  for (const pl of [s.first, other(s.first)]) {
    const extra = Math.min(s.players[other(pl)].mulligans, s.players[pl].deck.length);
    if (extra) enqueue(s, { program: programName('trigger', RULES, 'mulligan'), pc: 0, player: pl, source: -1, vars: { extra } });
  }
  s.phase = 'play';
  s.turn = 1;
  startTurn(s, db, s.first);
  advance(s, db);
}

/** Programs for rules that ask a question, run like card effects */
const RULES = '(rules)';
register(RULES, {
  triggers: {
    mulligan: [
      chooseOption('n', "Draw extra cards for your opponent's mulligans?", ['Draw none', 'Draw 1', 'Draw 2', 'Draw 3', 'Draw 4', 'Draw 5', 'Draw 6', 'Draw 7', 'Draw 8'], (ctx, i) => i <= (ctx.f.vars.extra as number)),
      (ctx) => {
        const n = picked(ctx, 'n')[0] ?? 0;
        if (n) log(ctx.s, `Drew ${draw(ctx.s, ctx.f.player, n)} extra for the opponent's mulligans.`, ctx.f.player);
        return 'next';
      },
    ],
  },
});

function startTurn(s: GameState, db: Db, player: Player): void {
  s.current = player;
  s.flags = freshFlags();
  s.lasting = s.lasting.filter((l) => l.until >= s.turn);
  if (s.turn > TURN_LIMIT) return over(s, 'draw', 'The game ran too long.');
  if (!draw(s, player, 1)) return over(s, other(player), 'Their opponent had no cards left to draw.');
  log(s, 'Drew a card.', player);
  void db;
}

function over(s: GameState, winner: Player | 'draw', reason: string): void {
  discardSupporter(s);
  s.phase = 'over';
  s.winner = winner;
  s.reason = reason;
  s.pending = undefined;
  log(s, reason);
}

/** The turn's Supporter leaves play */
function discardSupporter(s: GameState): void {
  if (s.flags.supporterCard === undefined) return;
  s.players[s.current].discard.push(s.flags.supporterCard);
  s.flags.supporterCard = undefined;
}

function endTurn(s: GameState, db: Db): void {
  s.next = 'checkup';
  advance(s, db);
}

/** Move the game along until someone has to act: checkup, knockouts, the next turn */
function advance(s: GameState, db: Db): void {
  while (s.phase === 'play' && !s.pending) {
    // triggered effects first, before the turn moves on
    if (s.queue?.length) {
      const [f, ...rest] = s.queue;
      s.queue = rest.length ? rest : undefined;
      run(s, db, f);
      continue;
    }
    if (s.next === 'checkup') {
      // the turn is over however it ended (attacking, or choosing to): its Supporter leaves play, end-of-turn effects
      discardSupporter(s);
      for (const src of sources(s, db)) if (src.owner === s.current) src.passive.endTurn?.({ s, db, src });
      s.next = 'turn';
      checkup(s, db);
      knockouts(s, db);
    } else if (s.next === 'turn') {
      s.next = undefined;
      s.turn++;
      startTurn(s, db, other(s.current));
      return;
    } else return;
  }
}

/** Between turns: Poison and Burn damage, waking up, Paralysis wearing off */
function checkup(s: GameState, db: Db): void {
  for (const src of sources(s, db)) src.passive.checkup?.({ s, db, src });
  for (const pl of [s.current, other(s.current)]) {
    const slot = s.players[pl].active;
    if (!slot) continue;
    if (noConditions(s, db, { slot, owner: pl, spot: ACTIVE })) slot.conditions = [];
    const name = pokemonOf(s, db, slot).name;
    if (slot.conditions.includes('poisoned')) slot.damage += 10;
    if (slot.conditions.includes('burned')) {
      slot.damage += 20;
      if (flip(s)) slot.conditions = slot.conditions.filter((c) => c !== 'burned');
    }
    if (slot.conditions.includes('asleep') && flip(s)) {
      slot.conditions = slot.conditions.filter((c) => c !== 'asleep');
      log(s, `${name} woke up.`, pl);
    }
    // Paralysis lasts through its owner's next turn
    if (slot.conditions.includes('paralyzed') && pl === s.current) slot.conditions = slot.conditions.filter((c) => c !== 'paralyzed');
  }
}

/** Knock out every Pokémon with damage up to its HP, hand out Prize cards, check for a winner, ask for promotions */
function knockouts(s: GameState, db: Db, byAttack = false): void {
  for (const pl of [s.current, other(s.current)]) {
    for (const { slot, spot } of inPlay(s, pl).reverse()) {
      const card = pokemonOf(s, db, slot);
      const t = { slot, owner: pl, spot };
      const hp = maxHp(s, db, t);
      if (slot.damage < hp) continue;
      if (byAttack && pl !== s.current && sources(s, db).some((src) => src.passive.survive?.({ s, db, src }, t))) {
        slot.damage = hp - 10;
        log(s, `${card.name} hung on with 10 HP.`, pl);
        continue;
      }
      let prizes = card.prizes ?? 1;
      for (const src of sources(s, db)) prizes += src.passive.prizes?.({ s, db, src }, t) ?? 0;
      if (s.current !== pl) for (const l of s.lasting) if (l.kind === 'extraPrize' && l.player === s.current && spot === ACTIVE) prizes += l.amount ?? 1;
      for (const src of sources(s, db)) if (src.slot === slot) src.passive.ko?.({ s, db, src }, t, byAttack && pl !== s.current);
      removeSlot(s, pl, spot);
      // a KO effect may have taken the Pokémon elsewhere already (Splash Energy)
      if (!slot.stack.length) continue;
      if (s.stadium && cardOf(s, db, s.stadium.uid).name === 'Lost City') {
        // the Pokémon goes to the Lost Zone; what was attached is discarded
        s.players[pl].lostZone.push(...slot.stack);
        s.players[pl].discard.push(...slot.energy, ...(slot.tool !== undefined ? [slot.tool] : []));
      } else s.players[pl].discard.push(...slotCards(slot));
      s.players[pl].lastKo = s.turn;
      const taker = s.players[other(pl)];
      const n = Math.min(Math.max(0, prizes), taker.prizes.length);
      taker.hand.push(...taker.prizes.splice(0, n));
      log(s, `${card.name} was Knocked Out. Their opponent took ${n} Prize card${n === 1 ? '' : 's'}.`, pl);
    }
  }
  // a Bench over its limit (Area Zero Underdepths gone) discards down to it, last-benched first
  for (const pl of [0, 1] as Player[]) {
    const p = s.players[pl];
    while (p.bench.length > benchMax(s, db, pl)) p.discard.push(...slotCards(p.bench.pop()!));
  }
  const wins = ([0, 1] as Player[]).filter((pl) => s.players[pl].prizes.length === 0 || inPlay(s, other(pl)).length === 0);
  if (wins.length === 2) return over(s, 'draw', 'Both players won at once.');
  if (wins.length === 1) {
    const w = wins[0];
    return over(s, w, s.players[w].prizes.length === 0 ? 'Took all their Prize cards.' : 'Their opponent had no Pokémon left in play.');
  }
  // the player whose turn it isn't promotes first
  for (const pl of [other(s.current), s.current]) {
    const p = s.players[pl];
    if (!p.active && p.bench.length) {
      s.pending = { kind: 'promote', player: pl };
      return;
    }
  }
}

function promote(s: GameState, db: Db, player: Player, to: number): void {
  const q = s.pending;
  const p = s.players[player];
  if (q?.kind !== 'promote' || q.player !== player || !p.bench[to]) illegal('no Pokémon to promote there');
  p.active = p.bench.splice(to, 1)[0];
  p.active.movedUp = s.turn;
  s.pending = undefined;
  log(s, `${pokemonOf(s, db, p.active).name} became the Active Pokémon.`, player);
  knockouts(s, db);
  advance(s, db);
}

function choose(s: GameState, db: Db, player: Player, picks: number[]): void {
  const q = s.pending;
  if (q?.kind !== 'choose' || q.player !== player) illegal('nothing to choose');
  const prompt = q as Extract<Prompt, { kind: 'choose' }>;
  if (picks.length < prompt.min || picks.length > prompt.max || new Set(picks).size !== picks.length) illegal('wrong number of choices');
  if (picks.some((x) => !prompt.options.includes(x))) illegal('not one of the options');
  s.pending = undefined;
  answered(prompt.frame, picks);
  run(s, db, prompt.frame);
}

function playTrainer(s: GameState, db: Db, uid: Uid, spot?: Spot): void {
  const me = s.current;
  const p = s.players[me];
  const c = cardOf(s, db, uid);
  if (!p.hand.includes(uid) || !canPlayTrainer(s, db, uid, spot)) illegal(`can't play ${c.name}`);
  removeFrom(p.hand, uid);
  log(s, `Played ${c.name}.`, me);
  if (c.trainerType === 'Supporter') {
    s.flags.supporter = true;
    s.flags.supporters = [...(s.flags.supporters ?? []), c.name];
  }
  if (c.trainerType === 'Stadium') {
    s.flags.stadium = true;
    const swell = s.stadium && cardOf(s, db, s.stadium.uid).name === 'Chaotic Swell';
    if (s.stadium) s.players[s.stadium.owner].discard.push(s.stadium.uid);
    s.stadium = { uid, owner: me };
    // Chaotic Swell takes the new Stadium down with it
    if (swell) {
      p.discard.push(uid);
      s.stadium = undefined;
      log(s, `Chaotic Swell discarded ${c.name} too.`, me);
      return;
    }
  } else if (c.trainerType === 'Tool') slotAt(s, me, spot!)!.tool = uid;
  else if (c.trainerType === 'Supporter') s.flags.supporterCard = uid;
  else p.discard.push(uid);
  const steps = effectsOf(c.name)?.trainer?.steps;
  if (steps?.length) run(s, db, { program: programName('trainer', c.name), pc: 0, player: me, source: uid, spot, vars: { after: 'trainer' } });
}

function retreat(s: GameState, db: Db, to: number, energy: Uid[]): void {
  const me = s.current;
  const p = s.players[me];
  const slot = p.active;
  if (!slot || s.flags.retreated || !p.bench[to]) illegal("can't retreat");
  if (!canRetreat(s, me, db)) illegal('this Pokémon can’t retreat');
  if (energy.some((e) => !slot!.energy.includes(e))) illegal('that Energy isn’t attached');
  const units = energy.reduce((n, e) => n + providesOf(s, db, { slot: slot!, owner: me, spot: ACTIVE }, e).length, 0);
  if (units < retreatCost(s, db, me)) illegal('not enough Energy to retreat');
  for (const e of energy) removeFrom(slot!.energy, e);
  p.discard.push(...energy);
  const from = pokemonOf(s, db, slot!).name;
  switchActive(s, me, to);
  s.flags.retreated = true;
  log(s, `Retreated ${from} for ${pokemonOf(s, db, p.active!).name}.`, me);
}

function activateAbility(s: GameState, db: Db, spot: Spot, index: number): void {
  const me = s.current;
  const slot = slotAt(s, me, spot);
  const which = abilityAt(s, db, spot, index);
  const effect = which && abilityOf(which.card, which.name);
  if (!slot || !which || !canUseAbility(s, db, spot, index, effect)) illegal("can't use that Ability");
  s.flags.used.push(`${top(slot!)}:${index}`, `name:${which!.name}`);
  const limit = oncePerGame(which!.name, which!.text);
  if (limit) s.players[me].once = [...(s.players[me].once ?? []), limit];
  log(s, `Used ${which!.name}.`, me);
  run(s, db, { program: programName('ability', which!.card, which!.name), pc: 0, player: me, source: which!.source, spot, vars: { after: 'ability' } });
}

function handAbility(s: GameState, db: Db, uid: Uid, zone: 'hand' | 'discard' = 'hand'): void {
  const me = s.current;
  const c = cardOf(s, db, uid);
  const pick = (a: { name: string }) => effectsOf(c.name)?.abilities?.[a.name]?.[zone === 'hand' ? 'fromHand' : 'fromDiscard'];
  const ability = (c.abilities ?? []).find(pick);
  const e = ability && effectsOf(c.name)?.abilities?.[ability.name];
  const allowed = zone === 'hand' ? e?.fromHand : e?.fromDiscard;
  if (!s.players[me][zone].includes(uid) || !ability || !allowed?.(s, db, me, uid) || (e!.oncePerName && s.flags.used.includes(`name:${ability.name}`)))
    illegal("can't use that Ability");
  s.flags.used.push(`name:${ability!.name}`, `${uid}:zone`);
  log(s, `Used ${ability!.name} from their ${zone === 'hand' ? 'hand' : 'discard pile'}.`, me);
  run(s, db, { program: programName('ability', c.name, ability!.name), pc: 0, player: me, source: uid, vars: { after: 'ability' } });
}

function stadiumAction(s: GameState, db: Db): void {
  const me = s.current;
  const name = s.stadium && cardOf(s, db, s.stadium.uid).name;
  const use = name ? effectsOf(name)?.stadium : undefined;
  if (!use || s.flags.used.includes('stadium') || !(use.canUse?.(s, db, me) ?? true)) illegal("can't use the Stadium");
  s.flags.used.push('stadium');
  log(s, `Used ${name}.`, me);
  run(s, db, { program: programName('stadium', name!), pc: 0, player: me, source: s.stadium!.uid, vars: {} });
}

function attack(s: GameState, db: Db, index: number, from?: Spot): void {
  const me = s.current;
  const slot = s.players[me].active;
  if (!canAttack(s, db, index, from)) illegal("can't use that attack");
  const second = !!s.flags.again;
  s.flags.again = false;
  const owner = from === undefined ? slot! : s.players[me].bench[from];
  const card = pokemonOf(s, db, owner);
  const atk = card.attacks![index];
  const limit = oncePerGame(atk.name, atk.effect);
  if (limit) s.players[me].once = [...(s.players[me].once ?? []), limit];
  s.lastAttack = { ...s.lastAttack, [me]: { source: top(owner), name: atk.name, turn: s.turn } };
  s.fullHp = inPlay(s, other(me)).filter((x) => x.slot.damage === 0).map((x) => x.slot.stack[0]);
  log(s, `${card.name} used ${atk.name}.`, me);
  if (slot!.conditions.includes('confused') && !flip(s)) {
    slot!.damage += 30;
    log(s, `${card.name} is Confused: tails, so the attack failed and it hurt itself.`, me);
    knockouts(s, db);
    s.next = 'checkup';
    return advance(s, db);
  }
  const lead = !second && festivalLead(s, db);
  run(s, db, { program: programName('attack', card.name, atk.name), pc: 0, player: me, source: top(owner), spot: ACTIVE, vars: { after: lead ? 'lead' : 'attack', index } });
}

/** Festival Lead: with Festival Grounds in play, the Active Pokémon may attack twice */
function festivalLead(s: GameState, db: Db): boolean {
  const slot = s.players[s.current].active;
  if (!slot || !s.stadium || cardOf(s, db, s.stadium.uid).name !== 'Festival Grounds') return false;
  const t = { slot, owner: s.current, spot: ACTIVE };
  return !!pokemonOf(s, db, slot).abilities?.some((a) => a.name === 'Festival Lead') && !abilityOff(s, db, t, 'Festival Lead');
}

/** The steps of a program; an attack with no written effect deals its printed damage */
function stepsOf(s: GameState, db: Db, f: Frame): Step[] {
  const [kind, name, key] = f.program.split('|');
  const effects = effectsOf(name);
  if (kind === 'trainer') return effects?.trainer?.steps ?? [];
  if (kind === 'ability') {
    const steps = effects?.abilities?.[key]?.steps ?? [];
    if (!f.vars.ask) return steps;
    // a "when you play this Pokémon" Ability: ask first
    const cacheKey = `ask|${name}|${key}`;
    let asked = compiled.get(cacheKey);
    if (!asked) compiled.set(cacheKey, (asked = [may('use', `Use ${key}?`), when((ctx) => yes(ctx, 'use'), ...steps)]));
    return asked;
  }
  if (kind === 'trigger') return effects?.triggers?.[key] ?? [];
  if (kind === 'attach') return effects?.attach ?? [];
  if (kind === 'stadium') return effects?.stadium?.steps ?? [];
  const written = effects?.attacks?.[key];
  if (written) return written;
  const card = cardOf(s, db, f.source);
  const cacheKey = `${card.id}|${key}`;
  let steps = compiled.get(cacheKey);
  if (!steps) {
    const atk = card.attacks?.find((a) => a.name === key);
    steps = compileAttack(atk?.effect, atk?.damage) ?? [printedDamage(atk?.damage)];
    compiled.set(cacheKey, steps);
  }
  return steps;
}
const compiled = new Map<string, Step[]>();

/** Run an effect from where it's up to, until it finishes or waits on a choice */
function run(s: GameState, db: Db, f: Frame): void {
  const steps = stepsOf(s, db, f);
  while (f.pc < steps.length) {
    const r = steps[f.pc]({ s, db, f });
    if (r === 'wait') return;
    if (r === 'stop') break;
    f.pc++;
    if (r === 'call') {
      // use another card's attack as this one: run it, then come back here
      const call = f.vars.call as string;
      f.vars.call = undefined;
      const [source, attack] = call.split('#');
      const card = cardOf(s, db, Number(source));
      return run(s, db, { program: programName('attack', card.name, attack), pc: 0, player: f.player, source: Number(source), spot: f.spot, vars: { after: 'copied' }, then: f });
    }
  }
  if (f.then) return run(s, db, f.then);
  const attacked = f.vars.after === 'attack' || f.vars.after === 'lead';
  knockouts(s, db, attacked);
  if (f.vars.after === 'lead' && s.phase === 'play' && s.players[s.current].active) {
    // the first of two attacks: the turn goes on, with only another attack or ending it allowed
    s.flags.again = true;
    return advance(s, db);
  }
  if ((attacked || f.vars.endTurn) && s.phase === 'play') s.next = 'checkup';
  advance(s, db);
}

// ---------------------------------------------------------------------------------------------------------------

/** Rebuild a game from its record, up to `upTo` actions */
export function replay(db: Db, record: GameRecord, upTo = record.actions.length): GameState {
  const s = newGame(db, record);
  for (const a of record.actions.slice(0, upTo)) apply(s, db, a);
  return s;
}

