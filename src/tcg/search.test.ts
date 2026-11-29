import { describe, expect, it } from 'vitest';
import { legalIn, illegalReason, limitlessImage, setOfId } from './cards';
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

describe('searching by set code and number', () => {
  const sets: TcgSet[] = [
    { ...set('asc', '2026-01-01'), code: 'ASC' },
    { ...set('crz', '2023-01-01'), code: 'CRZ' },
    { ...set('crzgg', '2023-01-01'), code: 'CRZ:GG' },
    { ...set('pal', '2022-01-01'), code: 'PAL' },
  ];
  const rows = [
    row('asc-016', 'Pikachu', 0),
    row('asc-057', 'Pikachu ex', 0),
    row('crz-160', 'Pikachu', 0),
    row('crzgg-GG30', 'Pikachu', 0),
    row('pal-188', 'Pal Pad', 0, { c: 'T' }),
    row('asc-188', 'Ultra Ball', 0, { c: 'T' }),
    row('pbl-057', 'Maschiff', 0),
  ];
  const ids = (q: string, unique = false) => searchCards(rows, sets, { q, unique }).map((r) => r.i);
  it('narrows a name to a set by its code', () => {
    expect(ids('pikachu asc')).toEqual(['asc-016', 'asc-057']);
  });
  it('finds a print by code and number, with or without leading zeros or the set size', () => {
    expect(ids('ASC 16')).toEqual(['asc-016']);
    expect(ids('asc 016')).toEqual(['asc-016']);
    expect(ids('ASC 16/217')).toEqual(['asc-016']);
    expect(ids('ASC 57')).toEqual(['asc-057']); // not Maschiff 057: "asc" inside a name isn't the code
  });
  it('treats a base code as covering its subsets, and gallery numbers loosely', () => {
    expect(ids('pikachu crz')).toEqual(['crz-160', 'crzgg-GG30']);
    expect(ids('gg30')).toEqual(['crzgg-GG30']);
  });
  it('still matches a word that happens to be a set code as part of the name', () => {
    expect(ids('pal pad')).toEqual(['pal-188']);
  });
  it('shows every print once a code or number is given, even in one-per-name mode', () => {
    expect(ids('pikachu', true)).toHaveLength(2);
    expect(ids('pikachu crz', true)).toEqual(['crz-160', 'crzgg-GG30']);
  });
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

describe('backup card images from Limitless', () => {
  const at = (set: string, number: string, size?: 'low' | 'high') => limitlessImage({ set, number }, size)?.replace(/^.*\/tpci\//, '');
  it('builds the address from the printed set code and a three-digit number', () => {
    expect(at('sv01', '196')).toBe('SVI/SVI_196_R_EN_SM.png');
    expect(at('me02.5', '57')).toBe('ASC/ASC_057_R_EN_SM.png');
    expect(at('sv01', '196', 'high')).toBe('SVI/SVI_196_R_EN_LG.png');
  });
  it('files gallery subsets under the main set, without the zero padding', () => {
    expect(at('swsh12.5gg', 'GG01')).toBe('CRZ/CRZ_GG1_R_EN_SM.png');
    expect(at('swsh12tg', 'TG05')).toBe('SIT/SIT_TG5_R_EN_SM.png');
  });
  it('gives up on sets without a code', () => {
    expect(at('nope', '1')).toBeUndefined();
  });
});
