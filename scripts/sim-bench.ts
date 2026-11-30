// How fast the TCG simulator plays: random games between top Standard lists. `npx tsx scripts/sim-bench.ts [games]`
import { readdirSync, readFileSync } from 'node:fs';
import type { MetaFile } from '../src/tcg/meta';
import type { TcgCard } from '../src/tcg/types';
import { buildDb } from '../src/tcg/sim/cards';
import { apply, legalActions, newGame } from '../src/tcg/sim/game';
import { random } from '../src/tcg/sim/rng';
import type { DeckList } from '../src/tcg/sim/types';

const dir = 'data-src/tcg/cards/';
const meta = JSON.parse(readFileSync(`data-src/tcg/meta/${process.env.FORMAT ?? 'standard'}.json`, 'utf8')) as MetaFile;
const lists: DeckList[] = meta.archetypes
  .slice(0, 20)
  .map((a) => ({ name: a.name, cards: (a.samples[0]?.cards ?? []).flatMap((c) => Array(c.count).fill(c.id) as string[]) }))
  .filter((d) => d.cards.length === 60);
const db = buildDb(readdirSync(dir).flatMap((f) => JSON.parse(readFileSync(dir + f, 'utf8')) as TcgCard[]));
const games = Number(process.argv[2] ?? 100);
let actions = 0;
let legalMs = 0;
let applyMs = 0;
const t0 = performance.now();
for (let i = 0; i < games; i++) {
  const s = newGame(db, { seed: i + 1, decks: [lists[i % lists.length], lists[(i * 7 + 3) % lists.length]] });
  const pick = { ...s, rng: i };
  let n = 0;
  while (s.phase !== 'over') {
    if (++n > 4000) {
      // a game that won't end: show what it keeps doing
      console.log(`game ${i} (${s.players.map((_, p) => [lists[i % lists.length], lists[(i * 7 + 3) % lists.length]][p].name).join(' vs ')}) stuck on turn ${s.turn}`);
      console.log(s.log.slice(-12).map((l) => `  T${l.turn} p${l.player}: ${l.text}`).join(String.fromCharCode(10)));
      console.log('  pending:', JSON.stringify(s.pending)?.slice(0, 300));
      break;
    }
    let t = performance.now();
    const options = legalActions(s, db);
    legalMs += performance.now() - t;
    t = performance.now();
    apply(s, db, options[Math.floor(random(pick) * options.length)]);
    applyMs += performance.now() - t;
    actions++;
  }
}
const ms = performance.now() - t0;
console.log(`${games} games, ${actions} actions in ${ms.toFixed(0)}ms: ${(ms / games).toFixed(1)}ms a game, ${((1000 * actions) / ms).toFixed(0)} actions/s`);
console.log(`legalActions ${legalMs.toFixed(0)}ms, apply ${applyMs.toFixed(0)}ms`);
