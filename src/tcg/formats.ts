// Pokémon TCG formats. Card legality is worked out when building (scripts/fetch-tcg.ts) from these rules,
// plus the banlists it reads from Bulbapedia into data-src/tcg/bans.json.

export type FormatId = 'standard' | 'expanded' | 'glc';

export interface FormatInfo {
  id: FormatId;
  name: string;
  short: string;
  blurb: string;
  /** a card name may appear at most this many times (Basic Energy excepted) */
  maxCopies: number;
}

export const FORMATS: FormatInfo[] = [
  {
    id: 'standard',
    name: 'Standard',
    short: 'STD',
    blurb: 'The main competitive format, rotating each year. Cards with regulation mark H or later.',
    maxCopies: 4,
  },
  {
    id: 'expanded',
    name: 'Expanded',
    short: 'EXP',
    blurb: 'Every card from Black & White onward, minus a banlist. TCG Live runs it as a beta from Sun & Moon onward.',
    maxCopies: 4,
  },
  {
    id: 'glc',
    name: 'Gym Leader Challenge',
    short: 'GLC',
    blurb: 'A fan format on the Expanded pool: one copy of each card, one Pokémon type, no Rule Box Pokémon or ACE SPECs.',
    maxCopies: 1,
  },
];

export const formatInfo = (id: FormatId) => FORMATS.find((f) => f.id === id)!;

/**
 * Standard after the 2026 rotation (TCG Live 2026-03-26, in person 2026-04-10): regulation mark H and later.
 * Checked 2026-11-28 against Bulbapedia's 2026-27 Standard format page. Bump FIRST_MARK at each rotation.
 */
export const STANDARD = {
  firstMark: 'H',
  rotation: '2026-04-10',
  checked: '2026-11-28',
  source: 'https://bulbapedia.bulbagarden.net/wiki/2026-27_Standard_format_(TCG)',
};

/** Regulation marks are single letters, and later marks stay legal until they rotate */
export const markInStandard = (mark: string | undefined) => !!mark && mark.length === 1 && mark >= STANDARD.firstMark;

export const BASIC_ENERGY = /^(Basic )?(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy) Energy$/;
