// The TCG game simulator's data. Everything here is plain JSON: a game can be cloned with structuredClone,
// sent to a worker, or rebuilt from { seed, decks, actions } by replay().
import type { Attack, Ability, EnergyType, TypeMod } from '../types';

/** A card the simulator knows, trimmed from TcgCard (see simCard in cards.ts) */
export interface SimCard {
  id: string;
  name: string;
  category: 'Pokemon' | 'Trainer' | 'Energy';
  // Pokémon
  stage?: 'Basic' | 'Stage1' | 'Stage2' | 'Other';
  hp?: number;
  types?: EnergyType[];
  evolvesFrom?: string;
  attacks?: Attack[];
  abilities?: Ability[];
  weaknesses?: TypeMod[];
  resistances?: TypeMod[];
  retreat?: number;
  /** Prize cards the opponent takes for knocking it out (1, 2 for ex/V, 3 for VMAX and Mega ex) */
  prizes?: number;
  ruleBox?: boolean;
  /** ex, EX, GX, V, VMAX, VSTAR... for "Pokémon V" and the like */
  suffix?: string;
  /** a Tera Pokémon (from data-src/tcg/tera.json): no damage from attacks while on the Bench */
  tera?: boolean;
  // Trainer
  trainerType?: 'Item' | 'Supporter' | 'Stadium' | 'Tool' | 'Other';
  aceSpec?: boolean;
  // Energy
  basicEnergy?: boolean;
  /** what one copy provides when attached: a list of units ("Any" counts as every type) */
  provides?: Unit[];
  effect?: string;
}

/** One unit of Energy: a type, "Any" (every type), or a choice of types ("Psychic|Darkness") */
export type Unit = EnergyType | 'Any' | `${EnergyType}|${EnergyType}`;

/** Card instances in a game are numbered; state.cards[uid] is the card id */
export type Uid = number;

export type Condition = 'asleep' | 'paralyzed' | 'confused' | 'poisoned' | 'burned';
/** Asleep, Paralyzed and Confused replace each other; Poisoned and Burned stack on top */
export const ROTATING: Condition[] = ['asleep', 'paralyzed', 'confused'];

/** A Pokémon in play, with everything attached to it */
export interface Slot {
  /** the evolution stack, Basic first; the top card is the Pokémon */
  stack: Uid[];
  energy: Uid[];
  tool?: Uid;
  damage: number;
  conditions: Condition[];
  /** turn it was put into play or last evolved: it can't evolve again that turn */
  since: number;
  /** turn it was played from the hand onto the Bench ("when you play this Pokémon from your hand onto your Bench") */
  played?: number;
  /** turn it was evolved by playing a card from the hand ("when you play this Pokémon from your hand to evolve") */
  evolved?: number;
  /** turn it moved from the Bench to the Active Spot */
  movedUp?: number;
}

export interface PlayerState {
  deck: Uid[];
  hand: Uid[];
  discard: Uid[];
  prizes: Uid[];
  lostZone: Uid[];
  active?: Slot;
  bench: Slot[];
  mulligans: number;
  /** placed their opening Pokémon */
  ready: boolean;
  /** the last turn one of their Pokémon was Knocked Out */
  lastKo?: number;
  /** once-a-game effects already used (Legacy Energy...) */
  once?: string[];
  /** Prize cards turned face up (Town Map): the other player knows them */
  prizesUp?: boolean;
}

export type Player = 0 | 1;
/** Where a Pokémon is: -1 is the Active Spot, 0-4 the Bench */
export type Spot = number;
export const ACTIVE: Spot = -1;

export type LogEntry = { turn: number; player?: Player; text: string };

/** Something only one player can answer before play goes on */
export type Prompt =
  | { kind: 'promote'; player: Player }
  | {
      kind: 'choose';
      player: Player;
      /** what's being chosen, shown to the player */
      title: string;
      /** card uids to pick from (from a zone), spots for "choose a Pokémon", or numbered options ("choose 1:") */
      from: 'cards' | 'spots' | 'options';
      options: number[];
      /** for options: what each one says */
      labels?: string[];
      /** cards the chooser can see but not pick (the rest of a searched deck or looked-at cards) */
      seen?: number[];
      /** for spots: whose Pokémon */
      owner?: Player;
      min: number;
      max: number;
      /** the effect that's waiting on the answer */
      frame: Frame;
    };

/** An effect part-way through: which program, where it's up to, and its working values */
export interface Frame {
  program: string;
  pc: number;
  player: Player;
  /** the card the effect came from */
  source: Uid;
  /** the Pokémon using an attack or ability */
  spot?: Spot;
  vars: Record<string, number | number[] | string | boolean | undefined>;
  /** frames to go back to when this one finishes (nested effects) */
  then?: Frame;
}

/** Effects that last for a while ("can't attack during your next turn", "takes 30 less damage") */
export interface Lasting {
  kind: string;
  player: Player;
  /** the Pokémon it's on, by its basic card's uid (it survives moving between spots) */
  target?: Uid;
  amount?: number;
  /** the turn after which it ends */
  until: number;
}

export interface TurnFlags {
  energy: boolean;
  supporter: boolean;
  retreated: boolean;
  stadium: boolean;
  /** "Once during your turn" abilities already used: `${uid}:${index}`, and `name:${ability}` for "can't use more than 1" */
  used: string[];
  /** the Supporter played this turn: it stays in play until the turn ends, then goes to the discard pile */
  supporterCard?: Uid;
  /** names of Supporters played this turn */
  supporters?: string[];
  /** the Active Pokémon may attack once more (Festival Lead) */
  again?: boolean;
}

export interface GameState {
  cards: string[];
  players: [PlayerState, PlayerState];
  /** 1 for the first player's first turn */
  turn: number;
  current: Player;
  first: Player;
  phase: 'setup' | 'play' | 'over';
  flags: TurnFlags;
  stadium?: { uid: Uid; owner: Player };
  pending?: Prompt;
  lasting: Lasting[];
  /** Pokémon at full HP when the current attack began (by basic card uid), for "if this Pokémon has full HP" */
  fullHp?: Uid[];
  /** each player's last attack, for Copycat */
  lastAttack?: { 0?: { source: Uid; name: string; turn: number }; 1?: { source: Uid; name: string; turn: number } };
  /** triggered effects waiting to run once the current action is done (see triggers.ts) */
  queue?: Frame[];
  /** what happens once no one is being asked anything: the end-of-turn checkup, then the next turn */
  next?: 'checkup' | 'turn';
  winner?: Player | 'draw';
  reason?: string;
  /** a game the AI plays in its head: nothing is logged */
  silent?: boolean;
  /** random state, advanced by every shuffle and coin flip */
  rng: number;
  log: LogEntry[];
}

export type Action =
  /** opening placement, before the game starts */
  | { type: 'setup'; player: Player; active: Uid; bench: Uid[] }
  | { type: 'bench'; card: Uid }
  | { type: 'evolve'; card: Uid; spot: Spot }
  | { type: 'attach'; card: Uid; spot: Spot }
  | { type: 'trainer'; card: Uid; spot?: Spot }
  | { type: 'retreat'; to: number; energy: Uid[] }
  | { type: 'ability'; spot: Spot; index: number }
  /** an Ability used from the hand ("if this Pokémon is in your hand") */
  | { type: 'handAbility'; card: Uid; zone?: 'discard' }
  /** the Stadium in play's "once during each player's turn" effect */
  | { type: 'stadium' }
  /** `from`: use an attack of this Benched Pokémon instead (Mew ex's Memory Helix) */
  | { type: 'attack'; index: number; from?: Spot }
  | { type: 'end' }
  /** answers a prompt */
  | { type: 'promote'; player: Player; to: number }
  | { type: 'choose'; player: Player; picks: number[] };

export type Db = Record<string, SimCard>;

export interface DeckList {
  name: string;
  /** card ids, one per copy */
  cards: string[];
}

/** Everything needed to rebuild a game */
export interface GameRecord {
  seed: number;
  decks: [DeckList, DeckList];
  actions: Action[];
  /** who goes first; random when missing */
  first?: Player;
}
