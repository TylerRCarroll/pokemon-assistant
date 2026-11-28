import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { DeckCard } from '../tcg/decklist';
import type { FormatId } from '../tcg/formats';

export type Variant = 'normal' | 'reverse' | 'holo' | 'firstEdition';
export const VARIANT_LABEL: Record<Variant, string> = { normal: 'Normal', reverse: 'Reverse holo', holo: 'Holo', firstEdition: '1st Edition' };

/** Copies of one print in one finish. The id is "<card id>|<variant>", so two devices adding the same card meet. */
export interface OwnedCard {
  id: string;
  cardId: string;
  variant: Variant;
  qty: number;
  updatedAt: number;
}

interface CollectionState {
  cards: OwnedCard[];
  /** When each entry went to 0, so syncing doesn't bring it back */
  deleted: Record<string, number>;
  /** Set how many you have (0 removes it) */
  setQty: (cardId: string, variant: Variant, qty: number) => void;
  /** Add copies, e.g. from a pasted list */
  addMany: (list: { cardId: string; variant?: Variant; qty: number }[]) => void;
}

const ownedId = (cardId: string, variant: Variant) => `${cardId}|${variant}`;

export const useCollectionStore = create<CollectionState>()(
  persist(
    (set) => ({
      cards: [],
      deleted: {},
      setQty(cardId, variant, qty) {
        const id = ownedId(cardId, variant);
        const now = Date.now();
        set((s) => {
          if (qty <= 0) return { cards: s.cards.filter((c) => c.id !== id), deleted: { ...s.deleted, [id]: now } };
          const existing = s.cards.some((c) => c.id === id);
          const entry = { id, cardId, variant, qty, updatedAt: now };
          return { cards: existing ? s.cards.map((c) => (c.id === id ? entry : c)) : [...s.cards, entry] };
        });
      },
      addMany(list) {
        const now = Date.now();
        set((s) => {
          const byId = new Map(s.cards.map((c) => [c.id, c]));
          for (const { cardId, variant = 'normal', qty } of list) {
            const id = ownedId(cardId, variant);
            byId.set(id, { id, cardId, variant, qty: (byId.get(id)?.qty ?? 0) + qty, updatedAt: now });
          }
          return { cards: [...byId.values()] };
        });
      },
    }),
    { name: 'pokeplanner:tcg-collection' },
  ),
);

export interface TcgDeck {
  id: string;
  name: string;
  format: FormatId;
  cards: DeckCard[];
  notes?: string;
  /** the archetype suggestions compare against, when picked by hand (otherwise the closest one) */
  archetype?: string;
  createdAt: number;
  updatedAt: number;
}

interface DecksState {
  decks: TcgDeck[];
  deleted: Record<string, number>;
  createDeck: (name: string, format: FormatId, cards?: DeckCard[]) => string;
  updateDeck: (id: string, patch: Partial<Pick<TcgDeck, 'name' | 'format' | 'cards' | 'notes' | 'archetype'>>) => void;
  /** Set a card's count in a deck (0 takes it out) */
  setCount: (id: string, cardId: string, count: number) => void;
  deleteDeck: (id: string) => void;
}

export const useDecksStore = create<DecksState>()(
  persist(
    (set) => ({
      decks: [],
      deleted: {},
      createDeck(name, format, cards = []) {
        const id = crypto.randomUUID();
        const now = Date.now();
        set((s) => ({ decks: [...s.decks, { id, name, format, cards, createdAt: now, updatedAt: now }] }));
        return id;
      },
      updateDeck(id, patch) {
        set((s) => ({ decks: s.decks.map((d) => (d.id === id ? { ...d, ...patch, updatedAt: Date.now() } : d)) }));
      },
      setCount(id, cardId, count) {
        set((s) => ({
          decks: s.decks.map((d) => {
            if (d.id !== id) return d;
            const has = d.cards.some((c) => c.id === cardId);
            const cards =
              count <= 0
                ? d.cards.filter((c) => c.id !== cardId)
                : has
                  ? d.cards.map((c) => (c.id === cardId ? { ...c, count } : c))
                  : [...d.cards, { id: cardId, count }];
            return { ...d, cards, updatedAt: Date.now() };
          }),
        }));
      },
      deleteDeck(id) {
        set((s) => ({ decks: s.decks.filter((d) => d.id !== id), deleted: { ...s.deleted, [id]: Date.now() } }));
      },
    }),
    { name: 'pokeplanner:tcg-decks' },
  ),
);
