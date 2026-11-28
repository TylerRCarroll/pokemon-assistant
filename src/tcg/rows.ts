// Pure helpers over index rows and cards: no data loading, so build scripts (Node) can use them too.
import type { FormatId } from './formats';
import {
  FLAG_ACE_SPEC,
  FLAG_BANNED_EXPANDED,
  FLAG_BANNED_GLC,
  FLAG_EXPANDED,
  FLAG_PRESUMED,
  FLAG_RADIANT,
  FLAG_RULE_BOX,
  FLAG_STANDARD,
  type IndexRow,
  type TcgCard,
} from './types';

/** Card ids are "<set>-<number>", and set ids can contain hyphens themselves ("tk-sm-l-12") */
export function setOfId(id: string): string {
  return id.slice(0, id.lastIndexOf('-'));
}

export const has = (row: IndexRow, flag: number) => (row.f & flag) !== 0;

/** Whether a card may be played in a format (deck-wide rules like GLC's single type are checked on decks) */
export function legalIn(row: IndexRow, format: FormatId): boolean {
  switch (format) {
    case 'standard':
      return has(row, FLAG_STANDARD);
    case 'expanded':
      return has(row, FLAG_EXPANDED) && !has(row, FLAG_BANNED_EXPANDED);
    case 'glc':
      return has(row, FLAG_EXPANDED) && !has(row, FLAG_BANNED_GLC) && !has(row, FLAG_RULE_BOX) && !has(row, FLAG_ACE_SPEC);
  }
}

/** Why a card isn't legal in a format, for badges and deck warnings */
export function illegalReason(row: IndexRow, format: FormatId): string | undefined {
  if (legalIn(row, format)) return undefined;
  if (format === 'standard') return 'Rotated out of Standard';
  if (!has(row, FLAG_EXPANDED)) return 'Older than Black & White';
  if (format === 'expanded') return 'Banned in Expanded';
  if (has(row, FLAG_BANNED_GLC)) return 'Banned in GLC';
  if (has(row, FLAG_RULE_BOX)) return 'Rule Box Pokémon aren’t allowed in GLC';
  return 'ACE SPECs aren’t allowed in GLC';
}

export const isPresumed = (row: IndexRow) => has(row, FLAG_PRESUMED);
export const isRuleBox = (row: IndexRow) => has(row, FLAG_RULE_BOX);
export const isAceSpec = (row: IndexRow) => has(row, FLAG_ACE_SPEC);
export const isRadiant = (row: IndexRow) => has(row, FLAG_RADIANT);

export const CATEGORY_NAME: Record<IndexRow['c'], string> = { P: 'Pokémon', T: 'Trainer', E: 'Energy' };

/** "Pokémon · Stage 1", "Trainer · Supporter", "Energy · Special" */
export function kindLabel(row: IndexRow): string {
  const sub = row.st === 'Normal' ? 'Basic' : row.st?.replace(/^Stage(\d)$/, 'Stage $1');
  return sub ? `${CATEGORY_NAME[row.c]} · ${sub}` : CATEGORY_NAME[row.c];
}

/** Prize cards an opponent takes for Knocking Out this Pokémon (Mega ex, VMAX and TAG TEAM give 3) */
export function prizeCount(c: Pick<TcgCard, 'category' | 'name' | 'suffix' | 'ruleBox'>): number | undefined {
  if (c.category !== 'Pokemon') return undefined;
  if (/^Mega .+ ex$/.test(c.name) || / VMAX$/.test(c.name) || c.suffix === 'TAG TEAM-GX') return 3;
  return c.ruleBox ? 2 : 1;
}
