# Pokémon Assistant

A personal web app for building better Pokémon teams and learning the game: type matchups, abilities, learnsets, movesets, and items. It covers every mainline generation plus the romhacks **Renegade Platinum** and **Pokémon Unbound**.

## Getting started

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests (Vitest)
npm run build    # type check + production build
```

## How it works

All game data goes through a **ruleset** (`src/rulesets/`). A ruleset is either an official generation, built on [`@pkmn/data`](https://github.com/pkmn/ps), or a romhack. A romhack is a base generation plus a JSON override overlay, the same idea as Showdown's `mods/`. Features never read `@pkmn` directly, so the same code works for official games and hacks.

| Ruleset | Base | Status |
|---|---|---|
| Gen 1–9, Gen 8/9 National Dex | `@pkmn/data` | Complete |
| Renegade Platinum (Complete patch) | Gen 4 + Gen 6 type chart | Types, stats, abilities, moves, learnsets, TMs, and 760 trainer battles imported from the community docs |
| Pokémon Unbound | Gen 8 National Dex + Legends: Arceus | Balanced base stats, abilities, learnsets (level-up, TM, egg), TMs, and boss teams for Difficult/Expert/Insane. Move tutors not imported |

### Romhack data

Raw romhack documentation lives in `Documentation/<hack>/` (gitignored, since the spreadsheets are large). Import scripts turn it into committed JSON under `data-src/romhacks/<hack>/generated/`:

```sh
npm run import:unbound
npm run import:rp
npm run fetch:smogon   # Smogon usage stats, sets, and sample teams (refresh monthly)
npm run fetch:availability   # when Pokémon become obtainable in each official game (PokéAPI + Bulbapedia; cached in node_modules/.cache)
npm run fetch:trainers       # story boss teams for each official game (Bulbapedia; cached in node_modules/.cache)
```

Hand-curated overrides in `data-src/romhacks/<hack>/overlay.json` take precedence over generated data.

Unbound's import also reads two public GitHub sources, saved under `Documentation/Unbound/source/`:

- `dpe/`: `src/Learnsets.c`, `Egg_Moves.c`, `Base_Stats.c`, `TM_Tutor_Tables.c`, and `tm_compatibility/` from the `Unbound` branch of [Skeli789/Dynamic-Pokemon-Expansion](https://github.com/Skeli789/Dynamic-Pokemon-Expansion), the source Unbound 2.1.1 is built from
- `calc/unbound.js`: `backups/unbound.js` from [hzla/Dynamic-Calc-Unbound](https://github.com/hzla/Dynamic-Calc-Unbound), the boss teams in hzla's damage calc (read as JSON, never executed)

## Roadmap

All six planned features are in:

1. **Types** – full type chart and per-typing matchups
2. **Dex** – Pokémon, moves, abilities, items, learnsets, evolutions
3. **Team Builder** – legal sets, coverage analysis, Showdown import/export
4. **Planner** – Smogon usage, sets, and sample teams; romhack trainer battles
5. **Calc** – `@smogon/calc` damage calculator and threat checks against the meta or a game's bosses (romhack trainers; every official game's story fights). For a boss Pokémon nothing on your team checks, *How do I beat it?* damage-calcs single changes within the level cap: more levels, evolving, a new move, a held item, or a Pokémon you can get by then
6. **Trainer** – spaced-repetition quizzes on matchups, abilities, moves, counters, and romhack changes

**Battle** runs real battles on Pokémon Showdown's engine (`@pkmn/sim`), with in-game rules (no team preview, the trainer leads with its first Pokémon) and the bag (potions, status heals, Revives, Ethers, X items), which Showdown doesn't have. Fight a boss or another team yourself against an *In-game* AI (plays like the real trainer) or a *Smart* one, hide the opponent's details as the game would, rewind any turn, and ask *What should I do?* (each option played out a couple of dozen times, ranked by win chance); watch two AIs play it out; **Simulate** hundreds of AI-vs-AI battles in background workers for a win rate, per-Pokémon KOs and faints, and replays of any battle; or run a **Gauntlet**, fights back to back (an Elite Four run, say) with HP, PP, status, faints, and the bag carried between them, for your chance to clear it, where runs end, and who carries the team. Singles, Doubles (Gen 3+), and Triples (Gens 5-6). Romhack battles use the hack's own stats, types, and moves. Sprites load from Showdown's sprite server.

The Team Builder has a **Playthrough** mode (every mainline game from Red/Blue to Scarlet/Violet, including the remakes, plus Renegade Platinum and Unbound; Let's Go and Legends: Arceus aren't covered): pick how far you are, and warnings and swap suggestions only use Pokémon you could have by then, evolved as far as the level cap allows.

**TCG** is a separate section for the Pokémon Trading Card Game (paper and TCG Live), with its own data and none of the video-game rulesets:

- **Rules:** a plain-language guide, written for this app, from setup to deck building, with a search, FAQ and glossary. Links go to the official documents.
- **Cards:** every English card (TCG Pocket excluded) from [TCGdex](https://tcgdex.dev). Filter by format, type, kind and set. Each card page shows its legality in Standard, Expanded and Gym Leader Challenge (and why not), its Prize count and other prints, and links rule terms in its text to the guide.
- Card data: `npm run fetch:tcg` writes `data-src/tcg/`: the set list, a compact search index, and one card-text file per set (loaded on demand and left out of the offline precache). Responses are cached in `node_modules/.cache/tcgdex`, and `--fresh` refetches. Standard legality is worked out from regulation marks (`src/tcg/formats.ts`; bump `firstMark` at each rotation). The newest set, before TCGdex has its marks, is presumed legal. The Expanded and GLC banlists come from Bulbapedia.
- **Decks:** build by search, or paste a list from TCG Live or Limitless. Each deck is checked against its format's rules: 60 cards, copy limits across prints, ACE SPEC, Radiant, the card pool, and GLC's singleton and one-type rules.
  - It's also checked against rules of thumb: draw and search counts, evolution lines, Energy types for its attacks, mulligan rate.
  - You get odds (mulligan, opening draw and search, each card by turn 2, all copies prized), a breakdown of what the cards do, and Prize liability.
  - *Copy for TCG Live* exports the list, saving a text file where the clipboard isn't available.
- **Collection:** the cards you own, per print and finish (normal, holo, reverse, 1st Edition), with set completion. Decks show what you still need; any print that plays the same counts.
- Decks and the collection are synced and backed up like teams (`pokeplanner:tcg-decks`, `pokeplanner:tcg-collection`).
- **Prices:** TCGplayer (US) and Cardmarket (EU, converted at the ECB rate) side by side, with their average and spread, for every finish of a card. Live prices come from TCGdex for the cards you open (cached a day, kept out of sync). Deck costs, the cost to finish a deck from your collection, cheaper prints of the same card, and collection value use a TCGplayer snapshot: `npm run fetch:prices` (tcgcsv.com, run after `fetch:tcg`; about 450 requests, cached for the day). PriceCharting and eBay sold prices need paid or approved access, so they aren't in.
- **Meta:** popular decks in Standard, Expanded and GLC from recent online tournaments on [Limitless](https://play.limitlesstcg.com/): archetypes by share, win rate or cost, with what share of an archetype's lists play each card and how many copies they usually run. Each archetype has its best-finishing lists, which start a deck in one tap, as listed or as a **budget version** (each card swapped for its cheapest print that plays the same). Data: `npm run fetch:meta` (after `fetch:tcg`; no key needed; it paces itself to Limitless's 50 requests per 5 minutes and caches finished events in `node_modules/.cache/limitless`). Player names aren't kept.
- **Weekly refresh:** `.github/workflows/tcg-data.yml` runs `fetch:tcg`, `fetch:prices` and `fetch:meta` every Monday, commits what changed and redeploys. It won't commit if the card pool or prices shrink by more than 5%, or decklists by half. Bulbapedia blocks GitHub's runners, so banlists only refresh on local runs.
- **Suggestions** (in each deck):
  - The deck is matched to its closest archetype (or one you pick) and compared with its tournament lists: core cards you're missing or play fewer of, and cards those lists rarely play.
  - Roles the deck is short on (draw, Pokémon search, switching, gust) get the cards the format actually plays for them.
  - Cards that are illegal, unowned or pricey get same-role replacements, ranked owned first, then popular, then cheap.
  - Every item has a one-tap fix.

Ideas next: Unbound move tutors and custom-ability descriptions, Renegade Platinum evolution changes and encounters, a Pokémon Champions ruleset.

## Devices: sync, install, Android

**Sync.** Backup → *Sync between devices*: paste a GitHub token with only the **Gists: Read and write** permission on each device. Teams, quiz progress, and settings sync through one private gist (newer edit wins per team; deletions stick). The token is stored in that browser only and is never written into backups or the gist.

**Install the website.** Open the site on a phone and use *Add to Home screen* / *Install app*. It then opens like an app and works offline.

**Android app (Obtainium).** Pushing a version tag builds a signed APK and publishes it as a GitHub Release:

```sh
git tag v1.0.0 && git push origin v1.0.0
```

In Obtainium, *Add App* → `https://github.com/TylerRCarroll/pokemon-assistant`. It installs the APK from the latest release and picks up new ones.

One-time signing setup (every release must be signed with the same key, or Android refuses the update). In Git Bash, in a folder outside the repo, choose a password and run:

```sh
openssl req -x509 -newkey rsa:4096 -nodes -keyout key.pem -out cert.pem -days 10000 -subj "/CN=PokePlanner"
openssl pkcs12 -export -inkey key.pem -in cert.pem -name pokeplanner -out pokeplanner-release.p12
base64 -w0 pokeplanner-release.p12 > keystore-base64.txt
rm key.pem cert.pem
```

Then in the repo's *Settings → Secrets and variables → Actions*, add:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | contents of `keystore-base64.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | the export password you chose |
| `ANDROID_KEY_ALIAS` | `pokeplanner` |
| `ANDROID_KEY_PASSWORD` | the same password |

Back up `pokeplanner-release.p12` and its password somewhere safe (a password manager), then delete `keystore-base64.txt`. If the key is lost, installed copies can't be updated and must be uninstalled first.

Icons and splash screens come from `assets/icon.svg` (`npm run icons`).

## Credits

- Pokémon TCG card data and scans: [TCGdex](https://tcgdex.dev). Banlists: Bulbapedia.

Game data from [Pokémon Showdown](https://github.com/smogon/pokemon-showdown) via `@pkmn`. Unbound data from the Unbound community documentation, Skeli's Dynamic Pokémon Expansion, and hzla's Unbound calc. Pokémon is © Nintendo / Game Freak / The Pokémon Company. This is a non-commercial fan project.
