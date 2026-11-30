// Special Energy written by hand
import { isBasicPokemon, pokemonOf } from '../cards';
import { ACTIVE } from '../types';
import { act, drawCards, search, switchMine, when } from './ops';
import { register, type Ctx, type Q, type Target } from './registry';
import { slotAt } from '../zones';

/** The Energy is attached to this Pokémon */
const onIt = (q: Q, t: Target) => q.src.slot === t.slot;
/** The Pokémon the Energy was just attached to (an attach program's spot) */
const attachedTo = (ctx: Ctx) => (ctx.f.spot === undefined ? undefined : slotAt(ctx.s, ctx.f.player, ctx.f.spot));

register('Telepathic Psychic Energy', {
  attach: [
    when(
      (ctx) => {
        const slot = attachedTo(ctx);
        return !!slot && !!pokemonOf(ctx.s, ctx.db, slot).types?.includes('Psychic');
      },
      ...search('p', 'Choose up to 2 Basic Psychic Pokémon for your Bench', (c) => isBasicPokemon(c) && !!c.types?.includes('Psychic'), 2, 'bench'),
    ),
  ],
});
register('Enriching Energy', { attach: [drawCards(4)] });
register('Jet Energy', {
  attach: [
    act((ctx) => {
      if (ctx.f.spot !== undefined && ctx.f.spot !== ACTIVE) ctx.f.vars.jet = [ctx.f.spot];
    }),
    switchMine('jet'),
  ],
});
register('Ignition Energy', {
  passive: {
    provides: (q, t, e) => (e === q.src.uid ? (pokemonOf(q.s, q.db, t.slot).stage === 'Basic' ? ['Colorless'] : ['Colorless', 'Colorless', 'Colorless']) : undefined),
    endTurn: (q) => {
      const slot = q.src.slot;
      if (!slot) return;
      slot.energy = slot.energy.filter((u) => u !== q.src.uid);
      q.s.players[q.src.owner].discard.push(q.src.uid);
    },
  },
});
register('Neo Upper Energy', {
  passive: { provides: (q, t, e) => (e === q.src.uid && pokemonOf(q.s, q.db, t.slot).stage === 'Stage2' ? ['Any', 'Any'] : undefined) },
});
register('Prism Energy', {
  passive: { provides: (q, t, e) => (e === q.src.uid ? (isBasicPokemon(pokemonOf(q.s, q.db, t.slot)) ? ['Any'] : ['Colorless']) : undefined) },
});
register('Mist Energy', { passive: { noEffects: (q, t, by) => by === 'attack' && onIt(q, t) } });
register('Rocky Fighting Energy', { passive: { noEffects: (q, t, by) => by === 'attack' && onIt(q, t) && !!pokemonOf(q.s, q.db, t.slot).types?.includes('Fighting') } });
register('Growing Grass Energy', { passive: { hp: (q, t) => (onIt(q, t) && pokemonOf(q.s, q.db, t.slot).types?.includes('Grass') ? 20 : 0) } });
register('Double Turbo Energy', { passive: { dealt: (q, a, d) => (onIt(q, a) && d.owner !== a.owner ? -20 : 0) } });
register('Legacy Energy', {
  passive: {
    prizes: (q, ko) => {
      const p = q.s.players[q.src.owner];
      if (!onIt(q, ko) || p.once?.includes('Legacy Energy')) return 0;
      p.once = [...(p.once ?? []), 'Legacy Energy'];
      return -1;
    },
  },
});

