import { legalIn } from './rows';
import type { FormatId } from './formats';
import type { EnergyType, IndexRow, TcgSet } from './types';

export interface CardFilters {
  /** words of the name, plus optionally a set code and collector number: "pikachu asc", "ASC 57", "tg05" */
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

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** "016", "16" and "16/159" are the same number; so are "TG05" and "tg5" */
const normNo = (s: string) =>
  s
    .toLowerCase()
    .replace(/\/.*$/, '')
    .replace(/^([a-z]*)0+(?=\d)/, '$1');
const looksLikeNumber = (w: string) => /^[a-z]{0,4}\d+[a-z]?(\/\d+)?$/i.test(w);

/** A search's words: each must match the name, the set's code (CRZ covers CRZ:GG too) or the collector number */
function parseQuery(q: string, sets: TcgSet[]) {
  const words = q.trim().split(/\s+/).filter(Boolean);
  const codes = new Map<string, Set<string>>();
  for (const s of sets) {
    if (!s.code) continue;
    for (const c of new Set([s.code.toLowerCase(), s.code.split(':')[0].toLowerCase()])) codes.set(c, (codes.get(c) ?? new Set()).add(s.id));
  }
  const parsed = words.map((w) => ({ name: norm(w), sets: codes.get(w.toLowerCase()), no: looksLikeNumber(w) ? normNo(w) : undefined }));
  return {
    parsed,
    /** the words that can only be part of the name, for ranking exact names first */
    name: parsed
      .filter((p) => !p.sets && !p.no)
      .map((p) => p.name)
      .join(''),
    /** a set code or number was given: the user is after one print */
    pinned: parsed.some((p) => p.sets || p.no),
  };
}

/** Index rows matching the filters, newest set first and in collector order within a set */
export function searchCards(rows: IndexRow[], sets: TcgSet[], filters: CardFilters): IndexRow[] {
  const order = new Map(sets.map((s, i) => [s.id, i]));
  const { q, format, category, type, sub, set } = filters;
  const query = q?.trim() ? parseQuery(q, sets) : undefined;
  const unique = filters.unique && !query?.pinned;
  const hits = rows.filter((r) => {
    if ((category && r.c !== category) || (type && !r.t?.includes(type)) || (sub && r.st !== sub) || (set && r.s !== set)) return false;
    if (format && !legalIn(r, format)) return false;
    if (!query) return true;
    const name = norm(r.n);
    // a set-code word only counts as part of the name at the start of a word ("pal pad", not "maschiff" for ASC)
    const words = () => r.n.toLowerCase().split(/[^a-z0-9]+/);
    return query.parsed.every(
      (p) =>
        p.sets?.has(r.s) ||
        (p.no !== undefined && normNo(r.no) === p.no) ||
        (p.sets ? words().some((w) => w.startsWith(p.name)) : name.includes(p.name)),
    );
  });
  hits.sort(
    (a, b) =>
      (order.get(a.s) ?? 1e9) - (order.get(b.s) ?? 1e9) || a.no.localeCompare(b.no, undefined, { numeric: true }),
  );
  // exact name matches first, so "Pikachu" isn't buried under "Pikachu ex" and "Detective Pikachu"
  if (query?.name) {
    const exact = (r: IndexRow) => (norm(r.n) === query.name ? 0 : 1);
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
