// Gathering the card data a game needs in the app: every card in both decks, plus what Rare Candy needs to know
// (which Basic a Stage 2's Stage 1 evolves from), loaded set by set.
import { getCard, loadIndex } from '../cards';
import type { TcgCard } from '../types';
import { simCard } from './cards';
import { missing } from './coverage';
import type { Db, DeckList, SimCard } from './types';

/** The practice opponent: a Pokémon that never does anything and can't be Knocked Out in a normal game */
export const PRACTICE_TARGET: SimCard = {
  id: 'practice-target',
  name: 'Practice Target',
  category: 'Pokemon',
  stage: 'Basic',
  hp: 9990,
  types: ['Colorless'],
  attacks: [],
  abilities: [],
  retreat: 0,
  prizes: 1,
};
export const practiceDeck = (): DeckList => ({ name: 'Practice', cards: Array(60).fill(PRACTICE_TARGET.id) as string[] });

/** Card data for these decks, ready for the simulator */
export async function loadDb(decks: DeckList[]): Promise<Db> {
  const db: Db = { [PRACTICE_TARGET.id]: PRACTICE_TARGET };
  const ids = [...new Set(decks.flatMap((d) => d.cards))].filter((id) => !db[id]);
  const cards = (await Promise.all(ids.map((id) => getCard(id)))).filter((c): c is TcgCard => !!c);
  for (const c of cards) db[c.id] = simCard(c);
  // Stage 1 cards named by the decks' Stage 2s, so Rare Candy can find the Basic underneath
  const stage1 = [...new Set(cards.filter((c) => c.stage === 'Stage2' && c.evolvesFrom).map((c) => c.evolvesFrom!))].filter(
    (name) => !Object.values(db).some((c) => c.name === name),
  );
  if (stage1.length) {
    const index = await loadIndex();
    const rows = stage1.map((name) => index.cards.find((r) => r.n === name)).filter((r) => !!r);
    for (const c of (await Promise.all(rows.map((r) => getCard(r!.i)))).filter((c): c is TcgCard => !!c)) db[c.id] = simCard(c);
  }
  return db;
}

/** Cards in a deck the simulator can't fully play, with what's missing, by name */
export function deckGaps(deck: DeckList, db: Db): { name: string; gaps: string[]; copies: number }[] {
  const out = new Map<string, { name: string; gaps: string[]; copies: number }>();
  for (const id of deck.cards) {
    const c = db[id];
    if (!c) {
      out.set(id, { name: id, gaps: ['not found in the card data'], copies: (out.get(id)?.copies ?? 0) + 1 });
      continue;
    }
    const gaps = missing(c);
    if (!gaps.length) continue;
    out.set(c.name, { name: c.name, gaps, copies: (out.get(c.name)?.copies ?? 0) + 1 });
  }
  return [...out.values()];
}
