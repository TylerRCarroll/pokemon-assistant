// Hand-written card effects, registered by card name. Phase 1 holds a few staples that exercise the step
// programs; the text compiler and the bulk of the cards come next.
import { isBasicPokemon } from '../cards';
import { discardHand, drawCards, searchDeck } from './ops';
import { register } from './registry';

register("Professor's Research", { trainer: { steps: [discardHand, drawCards(7)] } });

register('Nest Ball', {
  trainer: {
    steps: [searchDeck(1, isBasicPokemon, 'bench', 'Choose a Basic Pokémon to put onto your Bench')],
    canPlay: (s, _db, player) => s.players[player].bench.length < 5,
  },
});
