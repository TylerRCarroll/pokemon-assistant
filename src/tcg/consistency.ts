// Opening-hand and draw odds for a 60-card deck (hypergeometric).
//
// The opening hand, the Prize cards and later draws are all random slices of one shuffled deck, so the chance a
// card is among the first n cards you see doesn't depend on the Prizes. Both players draw on their first turn
// (current rules), so by your turn t you've seen 7 + t cards. Mulligans are ignored except where noted.

export const DECK_SIZE = 60;
export const HAND = 7;
export const PRIZES = 6;

/** C(n, k) as a float; fine for a 60-card deck */
export function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) r = (r * (n - Math.min(k, n - k) + i)) / i;
  return r;
}

/** Chance none of `copies` cards are among `seen` cards drawn from `deck` */
export function pNone(copies: number, seen: number, deck = DECK_SIZE): number {
  return choose(deck - copies, seen) / choose(deck, seen);
}

/** Chance at least one of `copies` cards is among `seen` cards */
export const pAny = (copies: number, seen: number, deck = DECK_SIZE) => 1 - pNone(copies, seen, deck);

/** Chance the opening 7 has no Basic Pokémon */
export const mulliganChance = (basics: number, deck = DECK_SIZE) => pNone(basics, HAND, deck);

/**
 * Chance a card (or any card of a group) is in a *kept* opening hand, i.e. given the hand has a Basic.
 * Pass `isBasic` when the group is itself made of Basic Pokémon (then holding one is already a keepable hand).
 */
export function openingChance(copies: number, basics: number, isBasic = false, deck = DECK_SIZE): number {
  const keep = 1 - pNone(basics, HAND, deck);
  if (keep <= 0) return 0;
  if (isBasic) return pAny(copies, HAND, deck) / keep;
  // P(X ≥ 1 and B ≥ 1) for two separate groups, by inclusion-exclusion
  const both = 1 - pNone(copies, HAND, deck) - pNone(basics, HAND, deck) + pNone(copies + basics, HAND, deck);
  return both / keep;
}

/** Chance of having seen at least one copy by your turn `turn` (1 = your first turn, after its draw) */
export const byTurn = (copies: number, turn: number, deck = DECK_SIZE) => pAny(copies, HAND + turn, deck);

/** Chance every copy is stuck in the Prize cards */
export const allPrized = (copies: number, deck = DECK_SIZE) => (copies > PRIZES ? 0 : choose(PRIZES, copies) / choose(deck, copies));

export const pct = (p: number) => (p >= 0.995 && p < 1 ? '>99%' : p > 0 && p < 0.005 ? '<1%' : `${Math.round(p * 100)}%`);
