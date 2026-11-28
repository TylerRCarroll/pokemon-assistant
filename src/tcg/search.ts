import { matches } from '../lib/search';
import { legalIn } from './cards';
import type { FormatId } from './formats';
import type { EnergyType, IndexRow, TcgSet } from './types';

export interface CardFilters {
  q?: string;
  format?: FormatId;
  category?: IndexRow['c'];
  type?: EnergyType;
  /** stage, trainer type or energy type ("Basic", "Supporter", "Special") */
  sub?: string;
  set?: string;
  /** only one print per card name (the newest) */
  unique?: boolean;
}

/** Index rows matching the filters, newest set first and in collector order within a set */
export function searchCards(rows: IndexRow[], sets: TcgSet[], filters: CardFilters): IndexRow[] {
  const order = new Map(sets.map((s, i) => [s.id, i]));
  const { q, format, category, type, sub, set, unique } = filters;
  const hits = rows.filter(
    (r) =>
      (!category || r.c === category) &&
      (!type || r.t?.includes(type)) &&
      (!sub || r.st === sub) &&
      (!set || r.s === set) &&
      (!format || legalIn(r, format)) &&
      (!q || matches(r.n, q)),
  );
  hits.sort(
    (a, b) =>
      (order.get(a.s) ?? 1e9) - (order.get(b.s) ?? 1e9) || a.no.localeCompare(b.no, undefined, { numeric: true }),
  );
  // exact name matches first, so "Pikachu" isn't buried under "Pikachu ex" and "Detective Pikachu"
  if (q) {
    const exact = (r: IndexRow) => (r.n.toLowerCase() === q.trim().toLowerCase() ? 0 : 1);
    hits.sort((a, b) => exact(a) - exact(b));
  }
  if (!unique) return hits;
  // the newest print that has a scan stands in for the name (brand-new sets often have no images yet)
  const pick = new Map<string, IndexRow>();
  for (const r of hits) {
    const had = pick.get(r.n);
    if (!had || (!had.img && r.img)) pick.set(r.n, r);
  }
  return hits.filter((r) => pick.get(r.n) === r);
}

/** Every print of the same card name, newest first */
export function printsOf(rows: IndexRow[], sets: TcgSet[], name: string): IndexRow[] {
  return searchCards(
    rows.filter((r) => r.n === name),
    sets,
    {},
  );
}
