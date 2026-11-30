// Which Pokémon ex are Tera Pokémon. TCGdex doesn't say, so this reads each candidate's page on Limitless
// (https://limitlesstcg.com/cards/SET/NUMBER), where Tera cards carry a "Tera" rule. Candidates: every Scarlet &
// Violet era (or later) Pokémon ex whose name appears in a tournament list. Writes data-src/tcg/tera.json.
// Run: npm run fetch:tera
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { MetaFile } from '../src/tcg/meta';
import type { TcgCard, TcgSet } from '../src/tcg/types';

const dir = 'data-src/tcg/cards/';
const sets = new Map((JSON.parse(readFileSync('data-src/tcg/sets.json', 'utf8')) as TcgSet[]).map((s) => [s.id, s]));
const all = readdirSync(dir).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]);
const byId = new Map(all.map((c) => [c.id, c]));
const names = new Set<string>();
for (const f of readdirSync('data-src/tcg/meta')) {
  const meta = JSON.parse(readFileSync(`data-src/tcg/meta/${f}`, 'utf8')) as MetaFile;
  for (const a of meta.archetypes) for (const c of a.cards) names.add(byId.get(c.id)?.name ?? '');
}
const candidates = all.filter((c) => c.category === 'Pokemon' && c.suffix === 'ex' && names.has(c.name) && ['sv', 'me'].includes(sets.get(c.set)?.series ?? ''));
const out = 'data-src/tcg/tera.json';
const known: Record<string, boolean> = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')).checked ?? {} : {};
console.log(`${candidates.length} candidates, ${Object.keys(known).length} already checked`);

for (const c of candidates) {
  if (c.id in known) continue;
  const code = sets.get(c.set)?.code?.split(':')[0];
  if (!code) continue;
  // a failed page stays unchecked and is tried again next run
  const res = await fetch(`https://limitlesstcg.com/cards/${code}/${Number(c.number) || c.number}`).catch(() => undefined);
  if (!res?.ok) {
    console.log(`${res?.status ?? 'network error'} ${c.id} ${c.name}`);
    continue;
  }
  known[c.id] = /card-text-ability-info">\s*Tera\s*</.test(await res.text());
  if (known[c.id]) console.log(`Tera: ${c.id} ${c.name}`);
  await new Promise((r) => setTimeout(r, 400));
}
const tera = Object.keys(known).filter((id) => known[id]).sort();
writeFileSync(out, JSON.stringify({ tera, checked: known }, null, 1) + '\n');
console.log(`${tera.length} Tera Pokémon`);
