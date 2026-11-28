import { describe, expect, it } from 'vitest';
import { aggregate, finishesOf, parseTcgdexPricing, playFinish } from './prices';

// TCGdex's pricing block for Pineco (sv01-001), as served on 2026-11-28
const PINECO = {
  cardmarket: {
    updated: '2026-11-28T16:33:09.449Z',
    unit: 'EUR',
    idProduct: 702298,
    avg: 0.04,
    low: 0.02,
    trend: 0.03,
    avg1: 0.04,
    avg7: 0.03,
    avg30: 0.04,
    'avg-holo': 0.17,
    'low-holo': 0.02,
    'trend-holo': 0.15,
    'avg1-holo': 0.15,
    'avg7-holo': 0.15,
    'avg30-holo': 0.16,
  },
  tcgplayer: {
    unit: 'USD',
    updated: '2026-11-28T16:33:26.164Z',
    normal: { productId: 487828, lowPrice: 0.01, midPrice: 0.16, highPrice: 19.64, marketPrice: 0.12, directLowPrice: null },
    'reverse-holofoil': { productId: 487828, lowPrice: 0.04, midPrice: 0.25, highPrice: 19.64, marketPrice: 0.23, directLowPrice: null },
  },
};

describe('parseTcgdexPricing', () => {
  const live = parseTcgdexPricing(PINECO, 1000);
  it('reads TCGplayer finishes and Cardmarket normal and foil prices', () => {
    expect(live.fetchedAt).toBe(1000);
    expect(live.tcgplayer?.productId).toBe(487828);
    expect(live.tcgplayer?.v.normal).toEqual({ market: 0.12, low: 0.01, mid: 0.16, high: 19.64 });
    expect(live.tcgplayer?.v.reverse?.market).toBe(0.23);
    expect(live.cardmarket?.normal?.trend).toBe(0.03);
    expect(live.cardmarket?.foil?.avg30).toBe(0.16);
  });
  it('copes with no pricing at all', () => {
    expect(parseTcgdexPricing(undefined, 5)).toEqual({ fetchedAt: 5 });
    expect(parseTcgdexPricing({ tcgplayer: { normal: { marketPrice: 0 } } }, 5)).toEqual({ fetchedAt: 5 });
  });
});

describe('aggregate', () => {
  const live = parseTcgdexPricing(PINECO);
  it('averages TCGplayer market and Cardmarket trend in dollars', () => {
    const q = aggregate('normal', { live, usdPerEur: 1.1, base: 'normal', name: 'Pineco' });
    expect(q.sources.map((s) => s.id)).toEqual(['tcgplayer', 'cardmarket']);
    expect(q.sources[1].usd).toBe(0.03); // €0.03 × 1.1, to the cent
    expect(q.usd).toBeCloseTo((0.12 + 0.03 * 1.1) / 2, 2);
    expect(q.low).toBeCloseTo(0.03, 2);
    expect(q.high).toBe(0.12);
    expect(q.sources[0].url).toBe('https://www.tcgplayer.com/product/487828');
  });
  it('uses Cardmarket’s foil price for a reverse holo, and its plain price for a holo-only card', () => {
    expect(aggregate('reverse', { live, usdPerEur: 1, base: 'normal' }).sources.find((s) => s.id === 'cardmarket')?.value).toBe(0.15);
    expect(aggregate('holo', { live, usdPerEur: 1, base: 'holo' }).sources.find((s) => s.id === 'cardmarket')?.value).toBe(0.03);
  });
  it('falls back to the snapshot for TCGplayer when there are no live prices', () => {
    const q = aggregate('holo', { snap: { p: 9, v: { holo: [4.21, 3.5, 5.49] } }, snapDate: '2026-11-28', usdPerEur: 1, base: 'holo' });
    expect(q.usd).toBe(4.21);
    expect(q.sources[0]).toMatchObject({ id: 'tcgplayer', live: false, asOf: '2026-11-28' });
  });
  it('returns no price rather than zero when nothing is known', () => {
    expect(aggregate('normal', { usdPerEur: 1, base: 'normal' })).toEqual({ finish: 'normal', sources: [] });
  });
});

describe('finishes', () => {
  it('lists printed finishes, and plays the plain one when there is one', () => {
    const card = { variants: { normal: true, reverse: true, holo: false, firstEdition: false } };
    expect(finishesOf(card)).toEqual(['normal', 'reverse']);
    expect(playFinish(card)).toBe('normal');
    expect(playFinish({ variants: { normal: false, reverse: false, holo: true, firstEdition: false } })).toBe('holo');
  });
  it('trusts TCGplayer’s finishes over the card data (gold secret rares are sold as holofoil)', () => {
    const gold = { variants: { normal: true, reverse: false, holo: false, firstEdition: false } };
    const snap = { p: 1, v: { holo: [1200, 725, 1050] as [number, number, number] } };
    expect(finishesOf(gold, snap)).toEqual(['holo']);
    expect(playFinish(gold, snap)).toBe('holo');
  });
});
