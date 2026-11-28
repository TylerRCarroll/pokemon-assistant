import { describe, expect, it } from 'vitest';
import { legalIn, illegalReason, setOfId } from './cards';
import { searchCards } from './search';
import {
  FLAG_ACE_SPEC,
  FLAG_BANNED_EXPANDED,
  FLAG_BANNED_GLC,
  FLAG_EXPANDED,
  FLAG_RULE_BOX,
  FLAG_STANDARD,
  type IndexRow,
  type TcgSet,
} from './types';

const set = (id: string, releaseDate: string): TcgSet => ({
  id,
  name: id,
  series: 'sv',
  seriesName: 'SV',
  releaseDate,
  total: 1,
  official: 1,
  legal: { standard: true, expanded: true },
});
const SETS = [set('new', '2026-01-01'), set('old', '2020-01-01')];
const row = (i: string, n: string, f: number, extra: Partial<IndexRow> = {}): IndexRow => ({
  i,
  n,
  s: i.split('-')[0],
  no: i.split('-')[1],
  c: 'P',
  f,
  ...extra,
});

describe('legalIn', () => {
  const both = FLAG_STANDARD | FLAG_EXPANDED;
  it('uses the build-time flags for Standard and Expanded', () => {
    expect(legalIn(row('new-1', 'A', both), 'standard')).toBe(true);
    expect(legalIn(row('old-1', 'A', FLAG_EXPANDED), 'standard')).toBe(false);
    expect(legalIn(row('old-1', 'A', FLAG_EXPANDED | FLAG_BANNED_EXPANDED), 'expanded')).toBe(false);
  });
  it('keeps Rule Box Pokémon, ACE SPECs and GLC bans out of GLC', () => {
    expect(legalIn(row('new-1', 'A', both), 'glc')).toBe(true);
    expect(legalIn(row('new-1', 'A ex', both | FLAG_RULE_BOX), 'glc')).toBe(false);
    expect(legalIn(row('new-1', 'Ball', both | FLAG_ACE_SPEC), 'glc')).toBe(false);
    expect(illegalReason(row('new-1', 'Twin', both | FLAG_BANNED_GLC), 'glc')).toBe('Banned in GLC');
  });
});

describe('searchCards', () => {
  const rows = [
    row('old-5', 'Pikachu', FLAG_EXPANDED),
    row('new-10', 'Pikachu ex', FLAG_STANDARD | FLAG_EXPANDED, { t: ['Lightning'] }),
    row('new-2', 'Pikachu', FLAG_STANDARD | FLAG_EXPANDED, { t: ['Lightning'] }),
    row('new-3', 'Ultra Ball', FLAG_STANDARD | FLAG_EXPANDED, { c: 'T', st: 'Item' }),
  ];
  it('orders newest set first, then collector number, with exact names first', () => {
    expect(searchCards(rows, SETS, { q: 'pikachu' }).map((r) => r.i)).toEqual(['new-2', 'old-5', 'new-10']);
  });
  it('filters by format, type, category and subtype', () => {
    expect(searchCards(rows, SETS, { q: 'pikachu', format: 'standard' }).map((r) => r.i)).toEqual(['new-2', 'new-10']);
    expect(searchCards(rows, SETS, { category: 'T', sub: 'Item' }).map((r) => r.i)).toEqual(['new-3']);
    expect(searchCards(rows, SETS, { type: 'Lightning' }).map((r) => r.i)).toEqual(['new-2', 'new-10']);
  });
  it('keeps one print per name when asked', () => {
    expect(searchCards(rows, SETS, { q: 'pikachu', unique: true }).map((r) => r.i)).toEqual(['new-2', 'new-10']);
  });
  it('prefers a print with a scan when keeping one per name', () => {
    const scanned = rows.map((r) => (r.i === 'old-5' ? { ...r, img: 1 as const } : r));
    expect(searchCards(scanned, SETS, { q: 'pikachu', unique: true }).map((r) => r.i)).toEqual(['old-5', 'new-10']);
  });
});

describe('setOfId', () => {
  it('splits at the last hyphen, since set ids can contain hyphens', () => {
    expect(setOfId('sv01-001')).toBe('sv01');
    expect(setOfId('tk-sm-l-12')).toBe('tk-sm-l');
    expect(setOfId('sv10.5b-086')).toBe('sv10.5b');
  });
});
