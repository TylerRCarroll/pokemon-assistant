// What each card does in a deck, from its text. Used for the deck breakdown, warnings, and swap suggestions.
import type { TcgCard } from './types';

export type Role =
  | 'draw'
  | 'pokemonSearch'
  | 'energySearch'
  | 'trainerSearch'
  | 'switch'
  | 'gust'
  | 'recovery'
  | 'energyAccel'
  | 'disruption'
  | 'healing'
  | 'attacker'
  | 'support'
  | 'stadium'
  | 'tool';

export const ROLE_LABEL: Record<Role, string> = {
  draw: 'Draw',
  pokemonSearch: 'Pokémon search',
  energySearch: 'Energy search',
  trainerSearch: 'Trainer search',
  switch: 'Switching',
  gust: 'Gust',
  recovery: 'Recovery',
  energyAccel: 'Energy acceleration',
  disruption: 'Disruption',
  healing: 'Healing',
  attacker: 'Attacker',
  support: 'Support Pokémon',
  stadium: 'Stadium',
  tool: 'Tool',
};

export const ROLE_TIP: Partial<Record<Role, string>> = {
  draw: 'Refills your hand: draw Supporters, and Pokémon with draw Abilities.',
  pokemonSearch: 'Finds Pokémon in your deck (Ultra Ball, Nest Ball, Buddy-Buddy Poffin...).',
  switch: 'Moves your Active Pokémon to the Bench without paying the Retreat Cost.',
  gust: 'Pulls one of your opponent’s Benched Pokémon into the Active Spot (Boss’s Orders...).',
  recovery: 'Gets cards back from your discard pile.',
  energyAccel: 'Attaches more than one Energy a turn.',
};

const RULES: [Role, RegExp][] = [
  ['draw', /\bdraws? (?:a|an|\d+|up to \d+)? ?cards?\b|\bdraws? cards? until\b|\bdraw until\b/],
  // "search your deck for a card" (Pidgeot ex) finds Pokémon too
  // the thing searched for comes first: "search your deck for 3 Energy ... attach them to your Pokémon" isn't Pokémon search
  ['pokemonSearch', /search your deck for (?:(?!energy|attach)[^.])*?pok[eé]mon(?! tool)|search your deck for (?:a|up to \d+) cards?\b/],
  ['trainerSearch', /search your deck for [^.]*?(?:item|supporter|stadium|pok[eé]mon tool|trainer)/],
  ['energySearch', /search your deck for [^.]*?energy/],
  ['switch', /switch your active pok[eé]mon with 1 of your benched|switch (?:it|this pok[eé]mon) with 1 of your benched/],
  ['gust', /switch in 1 of your opponent's benched|opponent switches their active pok[eé]mon with 1 of their benched|1 of your opponent's benched pok[eé]mon[^.]*active spot/],
  ['recovery', /from your discard pile into your (?:hand|deck)|from your discard pile onto your bench|put [^.]*? from your discard pile into your hand/],
  ['energyAccel', /attach (?:up to \d+ |a |an |\d+ )?[^.]*?energy[^.]*?(?:from your (?:deck|discard pile|hand))|from your (?:deck|discard pile|hand)[^.]*?attach (?:it|them)/],
  ['disruption', /each player shuffles their hand|your opponent shuffles their hand|discard [^.]*? from your opponent's hand|opponent reveals their hand|your opponent can't play/],
  ['healing', /\bheal \d+ damage|heal all damage/],
];

const lower = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[’]/g, "'");

/** Damage an attack can deal as printed ("180+", "60×" → 180, 60) */
const damageOf = (d: string | undefined) => Number((d ?? '').match(/\d+/)?.[0] ?? 0);

/** Roles a card plays, from its text (attacks count for Pokémon only through energy acceleration and search) */
export function rolesOf(card: TcgCard): Role[] {
  const roles = new Set<Role>();
  if (card.category === 'Trainer') {
    if (card.trainerType === 'Stadium') roles.add('stadium');
    if (card.trainerType === 'Tool') roles.add('tool');
    for (const [role, re] of RULES) if (re.test(lower(card.effect))) roles.add(role);
  } else if (card.category === 'Pokemon') {
    const abilities = (card.abilities ?? []).map((a) => lower(a.effect)).join(' ');
    for (const [role, re] of RULES) if (re.test(abilities)) roles.add(role);
    // attacks that set up (search, attach Energy) make a Pokémon a support piece too
    const attacks = card.attacks ?? [];
    for (const a of attacks) {
      const text = lower(a.effect);
      for (const role of ['pokemonSearch', 'energyAccel', 'draw'] as const) if (RULES.find(([r]) => r === role)![1].test(text)) roles.add(role);
    }
    const hits = attacks.some((a) => damageOf(a.damage) >= 60 || /[×x+]/.test(a.damage ?? ''));
    if (hits) roles.add('attacker');
    if (!hits || card.abilities?.length) roles.add('support');
    if (hits && !card.abilities?.length) roles.delete('support');
  } else if (card.category === 'Energy' && card.energyType === 'Special') {
    for (const [role, re] of RULES) if (re.test(lower(card.effect))) roles.add(role);
  }
  return [...roles];
}
