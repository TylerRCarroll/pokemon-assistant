// Adding a lot of cards to the collection quickly, set by set:
//
//   [ASC]          a set, by its printed code (or set id)
//   001            a normal print of card 1
//   005 H          holo
//   012 RH         reverse holo (R and RV work too; any case)
//   020 x3         three copies (repeating the line works too)
//   001 005 012 RH several on a line: a finish or count goes with the number before it
//   // comments anywhere
//
// Anything that can't be placed comes back as text (under its set line) to fix and add again.
import type { Variant } from '../state/tcg';
import type { DeckResolver } from './decklist';
import type { TcgCard } from './types';

/** One card the text names, and where it came from */
export interface BulkItem {
  line: number;
  /** the [SET] line it sits under */
  header: string;
  /** how to write it again ("012 RH x2") */
  text: string;
  cardId: string;
  setId: string;
  variant: Variant;
  qty: number;
  /** a change made on the way, said in the preview ("only comes in holo") */
  note?: string;
}
export interface BulkProblem {
  line: number;
  header?: string;
  /** the part to enter again */
  text: string;
  why: string;
}
export interface BulkParse {
  items: BulkItem[];
  problems: BulkProblem[];
}

const FINISH: Record<string, Variant> = { H: 'holo', HOLO: 'holo', RH: 'reverse', R: 'reverse', RV: 'reverse', REV: 'reverse', REVERSE: 'reverse' };
const SUFFIX: Record<Variant, string> = { normal: '', holo: ' H', reverse: ' RH', firstEdition: '' };
const write = (no: string, variant: Variant, qty: number) => `${no}${SUFFIX[variant]}${qty > 1 ? ` x${qty}` : ''}`;

export function parseBulk(text: string, resolver: DeckResolver): BulkParse {
  const items: BulkItem[] = [];
  const problems: BulkProblem[] = [];
  let sets: string[] | undefined;
  let header = '';
  let code = '';

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) return;
    const head = /^\[\s*([^\]]+?)\s*\]$/.exec(line);
    if (head) {
      code = head[1].toUpperCase();
      header = `[${code}]`;
      sets = resolver.setsForCode(head[1]);
      if (!sets.length) problems.push({ line: i + 1, header, text: '', why: `no set with the code ${code}` });
      return;
    }
    // number tokens start a card; a finish or "x3" belongs to the card before it
    const cards: { no: string; variant: Variant; qty: number }[] = [];
    for (const token of line.split(/[\s,]+/)) {
      const t = token.toUpperCase();
      const count = /^[X×*](\d+)$|^(\d+)[X×]$/.exec(t);
      if (FINISH[t] && cards.length) cards[cards.length - 1].variant = FINISH[t];
      else if (count && cards.length) cards[cards.length - 1].qty = Number(count[1] ?? count[2]);
      else if (/^[A-Z]{0,4}\d+[A-Z]?$/.test(t)) cards.push({ no: t, variant: 'normal', qty: 1 });
      else {
        problems.push({ line: i + 1, header: header || undefined, text: line, why: `didn't understand "${token}"` });
        return;
      }
    }
    if (!sets) {
      problems.push({ line: i + 1, text: line, why: 'no set yet: start with a line like [ASC]' });
      return;
    }
    for (const c of cards) {
      const again = write(c.no, c.variant, c.qty);
      if (!sets.length) {
        problems.push({ line: i + 1, header, text: again, why: `no set with the code ${code}` });
        continue;
      }
      const row = resolver.byNumber(sets, c.no);
      if (row) items.push({ line: i + 1, header, text: again, cardId: row.i, setId: row.s, variant: c.variant, qty: c.qty });
      else problems.push({ line: i + 1, header, text: again, why: `no card ${c.no} in ${code}` });
    }
  });
  return { items, problems };
}

const FINISH_NAME: Record<Variant, string> = { normal: 'normal', holo: 'holo', reverse: 'reverse holo', firstEdition: '1st Edition' };

/**
 * Whether a set's finish data can be trusted: some sets list every card as "normal only" (the data source hasn't
 * filled them in), and checking against that would refuse real holos.
 */
export function finishDataKnown(cards: TcgCard[]): boolean {
  return cards.some((c) => c.variants.holo || c.variants.reverse);
}

/**
 * Check each card comes in the finish asked for. A plain number for a card that only comes in one finish takes
 * that finish; a finish the card doesn't come in goes back as a problem. Sets without trustworthy data aren't checked.
 */
export function checkFinishes(parse: BulkParse, cardOf: (id: string) => TcgCard | undefined, known: (setId: string) => boolean): BulkParse {
  const items: BulkItem[] = [];
  const problems = [...parse.problems];
  for (const item of parse.items) {
    const card = cardOf(item.cardId);
    if (!card || !known(item.setId)) {
      items.push(item);
      continue;
    }
    const has = (['normal', 'holo', 'reverse', 'firstEdition'] as Variant[]).filter((v) => card.variants[v]);
    if (has.includes(item.variant)) items.push(item);
    else if (item.variant === 'normal' && has.length === 1) items.push({ ...item, variant: has[0], note: `${card.name} only comes in ${FINISH_NAME[has[0]]}` });
    else
      problems.push({
        line: item.line,
        header: item.header,
        text: item.text,
        why: `${card.name} (${item.text.split(' ')[0]}) comes in ${has.map((v) => FINISH_NAME[v]).join(' and ')}, not ${FINISH_NAME[item.variant]}`,
      });
  }
  problems.sort((a, b) => a.line - b.line);
  return { items, problems };
}

/** Copies to add, one entry per card and finish */
export function totals(items: BulkItem[]): { cardId: string; variant: Variant; qty: number }[] {
  const out = new Map<string, { cardId: string; variant: Variant; qty: number }>();
  for (const it of items) {
    const key = `${it.cardId}|${it.variant}`;
    out.set(key, { cardId: it.cardId, variant: it.variant, qty: (out.get(key)?.qty ?? 0) + it.qty });
  }
  return [...out.values()];
}

/** Copies by set line, for the preview */
export function bySet(items: BulkItem[]): { header: string; setId: string; copies: number; holo: number; reverse: number }[] {
  const out = new Map<string, { header: string; setId: string; copies: number; holo: number; reverse: number }>();
  for (const it of items) {
    const s = out.get(it.header) ?? { header: it.header, setId: it.setId, copies: 0, holo: 0, reverse: 0 };
    s.copies += it.qty;
    if (it.variant === 'holo') s.holo += it.qty;
    if (it.variant === 'reverse') s.reverse += it.qty;
    out.set(it.header, s);
  }
  return [...out.values()];
}

/** The problem lines as text to fix and add again, each under its set line */
export function retryText(problems: BulkProblem[]): string {
  const out: string[] = [];
  let last: string | undefined;
  for (const p of problems) {
    if (p.header && p.header !== last) {
      out.push(p.header);
      last = p.header;
    }
    if (p.text) out.push(`${p.text} // ${p.why}`);
  }
  return out.join('\n');
}
