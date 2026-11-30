// Which parts of a card the simulator can play, for warnings in the app and `npm run sim:coverage`
import './effects/trainers';
import './effects/pokemon';
import './effects/energy';
import './effects/extras';
import './effects/more';
import { understood } from './effects/compile';
import { effectsOf } from './effects/registry';
import type { SimCard } from './types';

/** "provides {X} Energy" and nothing else: the plain part every Special Energy has */
const PROVIDES_ONLY = /^As long as this card is attached to a Pokémon, it provides [^.]* Energy\.?$/;

/** What isn't simulated on this card: empty when it plays fully */
export function missing(card: SimCard): string[] {
  const fx = effectsOf(card.name);
  if (card.category === 'Pokemon') {
    const out: string[] = [];
    for (const a of card.abilities ?? []) if (!fx?.abilities?.[a.name] && !fx?.passive) out.push(`Ability: ${a.name}`);
    for (const a of card.attacks ?? []) if (!fx?.attacks?.[a.name] && !understood(a.effect)) out.push(`Attack: ${a.name}`);
    return out;
  }
  if (card.category === 'Trainer') {
    if (card.trainerType === 'Tool' || card.trainerType === 'Stadium') return fx?.passive || fx?.stadium || (fx?.trainer && card.trainerType === 'Stadium' && !card.effect) ? [] : [card.trainerType];
    return fx?.trainer ? [] : [card.trainerType ?? 'Trainer'];
  }
  if (card.basicEnergy) return [];
  const text = (card.effect ?? '').replace(/\s+/g, ' ').trim();
  return fx || !text || PROVIDES_ONLY.test(text) ? [] : ['Special Energy'];
}
