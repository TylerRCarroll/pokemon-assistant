// Deck lists in the text format TCG Live exports and imports (Limitless uses the same one):
//
//   Pokémon: 12
//   4 Dreepy TWM 128
//   Trainer: 36
//   4 Ultra Ball SVI 196
//   Energy: 12
//   8 Basic {P} Energy SVE 5
import { legalIn, setOfId } from './rows';
import type { FormatId } from './formats';
import type { IndexRow, TcgSet } from './types';

export interface DeckCard {
  id: string;
  count: number;
}

export interface ParsedList {
  cards: DeckCard[];
  /** lines that looked like cards but matched nothing, so the user can fix them */
  unmatched: string[];
  /** lines matched by name only (the set or number didn't match), worth a look */
  guessed: string[];
}

/** Promo and energy codes that TCG Live or Limitless write differently from TCGdex */
const CODE_ALIASES: Record<string, string[]> = {
  'PR-SV': ['svp'],
  'PR-SW': ['swshp'],
  SWSHP: ['swshp'],
  'PR-SM': ['smp'],
  'PR-XY': ['xyp'],
  'PR-BLW': ['bwp'],
  'PR-BW': ['bwp'],
  'PR-ME': ['mep'],
  'PR-HS': ['hgssp'],
  'PR-DPP': ['dpp'],
};
/** The code written on export for sets TCGdex has no code for */
const EXPORT_CODE: Record<string, string> = { swshp: 'PR-SW', hgssp: 'PR-HS', dpp: 'PR-DPP' };

const ENERGY_LETTER: Record<string, string> = {
  G: 'Grass',
  R: 'Fire',
  W: 'Water',
  L: 'Lightning',
  P: 'Psychic',
  F: 'Fighting',
  D: 'Darkness',
  M: 'Metal',
  Y: 'Fairy',
};

/** Card names compared loosely: case, accents, punctuation, and "Basic {P} Energy" = "Psychic Energy" */
export function normName(name: string): string {
  return name
    .replace(/\{([A-Z])\}/g, (_, l: string) => ENERGY_LETTER[l] ?? l)
    .replace(/^Basic (\w+ Energy)$/i, '$1')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** "007" → "7", "TG05" → "TG5", "SWSH001" → "SWSH1" */
const normNo = (no: string) => no.toUpperCase().replace(/^([A-Z]*)0*(\d+)([A-Z]*)$/, '$1$2$3');
const digits = (no: string) => no.replace(/\D/g, '').replace(/^0+/, '');

const LINE = /^\*?\s*(\d+)x?\s+(.+?)(?:\s+([A-Za-z0-9-]{2,7}(?::[A-Z]{2})?)\s+([A-Za-z]{0,5}\d+[a-z]?))?\s*$/;
const HEADER = /^(pok[eé]mon|trainers?|energy)\s*[:-]?\s*\d*\s*$/i;

export class DeckResolver {
  private byCode = new Map<string, string[]>();
  private byName = new Map<string, IndexRow[]>();
  private bySet = new Map<string, IndexRow[]>();
  private order: Map<string, number>;
  private sets: TcgSet[];

  constructor(rows: IndexRow[], sets: TcgSet[]) {
    this.sets = sets;
    this.order = new Map(sets.map((s, i) => [s.id, i]));
    for (const s of sets) {
      if (!s.code) continue;
      const list = this.byCode.get(s.code) ?? [];
      list.push(s.id);
      this.byCode.set(s.code, list);
      // gallery subsets: "CRZ:GG" cards are also found under plain "CRZ"
      const base = s.code.split(':')[0];
      if (base !== s.code) this.byCode.set(base, [...(this.byCode.get(base) ?? []), s.id]);
    }
    for (const r of rows) {
      const n = normName(r.n);
      this.byName.set(n, [...(this.byName.get(n) ?? []), r]);
      this.bySet.set(r.s, [...(this.bySet.get(r.s) ?? []), r]);
    }
    // newest print first, so a name-only match picks a current card
    for (const list of this.byName.values()) list.sort((a, b) => (this.order.get(a.s) ?? 1e9) - (this.order.get(b.s) ?? 1e9));
  }

  private setsFor(code: string): string[] {
    const up = code.toUpperCase();
    return [...(CODE_ALIASES[up] ?? []), ...(this.byCode.get(up) ?? [])];
  }

  /** The sets a printed code (or a set id like "sv08") names */
  setsForCode(code: string): string[] {
    const byCode = this.setsFor(code);
    if (byCode.length) return byCode;
    const id = code.toLowerCase();
    return this.bySet.has(id) ? [id] : [];
  }

  /** The print with this collector number in any of these sets ("16", "016" and "TG05" style numbers) */
  byNumber(sets: string[], number: string): IndexRow | undefined {
    const rows = sets.flatMap((s) => this.bySet.get(s) ?? []);
    const exact = rows.find((r) => normNo(r.no) === normNo(number));
    // a plain number may skip a promo's letters ("1" for "SWSH001"); "TG05" must never match card 5
    return exact ?? (/^\d+$/.test(number) ? rows.find((r) => digits(r.no) === digits(number)) : undefined);
  }

  /** The card a line names; `exact` is false when the set/number didn't match and the name decided it */
  resolve(name: string, code?: string, number?: string, format?: FormatId): { row: IndexRow; exact: boolean } | undefined {
    const n = normName(name);
    if (code && number) {
      const sets = this.setsFor(code);
      const inSets = sets.flatMap((s) => this.bySet.get(s) ?? []);
      const hit =
        inSets.find((r) => normNo(r.no) === normNo(number) && normName(r.n) === n) ??
        inSets.find((r) => digits(r.no) === digits(number) && normName(r.n) === n) ??
        // a slightly different name for the same print ("Professor's Research (Professor Turo)")
        inSets.find((r) => normNo(r.no) === normNo(number) && (normName(r.n).includes(n) || n.includes(normName(r.n))));
      if (hit) return { row: hit, exact: normName(hit.n) === n };
      // abbreviated names on the same print: "Unit Energy FDY" is "Unit Energy Fighting Darkness Fairy"
      const firstWord = (s: string) => normName(s.split(' ')[0]);
      const abbreviated = inSets.find((r) => normNo(r.no) === normNo(number) && firstWord(r.n) === firstWord(name) && / [A-Z]{2,5}$/.test(name));
      if (abbreviated) return { row: abbreviated, exact: true };
      const sameName = inSets.find((r) => normName(r.n) === n);
      if (sameName) return { row: sameName, exact: false };
    }
    const prints = this.byName.get(n) ?? [];
    const row = (format && prints.find((r) => legalIn(r, format))) ?? prints.find((r) => r.img) ?? prints[0];
    return row && { row, exact: !code };
  }

  parse(text: string, format?: FormatId): ParsedList {
    const counts = new Map<string, number>();
    const unmatched: string[] = [];
    const guessed: string[] = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || HEADER.test(line) || /^total cards/i.test(line)) continue;
      const m = line.match(LINE);
      if (!m) {
        unmatched.push(line);
        continue;
      }
      const [, count, name, code, number] = m;
      const hit = this.resolve(name, code, number, format);
      if (!hit) {
        unmatched.push(line);
        continue;
      }
      if (!hit.exact) guessed.push(`${line} → ${hit.row.n} (${this.code(hit.row.s)} ${hit.row.no})`);
      counts.set(hit.row.i, (counts.get(hit.row.i) ?? 0) + Number(count));
    }
    return { cards: [...counts].map(([id, count]) => ({ id, count })), unmatched, guessed };
  }

  code(setId: string): string {
    return this.sets.find((s) => s.id === setId)?.code?.split(':')[0] ?? EXPORT_CODE[setId] ?? setId.toUpperCase();
  }
}

const SECTION: Record<IndexRow['c'], string> = { P: 'Pokémon', T: 'Trainer', E: 'Energy' };

/** A deck in TCG Live's text format, Pokémon then Trainers then Energy, most copies first */
export function exportDeck(cards: DeckCard[], rows: Map<string, IndexRow>, resolver: Pick<DeckResolver, 'code'>): string {
  const out: string[] = [];
  for (const c of ['P', 'T', 'E'] as const) {
    const part = cards
      .flatMap((d) => {
        const row = rows.get(d.id);
        return row && row.c === c ? [{ d, row }] : [];
      })
      .sort((a, b) => b.d.count - a.d.count || a.row.n.localeCompare(b.row.n));
    if (!part.length) continue;
    out.push(`${SECTION[c]}: ${part.reduce((n, p) => n + p.d.count, 0)}`);
    for (const { d, row } of part) {
      const number = row.no.replace(/^([A-Z]*)0+(\d)/i, '$1$2');
      out.push(`${d.count} ${row.n} ${resolver.code(setOfId(row.i))} ${number}`);
    }
    out.push('');
  }
  return `${out.join('\n').trim()}\n`;
}
