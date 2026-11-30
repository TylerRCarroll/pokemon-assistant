// Card effects as small step programs. A step runs, then says to go on, wait for a choice, or stop. A game in the
// middle of an effect stores only { program, pc, vars } (a Frame), so it stays plain JSON and replays exactly.
import type { EnergyType, TypeMod } from '../../types';
import type { Db, Frame, GameState, Player, Slot, Spot, Uid, Unit } from '../types';

/** 'call': run the attack named in vars.call ({ card, attack }) as part of this one, then carry on */
export type StepResult = 'next' | 'wait' | 'stop' | 'call';
export interface Ctx {
  s: GameState;
  db: Db;
  f: Frame;
}
export type Step = (ctx: Ctx) => StepResult;

export interface TrainerEffect {
  steps: Step[];
  /** may be played on the player's first turn even though it's a Supporter (Team Rocket's Proton) */
  firstTurn?: boolean;
  /** extra conditions to play it (a target to search for, a Pokémon to evolve...) */
  canPlay?: (s: GameState, db: Db, player: Player, uid: Uid) => boolean;
}

export interface AbilityEffect {
  steps: Step[];
  /** "Once during your turn" (the usual): can't be used again this turn by the same Pokémon; false for unlimited */
  once?: boolean;
  /** "You can't use more than 1 X Ability each turn" */
  oncePerName?: boolean;
  canUse?: (s: GameState, db: Db, player: Player, spot: Spot) => boolean;
  /** offered once, right when the Pokémon is played from the hand onto the Bench or to evolve (see triggers.ts) */
  when?: 'benched' | 'evolved';
  /** used from the hand instead of in play; the card is the effect's source */
  fromHand?: (s: GameState, db: Db, player: Player, card: Uid) => boolean;
  /** used from the discard pile ("if this Pokémon is in your discard pile, you may put it onto your Bench") */
  fromDiscard?: (s: GameState, db: Db, player: Player, card: Uid) => boolean;
}

/** A Stadium's "once during each player's turn, that player may ..." */
export interface StadiumUse {
  steps: Step[];
  canUse?: (s: GameState, db: Db, player: Player) => boolean;
}

/** Where a lasting effect comes from, for the passive hooks below */
export interface Source {
  kind: 'ability' | 'tool' | 'stadium' | 'energy';
  name: string;
  uid: Uid;
  owner: Player;
  /** the Pokémon it's on or is (not for a Stadium) */
  slot?: Slot;
  spot?: Spot;
}

export interface Q {
  s: GameState;
  db: Db;
  src: Source;
}

/** A target of a passive: a Pokémon in play and who it belongs to */
export interface Target {
  slot: Slot;
  owner: Player;
  spot: Spot;
}

/**
 * Effects that are simply on while their card is in play: an Ability, a Tool on a Pokémon, a Stadium, an attached
 * Special Energy. Each hook answers one question the rules ask.
 */
export interface Passive {
  /** HP added to a Pokémon (negative takes it away) */
  hp?: (q: Q, t: Target) => number;
  /** change to a Pokémon's Retreat Cost; return -99 for "no Retreat Cost" */
  retreat?: (q: Q, t: Target) => number;
  /** extra damage an attack does, before Weakness and Resistance */
  dealt?: (q: Q, attacker: Target, defender: Target) => number;
  /** damage taken off an attack's damage, after Weakness and Resistance */
  taken?: (q: Q, defender: Target, attacker: Target) => number;
  /** all damage from attacks to this Pokémon is prevented */
  prevent?: (q: Q, defender: Target, attacker: Target) => boolean;
  /** damage counters from attacks' and Abilities' effects can't be put on this Pokémon */
  noCounters?: (q: Q, defender: Target, by: Player) => boolean;
  /** effects of the opponent's attacks (or Abilities, for `by: 'ability'`), not damage, don't apply to this Pokémon */
  noEffects?: (q: Q, defender: Target, by: 'attack' | 'ability') => boolean;
  /** this Pokémon's Abilities are turned off */
  noAbilities?: (q: Q, t: Target, ability: string) => boolean;
  /** Tools have no effect */
  noTools?: (q: Q, t: Target) => boolean;
  /** a Pokémon's Weakness, instead of its printed one */
  weakness?: (q: Q, t: Target, printed: TypeMod[]) => TypeMod[] | undefined;
  /** an attack's cost, instead of its printed one */
  cost?: (q: Q, t: Target, attack: string, printed: EnergyType[]) => EnergyType[] | undefined;
  /** what an Energy card provides, instead of its usual */
  provides?: (q: Q, t: Target, energy: Uid, usual: Unit[]) => Unit[] | undefined;
  /** this Pokémon can't be affected by Special Conditions (and recovers from them) */
  noConditions?: (q: Q, t: Target) => boolean;
  /** a Pokémon was damaged by an attack (Lucky Helmet, Spiky Energy) */
  damaged?: (q: Q, defender: Target, attacker: Target) => void;
  /** a card can't be played from the hand (Genesect's ACE Nullifier) */
  blockTrainer?: (q: Q, player: Player, card: Uid) => boolean;
  /** a Pokémon may evolve into this card the turn it was played */
  evolveNow?: (q: Q, t: Target, into: Uid) => boolean;
  /** would be Knocked Out by an attack's damage: return true to survive (Durable Body) */
  survive?: (q: Q, t: Target) => boolean;
  /** during Pokémon Checkup */
  checkup?: (q: Q) => void;
  /** a Pokémon is about to be Knocked Out (`byAttack`: by damage from the opponent's attack); the card is still there */
  ko?: (q: Q, t: Target, byAttack: boolean) => void;
  /** a Pokémon was put onto the Bench from the hand */
  benched?: (q: Q, t: Target) => void;
  /** the end of its owner's turn */
  endTurn?: (q: Q) => void;
  /** change to the Prize cards taken for knocking out this Pokémon */
  prizes?: (q: Q, ko: Target) => number;
}

export interface CardEffects {
  trainer?: TrainerEffect;
  /** by attack name; replaces the plain "deal the printed damage" program */
  attacks?: Record<string, Step[]>;
  abilities?: Record<string, AbilityEffect>;
  passive?: Passive;
  /** a Special Energy's effect when attached from the hand */
  attach?: Step[];
  stadium?: StadiumUse;
  /** programs queued by passives (Handheld Fan), by key */
  triggers?: Record<string, Step[]>;
}

const REGISTRY = new Map<string, CardEffects>();

/** Give a card (by name, so every print shares it) its effects */
export function register(name: string, effects: CardEffects): void {
  const had = REGISTRY.get(name) ?? {};
  REGISTRY.set(name, {
    trainer: effects.trainer ?? had.trainer,
    attacks: { ...had.attacks, ...effects.attacks },
    abilities: { ...had.abilities, ...effects.abilities },
    passive: effects.passive ?? had.passive,
    attach: effects.attach ?? had.attach,
    stadium: effects.stadium ?? had.stadium,
    triggers: { ...had.triggers, ...effects.triggers },
  });
}

export const effectsOf = (name: string): CardEffects | undefined => REGISTRY.get(name);
export const registered = () => REGISTRY;

/** Program names stored in frames: "attack|Charizard ex|Burning Darkness" */
export const programName = (kind: 'attack' | 'trainer' | 'ability' | 'attach' | 'stadium' | 'trigger', card: string, key = '') => `${kind}|${card}|${key}`;
