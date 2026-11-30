// How much of the tournament meta the TCG simulator can play, and what to write next: `npm run sim:coverage [format]`
import { readdirSync, readFileSync } from 'node:fs';
import type { MetaFile } from '../src/tcg/meta';
import type { TcgCard } from '../src/tcg/types';
import { simCard } from '../src/tcg/sim/cards';
import { missing } from '../src/tcg/sim/coverage';
import { normalize } from '../src/tcg/sim/effects/compile';

const format = process.argv[2] ?? 'standard';
const dir = 'data-src/tcg/cards/';
const cards = new Map(readdirSync(dir).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]).map((c) => [c.id, c]));
const meta = JSON.parse(readFileSync(`data-src/tcg/meta/${format}.json`, 'utf8')) as MetaFile;

// weight: how many decks (by share) play the card, summed by name
const weight = new Map<string, { w: number; card: TcgCard }>();
for (const a of meta.archetypes)
  for (const c of a.cards) {
    const card = cards.get(c.id);
    if (!card) continue;
    const had = weight.get(card.name) ?? { w: 0, card };
    had.w += a.share * c.inclusion;
    weight.set(card.name, had);
  }

const rows = [...weight.values()].map(({ w, card }) => ({ w, card, gaps: missing(simCard(card)) })).sort((a, b) => b.w - a.w);
const total = rows.reduce((n, r) => n + r.w, 0);
const done = rows.filter((r) => !r.gaps.length).reduce((n, r) => n + r.w, 0);
console.log(`${format}: ${rows.filter((r) => !r.gaps.length).length}/${rows.length} cards fully simulated, ${((100 * done) / total).toFixed(1)}% by play`);
const limit = Number(process.argv[3] ?? 40);
/** --text: show the wording of attacks the compiler couldn't read */
const showText = process.argv.includes('--text');
console.log(`\nMost-played cards still missing something:`);
for (const r of rows.filter((x) => x.gaps.length).slice(0, limit)) {
  console.log(`${(r.w * 100).toFixed(1).padStart(6)}  ${r.card.name}: ${r.gaps.join('; ')}`);
  if (showText) for (const a of r.card.attacks ?? []) if (r.gaps.includes(`Attack: ${a.name}`)) console.log(`          ${a.name}: ${normalize(a.effect ?? '')}`);
}
