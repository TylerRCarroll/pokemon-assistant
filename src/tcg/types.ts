// Pokémon TCG data shapes. Built by scripts/fetch-tcg.ts from TCGdex (https://tcgdex.dev) into data-src/tcg/.

export type CardCategory = 'Pokemon' | 'Trainer' | 'Energy';
export type EnergyType =
  | 'Grass'
  | 'Fire'
  | 'Water'
  | 'Lightning'
  | 'Psychic'
  | 'Fighting'
  | 'Darkness'
  | 'Metal'
  | 'Fairy'
  | 'Dragon'
  | 'Colorless';

export const ENERGY_TYPES: EnergyType[] = [
  'Grass',
  'Fire',
  'Water',
  'Lightning',
  'Psychic',
  'Fighting',
  'Darkness',
  'Metal',
  'Fairy',
  'Dragon',
  'Colorless',
];

export interface TcgSet {
  id: string;
  name: string;
  /** TCGdex series id ("sv", "swsh", "me", ...) */
  series: string;
  seriesName: string;
  releaseDate: string;
  /** printed set code used by TCG Live and Limitless ("SVI", "PAL"); missing for some promos and old sets */
  code?: string;
  total: number;
  official: number;
  logo?: string;
  symbol?: string;
  legal: { standard: boolean; expanded: boolean };
}

export interface Attack {
  name: string;
  /** missing for free attacks */
  cost?: EnergyType[];
  damage?: string;
  effect?: string;
}

export interface Ability {
  type: string;
  name: string;
  effect: string;
}

export interface TypeMod {
  type: EnergyType;
  value: string;
}

/** Full card text, kept one file per set and loaded on demand */
export interface TcgCard {
  id: string;
  set: string;
  /** collector number as printed ("001", "TG05", "SV107") */
  number: string;
  name: string;
  category: CardCategory;
  rarity?: string;
  regulationMark?: string;
  legal: { standard: boolean; expanded: boolean };
  /** TCGdex has a scan; its URL comes from cardImage() in src/tcg/cards.ts */
  hasImage?: boolean;
  illustrator?: string;
  variants: { normal: boolean; reverse: boolean; holo: boolean; firstEdition: boolean };
  // Pokémon
  hp?: number;
  types?: EnergyType[];
  stage?: string;
  /** ex, EX, GX, V, VMAX, VSTAR, V-UNION, BREAK, Prism Star, ... */
  suffix?: string;
  evolvesFrom?: string;
  attacks?: Attack[];
  abilities?: Ability[];
  weaknesses?: TypeMod[];
  resistances?: TypeMod[];
  retreat?: number;
  // Trainer / Energy
  trainerType?: string;
  energyType?: 'Normal' | 'Special';
  effect?: string;
  // derived when building
  /** Standard legality is presumed (newest set without regulation marks in the data yet) */
  presumed?: boolean;
  banned?: { expanded?: boolean; glc?: boolean };
  ruleBox?: boolean;
  aceSpec?: boolean;
  radiant?: boolean;
}

/**
 * One row per card in the always-loaded search index, kept short to stay small.
 * Keys: i id, n name, s set, no number, c category (P/T/E), st stage / trainer type / energy type,
 * t types, hp, rm regulation mark, r rarity, x suffix, f flags (see FLAG_*), img has an image.
 */
export interface IndexRow {
  i: string;
  n: string;
  s: string;
  no: string;
  c: 'P' | 'T' | 'E';
  st?: string;
  t?: EnergyType[];
  hp?: number;
  rm?: string;
  r?: string;
  x?: string;
  f: number;
  img?: 1;
}

export const FLAG_STANDARD = 1;
export const FLAG_EXPANDED = 2;
export const FLAG_RULE_BOX = 4;
export const FLAG_ACE_SPEC = 8;
export const FLAG_RADIANT = 16;
/** newest set, no regulation mark in the data yet: counted as Standard legal */
export const FLAG_PRESUMED = 32;
export const FLAG_BANNED_EXPANDED = 64;
export const FLAG_BANNED_GLC = 128;

export interface BannedCard {
  name: string;
  /** set and number of the print the banlist names */
  set: string;
  number: string;
  /** our id for that print, when the set is in the data */
  id?: string;
}

export interface TcgBans {
  checked: string;
  source: Record<'expanded' | 'glc', string>;
  expanded: BannedCard[];
  glc: BannedCard[];
}

export interface TcgIndex {
  fetchedAt: string;
  cards: IndexRow[];
}
