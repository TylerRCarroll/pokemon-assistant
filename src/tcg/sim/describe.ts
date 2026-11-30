// Plain-language labels for actions, for the Play screen and (later) the after-action report
import { cardOf, pokemonOf } from './cards';
import { slotAt } from './zones';
import { ACTIVE } from './types';
import type { Action, Db, GameState, Player, Spot } from './types';

export function spotName(s: GameState, db: Db, player: Player, spot: Spot): string {
  const slot = slotAt(s, player, spot);
  if (!slot) return spot === ACTIVE ? 'the Active Spot' : 'the Bench';
  return `${pokemonOf(s, db, slot).name}${spot === ACTIVE ? ' (Active)' : ''}`;
}

/** What an action does, from the acting player's side ("Attach Basic Fire Energy to Charmander") */
export function describe(s: GameState, db: Db, a: Action): string {
  const me = s.current;
  const name = (uid: number) => cardOf(s, db, uid).name;
  switch (a.type) {
    case 'setup':
      return `Start with ${name(a.active)}${a.bench.length ? `, bench ${a.bench.map(name).join(', ')}` : ''}`;
    case 'bench':
      return `Bench ${name(a.card)}`;
    case 'evolve':
      return `Evolve ${spotName(s, db, me, a.spot)} into ${name(a.card)}`;
    case 'attach':
      return `Attach ${name(a.card)} to ${spotName(s, db, me, a.spot)}`;
    case 'trainer':
      return a.spot === undefined ? `Play ${name(a.card)}` : `Attach ${name(a.card)} to ${spotName(s, db, me, a.spot)}`;
    case 'retreat':
      return `Retreat to ${spotName(s, db, me, a.to)}${a.energy.length ? ` (discard ${a.energy.map(name).join(', ')})` : ''}`;
    case 'ability': {
      const slot = slotAt(s, me, a.spot);
      const c = slot && pokemonOf(s, db, slot);
      if (a.index === -1 && slot?.tool !== undefined) return `Use ${cardOf(s, db, slot.tool).name}'s VSTAR Power (${c?.name ?? '?'})`;
      return `Use ${c?.abilities?.[a.index]?.name ?? 'Ability'} (${c?.name ?? '?'})`;
    }
    case 'handAbility': {
      const c = cardOf(s, db, a.card);
      return `Use ${c.abilities?.[0]?.name ?? 'Ability'} from your hand (${c.name})`;
    }
    case 'stadium':
      return `Use ${s.stadium ? name(s.stadium.uid) : 'the Stadium'}`;
    case 'attack': {
      const owner = a.from === undefined ? s.players[me].active : s.players[me].bench[a.from];
      const atk = owner && pokemonOf(s, db, owner).attacks?.[a.index];
      const via = a.from === undefined ? '' : ` (from ${pokemonOf(s, db, owner!).name})`;
      return `Attack: ${atk?.name ?? '?'}${atk?.damage ? ` ${atk.damage}` : ''}${via}`;
    }
    case 'end':
      return 'End turn';
    case 'promote':
      return `Send out ${spotName(s, db, a.player, a.to)}`;
    case 'choose': {
      const q = s.pending?.kind === 'choose' ? s.pending : undefined;
      const what = !a.picks.length
        ? 'nothing'
        : a.picks
            .map((p) => (q?.from === 'cards' ? name(p) : q?.from === 'spots' ? spotName(s, db, q.owner ?? me, p) : (q?.labels?.[p] ?? String(p))))
            .join(', ');
      // the question gives the answer its meaning ("Choose a Basic Pokémon for your Bench: Dreepy")
      return q ? `${q.title.replace(/\?$/, '')}: ${what}` : `Choose ${what}`;
    }
  }
}

/** Which card an action is about, so tapping a card can show its actions */
export function actionCard(s: GameState, a: Action): number | undefined {
  switch (a.type) {
    case 'bench':
    case 'evolve':
    case 'attach':
    case 'trainer':
    case 'handAbility':
      return a.card;
    case 'ability': {
      const slot = slotAt(s, s.current, a.spot);
      return slot?.stack[slot.stack.length - 1];
    }
    default:
      return undefined;
  }
}
