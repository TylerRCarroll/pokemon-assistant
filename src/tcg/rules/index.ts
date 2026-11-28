// The rules guide: one Markdown file per topic, written in our own words (not copied from the rulebook).
const files = import.meta.glob<string>('./*.md', { query: '?raw', import: 'default', eager: true });

export interface RuleTopic {
  id: string;
  title: string;
  group: 'Basics' | 'Cards' | 'Building' | 'Reference';
  blurb: string;
}

export const RULE_TOPICS: RuleTopic[] = [
  { id: 'start-here', title: 'Start here', group: 'Basics', blurb: 'What the game is, and a path for learning it' },
  { id: 'setup', title: 'Setup & winning', group: 'Basics', blurb: 'Opening hands, mulligans, Prizes, the play area' },
  { id: 'turn', title: 'How a turn works', group: 'Basics', blurb: 'Draw, the once-per-turn limits, attacking' },
  { id: 'attacking', title: 'Attacking', group: 'Basics', blurb: 'Energy costs, Weakness, Resistance, Knock Outs' },
  { id: 'special-conditions', title: 'Special Conditions', group: 'Basics', blurb: 'Asleep, Burned, Confused, Paralyzed, Poisoned' },
  { id: 'evolution', title: 'Evolution', group: 'Cards', blurb: 'Stages, timing, Rare Candy' },
  { id: 'retreat', title: 'Retreat & switching', group: 'Cards', blurb: 'Retreat Cost, Switch cards, gusting' },
  { id: 'trainers', title: 'Trainer cards', group: 'Cards', blurb: 'Items, Supporters, Stadiums, Tools, ACE SPEC' },
  { id: 'energy', title: 'Energy', group: 'Cards', blurb: 'Attaching, Basic vs Special Energy' },
  { id: 'rule-box', title: 'Rule Box & Prizes', group: 'Cards', blurb: 'ex, V, GX, Radiant, and the Prize trade' },
  { id: 'deck-building', title: 'Deck building', group: 'Building', blurb: 'The 60-card rules and each format' },
  { id: 'tcg-live', title: 'Paper vs TCG Live', group: 'Building', blurb: 'Collecting, deck lists, playing in person' },
  { id: 'faq', title: 'Common questions', group: 'Reference', blurb: 'Rulings new players ask about most' },
  { id: 'glossary', title: 'Glossary', group: 'Reference', blurb: 'The words players use' },
];

export const ruleText = (id: string): string | undefined => files[`./${id}.md`];
export const ruleTopic = (id: string) => RULE_TOPICS.find((t) => t.id === id);

export const OFFICIAL_LINKS = [
  { label: 'Official rules & rulebook (pokemon.com)', url: 'https://www.pokemon.com/us/pokemon-tcg/rules' },
  { label: 'Play! Pokémon tournament rules & resources', url: 'https://www.pokemon.com/us/play-pokemon/about/tournaments-rules-and-resources' },
  { label: 'Banned card list (pokemon.com)', url: 'https://www.pokemon.com/us/pokemon-tcg-banned-card-list' },
  { label: 'Gym Leader Challenge (official site)', url: 'https://gymleaderchallenge.com/' },
];

/** Rule terms that card text links back to the guide; longer phrases first so "Special Energy" wins over "Energy" */
export const RULE_TERMS: { term: string; topic: string; tip: string }[] = [
  { term: 'Special Conditions', topic: 'special-conditions', tip: 'Asleep, Burned, Confused, Paralyzed or Poisoned. Only the Active Pokémon can have them.' },
  { term: 'Special Condition', topic: 'special-conditions', tip: 'Asleep, Burned, Confused, Paralyzed or Poisoned. Only the Active Pokémon can have them.' },
  { term: 'Asleep', topic: 'special-conditions', tip: 'Can’t attack or retreat. Flip at each Checkup: heads wakes it.' },
  { term: 'Burned', topic: 'special-conditions', tip: '2 damage counters at each Checkup, then flip: heads removes it.' },
  { term: 'Confused', topic: 'special-conditions', tip: 'Flip before attacking. Tails: the attack fails and it takes 3 damage counters.' },
  { term: 'Paralyzed', topic: 'special-conditions', tip: 'Can’t attack or retreat. Wears off after its owner’s next turn.' },
  { term: 'Poisoned', topic: 'special-conditions', tip: '1 damage counter at each Checkup (or more if the card says so).' },
  { term: 'Pokémon Checkup', topic: 'turn', tip: 'The step between turns where Poison, Burn, Sleep and Paralysis happen.' },
  { term: 'damage counters', topic: 'attacking', tip: 'Each is 10 damage. Placing counters skips Weakness, Resistance and damage reduction.' },
  { term: 'damage counter', topic: 'attacking', tip: 'Each is 10 damage. Placing counters skips Weakness, Resistance and damage reduction.' },
  { term: 'Weakness', topic: 'attacking', tip: 'Doubles damage from one type. Only for the Active Pokémon.' },
  { term: 'Resistance', topic: 'attacking', tip: 'Usually −30 damage from one type. Only for the Active Pokémon.' },
  { term: 'Knocked Out', topic: 'attacking', tip: 'Damage at or above its HP. The other player takes Prize cards.' },
  { term: 'Prize cards', topic: 'rule-box', tip: 'Take one or more per Knock Out; take your last to win.' },
  { term: 'Prize card', topic: 'rule-box', tip: 'Take one or more per Knock Out; take your last to win.' },
  { term: 'Benched Pokémon', topic: 'setup', tip: 'Your up-to-5 Pokémon behind the Active one. No Weakness/Resistance there.' },
  { term: 'Bench', topic: 'setup', tip: 'Up to 5 Pokémon behind your Active one. No Weakness/Resistance there.' },
  { term: 'Active Pokémon', topic: 'setup', tip: 'The Pokémon in the Active Spot: it attacks and gets attacked.' },
  { term: 'Retreat Cost', topic: 'retreat', tip: 'Discard that much Energy to swap your Active Pokémon with one on your Bench.' },
  { term: 'retreat', topic: 'retreat', tip: 'Once per turn: discard Energy equal to the Retreat Cost to swap with the Bench.' },
  { term: 'Switch', topic: 'retreat', tip: 'Switching isn’t retreating: no Energy cost, and it works when Asleep or Paralyzed.' },
  { term: 'evolve', topic: 'evolution', tip: 'Not on your first turn or on a Pokémon played this turn.' },
  { term: 'Evolution', topic: 'evolution', tip: 'Not on your first turn or on a Pokémon played this turn.' },
  { term: 'Supporter', topic: 'trainers', tip: 'One per turn, and not on the first turn for the player going first.' },
  { term: 'Stadium', topic: 'trainers', tip: 'Stays in play for both players. One per turn; a new one replaces the old.' },
  { term: 'Pokémon Tool', topic: 'trainers', tip: 'Attaches to a Pokémon. One Tool per Pokémon.' },
  { term: 'Item', topic: 'trainers', tip: 'Play as many as you like each turn.' },
  { term: 'ACE SPEC', topic: 'trainers', tip: 'Only one ACE SPEC card in your whole deck.' },
  { term: 'Special Energy', topic: 'energy', tip: 'Energy with its own rules. Up to 4 of each name.' },
  { term: 'Basic Energy', topic: 'energy', tip: 'Plain Energy of one type. Any number in a deck.' },
  { term: 'Rule Box', topic: 'rule-box', tip: 'The extra-rules box on ex, V, GX and similar cards (usually: more Prizes when Knocked Out).' },
  { term: 'VSTAR Power', topic: 'rule-box', tip: 'Once per game, across all your VSTAR Pokémon.' },
  { term: 'GX attack', topic: 'rule-box', tip: 'Once per game, across all your Pokémon-GX.' },
  { term: 'Lost Zone', topic: 'setup', tip: 'Out of play for good. Some cards count what’s there.' },
  { term: 'discard pile', topic: 'setup', tip: 'Face-up pile of used and Knocked Out cards.' },
];

/** Topics whose text mentions every word of the query, with a short snippet around the first word */
export function searchRules(query: string): { topic: RuleTopic; snippet: string }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return RULE_TOPICS.flatMap((topic) => {
    const text = (ruleText(topic.id) ?? '').replace(/[#*|>`]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    const lower = text.toLowerCase();
    if (!words.every((w) => lower.includes(w))) return [];
    const at = lower.indexOf(words[0]);
    const snippet = text.slice(Math.max(0, at - 60), at + 100).replace(/\s+/g, ' ').trim();
    return [{ topic, snippet: `${at > 60 ? '…' : ''}${snippet}…` }];
  });
}
