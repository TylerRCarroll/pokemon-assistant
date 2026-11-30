// The game board: both sides' Pokémon, the viewer's hand, what they can do, and any question they're being asked
import { useMemo, useState } from 'react';
import { card as cardBox } from '../../../components/ui';
import { cardOf, pokemonOf, top } from '../../../tcg/sim/cards';
import { actionCard, describe, spotName } from '../../../tcg/sim/describe';
import { legalActions, retreatCost, toAct } from '../../../tcg/sim/game';
import { maxHp, providesOf } from '../../../tcg/sim/mods';
import { ACTIVE } from '../../../tcg/sim/types';
import type { Action, Db, GameState, Player, Prompt, Slot, Spot, Uid } from '../../../tcg/sim/types';
import type { EnergyType } from '../../../tcg/types';
import { CardImage, EnergyIcon } from '../bits';
import type { TcgData } from '../useTcg';

export const button =
  'rounded border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800';
export const primary = 'rounded bg-blue-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40';

export interface BoardProps {
  s: GameState;
  db: Db;
  tcg: TcgData;
  /** whose side is at the bottom, and whose hand is shown */
  viewer: Player;
  /** names for the two players */
  names: [string, string];
  /** whether the viewer may act now (not the computer's turn, not a covered hand) */
  canAct: boolean;
  onAction: (a: Action) => void;
}

/** A card's picture: from the search index when it's a real card, a text stand-in otherwise */
function Pic({ s, db, tcg, uid, className = '' }: { s: GameState; db: Db; tcg: TcgData; uid: Uid; className?: string }) {
  const id = s.cards[uid];
  const row = tcg.byId.get(id);
  return <CardImage card={row ?? { set: '', number: '', name: cardOf(s, db, uid).name }} className={className} />;
}

export function Board({ s, db, tcg, viewer, names, canAct, onAction }: BoardProps) {
  const [selected, setSelected] = useState<Uid | undefined>();
  const actions = useMemo(() => (canAct ? legalActions(s, db) : []), [s, db, canAct]);
  const them = (viewer === 0 ? 1 : 0) as Player;
  const acting = toAct(s);

  const select = (uid: Uid) => setSelected((x) => (x === uid ? undefined : uid));
  const act = (a: Action) => {
    setSelected(undefined);
    onAction(a);
  };

  return (
    <div className="space-y-3">
      <Side s={s} db={db} tcg={tcg} player={them} name={names[them]} top selected={selected} onSelect={select} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-slate-500">
          Turn {s.turn} · {s.phase === 'over' ? 'game over' : `${names[s.current]} to play`}
        </span>
        {s.stadium && (
          <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200">
            Stadium: {cardOf(s, db, s.stadium.uid).name}
          </span>
        )}
      </div>
      <Side s={s} db={db} tcg={tcg} player={viewer} name={names[viewer]} selected={selected} onSelect={select} />
      <Hand s={s} db={db} tcg={tcg} player={viewer} selected={selected} onSelect={select} />

      {s.phase === 'setup' && canAct && acting === viewer && <SetupPicker s={s} db={db} tcg={tcg} player={viewer} onDone={act} />}
      {s.pending && canAct && s.pending.player === viewer && <PromptPanel key={s.log.length} s={s} db={db} tcg={tcg} prompt={s.pending} onAnswer={act} />}
      {s.phase === 'play' && !s.pending && canAct && acting === viewer && (
        <Actions s={s} db={db} actions={actions} selected={selected} onAction={act} />
      )}
    </div>
  );
}

// ---- a player's side ---------------------------------------------------------------------------------------------

function Side({
  s,
  db,
  tcg,
  player,
  name,
  top: isTop = false,
  selected,
  onSelect,
}: {
  s: GameState;
  db: Db;
  tcg: TcgData;
  player: Player;
  name: string;
  top?: boolean;
  selected?: Uid;
  onSelect: (uid: Uid) => void;
}) {
  const p = s.players[player];
  const [showDiscard, setShowDiscard] = useState(false);
  const stats = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
      <span className="font-semibold text-slate-900 dark:text-slate-100">{name}</span>
      <span title="Prize cards left">🏆 {p.prizes.length}</span>
      <span>Deck {p.deck.length}</span>
      <span>Hand {p.hand.length}</span>
      <button className="underline decoration-dotted" onClick={() => setShowDiscard(!showDiscard)}>
        Discard {p.discard.length}
      </button>
      {p.lostZone.length > 0 && <span>Lost Zone {p.lostZone.length}</span>}
    </div>
  );
  const active = (
    <div className="flex items-end gap-2">
      {p.active ? (
        <Mon s={s} db={db} tcg={tcg} slot={p.active} owner={player} spot={ACTIVE} big selected={selected} onSelect={onSelect} />
      ) : (
        <div className="flex h-28 w-20 items-center justify-center rounded border border-dashed border-slate-300 text-xs text-slate-400 dark:border-slate-700">Active</div>
      )}
      <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto pb-1">
        {p.bench.map((b, i) => (
          <Mon key={b.stack[0]} s={s} db={db} tcg={tcg} slot={b} owner={player} spot={i} selected={selected} onSelect={onSelect} />
        ))}
      </div>
    </div>
  );
  return (
    <section className={`${cardBox} space-y-2 p-2`}>
      {isTop ? (
        <>
          {stats}
          {active}
        </>
      ) : (
        <>
          {active}
          {stats}
        </>
      )}
      {showDiscard && (
        <div className="flex flex-wrap gap-1 text-xs">
          {p.discard.length ? p.discard.map((u) => <span key={u} className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">{cardOf(s, db, u).name}</span>) : 'Empty'}
        </div>
      )}
    </section>
  );
}

const CONDITION: Record<string, string> = { asleep: 'Asleep', paralyzed: 'Paralyzed', confused: 'Confused', poisoned: 'Poisoned', burned: 'Burned' };

function Mon({
  s,
  db,
  tcg,
  slot,
  owner,
  spot,
  big = false,
  selected,
  onSelect,
}: {
  s: GameState;
  db: Db;
  tcg: TcgData;
  slot: Slot;
  owner: Player;
  spot: Spot;
  big?: boolean;
  selected?: Uid;
  onSelect: (uid: Uid) => void;
}) {
  const uid = top(slot);
  const t = { slot, owner, spot };
  const hp = maxHp(s, db, t);
  const left = Math.max(0, hp - slot.damage);
  return (
    <button
      onClick={() => onSelect(uid)}
      className={`shrink-0 rounded p-0.5 text-left ${selected === uid ? 'ring-2 ring-blue-500' : ''} ${big ? 'w-24' : 'w-16'}`}
      title={pokemonOf(s, db, slot).name}
    >
      <Pic s={s} db={db} tcg={tcg} uid={uid} />
      <div className="mt-0.5 h-1.5 overflow-hidden rounded bg-slate-200 dark:bg-slate-700">
        <div className={`h-full ${left / hp > 0.5 ? 'bg-green-500' : left / hp > 0.2 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${(100 * left) / hp}%` }} />
      </div>
      <div className="text-[11px] leading-tight tabular-nums">
        {left}/{hp}
      </div>
      <div className="flex flex-wrap gap-0.5">
        {slot.energy.map((e) => (
          <EnergyChip key={e} s={s} db={db} t={t} uid={e} />
        ))}
      </div>
      {slot.tool !== undefined && <div className="truncate text-[10px] text-slate-500">🔧 {cardOf(s, db, slot.tool).name}</div>}
      {slot.conditions.length > 0 && <div className="text-[10px] font-semibold text-purple-700 dark:text-purple-300">{slot.conditions.map((c) => CONDITION[c]).join(', ')}</div>}
    </button>
  );
}

function EnergyChip({ s, db, t, uid }: { s: GameState; db: Db; t: { slot: Slot; owner: Player; spot: Spot }; uid: Uid }) {
  const c = cardOf(s, db, uid);
  const units = providesOf(s, db, t, uid);
  if (c.basicEnergy && units.length === 1) return <EnergyIcon type={units[0] as EnergyType} size={14} />;
  return (
    <span title={`${c.name}: provides ${units.join(', ') || 'nothing'}`} className="rounded bg-slate-200 px-1 text-[9px] font-semibold dark:bg-slate-700">
      {c.name.replace(/ Energy$/, '').slice(0, 8)}
    </span>
  );
}

function Hand({ s, db, tcg, player, selected, onSelect }: { s: GameState; db: Db; tcg: TcgData; player: Player; selected?: Uid; onSelect: (uid: Uid) => void }) {
  const hand = s.players[player].hand;
  return (
    <section>
      <div className="mb-1 text-xs text-slate-500">Your hand ({hand.length})</div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {hand.map((u) => (
          <button key={u} onClick={() => onSelect(u)} className={`w-16 shrink-0 rounded p-0.5 ${selected === u ? 'ring-2 ring-blue-500' : ''}`} title={cardOf(s, db, u).name}>
            <Pic s={s} db={db} tcg={tcg} uid={u} />
          </button>
        ))}
      </div>
    </section>
  );
}

// ---- what you can do ---------------------------------------------------------------------------------------------

function Actions({ s, db, actions, selected, onAction }: { s: GameState; db: Db; actions: Action[]; selected?: Uid; onAction: (a: Action) => void }) {
  // a selected Pokémon in play also shows what can be done *to* it (attach, evolve, Tools)
  const spotOfSelected = (() => {
    const p = s.players[s.current];
    if (p.active && top(p.active) === selected) return ACTIVE;
    const i = p.bench.findIndex((b) => top(b) === selected);
    return i >= 0 ? i : undefined;
  })();
  const about = (a: Action) =>
    selected === undefined ||
    actionCard(s, a) === selected ||
    (spotOfSelected !== undefined && 'spot' in a && a.spot === spotOfSelected && a.type !== 'ability') ||
    (spotOfSelected === ACTIVE && (a.type === 'attack' || a.type === 'retreat'));
  const always = actions.filter((a) => a.type === 'attack' || a.type === 'end');
  const rest = actions.filter((a) => a.type !== 'attack' && a.type !== 'end' && about(a));
  const cost = retreatCost(s, db, s.current);
  return (
    <section className={`${cardBox} space-y-2 p-2`}>
      <div className="flex flex-wrap gap-1">
        {always.map((a, i) => (
          <button key={i} onClick={() => onAction(a)} className={a.type === 'end' ? button : primary}>
            {describe(s, db, a)}
          </button>
        ))}
      </div>
      <div className="text-xs text-slate-500">
        {selected === undefined ? 'Tap a card to see what you can do with it.' : `${cardOf(s, db, selected).name}:`}
        {cost > 0 && selected === undefined && ` Retreat Cost ${cost}.`}
      </div>
      <div className="flex flex-col gap-1">
        {rest.length ? (
          rest.map((a, i) => (
            <button key={i} onClick={() => onAction(a)} className={`${button} text-left`}>
              {describe(s, db, a)}
            </button>
          ))
        ) : (
          <span className="text-sm text-slate-500">{selected === undefined ? 'Nothing else to do: attack or end your turn.' : 'Nothing to do with this card right now.'}</span>
        )}
      </div>
    </section>
  );
}

/** Choosing the opening Active and Bench Pokémon */
function SetupPicker({ s, db, tcg, player, onDone }: { s: GameState; db: Db; tcg: TcgData; player: Player; onDone: (a: Action) => void }) {
  const basics = s.players[player].hand.filter((u) => cardOf(s, db, u).category === 'Pokemon' && cardOf(s, db, u).stage === 'Basic');
  const [active, setActive] = useState<Uid | undefined>(basics[0]);
  const [bench, setBench] = useState<Uid[]>([]);
  return (
    <section className={`${cardBox} space-y-2 p-2 text-sm`}>
      <div className="font-semibold">Choose your Active Pokémon, then any Basic Pokémon for your Bench</div>
      <div className="flex flex-wrap gap-2">
        {basics.map((u) => (
          <div key={u} className="w-20">
            <Pic s={s} db={db} tcg={tcg} uid={u} className={active === u ? 'ring-2 ring-blue-500' : bench.includes(u) ? 'ring-2 ring-emerald-500' : ''} />
            <div className="mt-1 flex gap-1">
              <button
                className={`${button} px-1 py-0.5 text-xs`}
                onClick={() => {
                  setActive(u);
                  setBench((b) => b.filter((x) => x !== u));
                }}
              >
                Active
              </button>
              <button
                className={`${button} px-1 py-0.5 text-xs`}
                disabled={active === u || (!bench.includes(u) && bench.length >= 5)}
                onClick={() => setBench((b) => (b.includes(u) ? b.filter((x) => x !== u) : [...b, u]))}
              >
                {bench.includes(u) ? 'Unbench' : 'Bench'}
              </button>
            </div>
          </div>
        ))}
      </div>
      <button className={primary} disabled={active === undefined} onClick={() => active !== undefined && onDone({ type: 'setup', player, active, bench })}>
        Start
      </button>
    </section>
  );
}

/** A question from a card effect or the rules: pick cards, Pokémon, or one of a few options */
function PromptPanel({ s, db, tcg, prompt, onAnswer }: { s: GameState; db: Db; tcg: TcgData; prompt: Prompt; onAnswer: (a: Action) => void }) {
  const [picks, setPicks] = useState<number[]>([]);
  if (prompt.kind === 'promote') {
    return (
      <section className={`${cardBox} space-y-2 p-2 text-sm`}>
        <div className="font-semibold">Choose your new Active Pokémon</div>
        <div className="flex flex-wrap gap-2">
          {s.players[prompt.player].bench.map((b, i) => (
            <button key={b.stack[0]} className="w-20" onClick={() => onAnswer({ type: 'promote', player: prompt.player, to: i })}>
              <Pic s={s} db={db} tcg={tcg} uid={top(b)} />
              <div className="text-xs">{pokemonOf(s, db, b).name}</div>
            </button>
          ))}
        </div>
      </section>
    );
  }
  const toggle = (o: number) =>
    setPicks((p) => (p.includes(o) ? p.filter((x) => x !== o) : prompt.max === 1 ? [o] : p.length < prompt.max ? [...p, o] : p));
  const ok = picks.length >= prompt.min && picks.length <= prompt.max;
  const seen = (prompt.seen ?? []).filter((u) => !prompt.options.includes(u));
  return (
    <section className={`${cardBox} space-y-2 border-blue-400 p-2 text-sm dark:border-blue-600`}>
      <div className="font-semibold">{prompt.title}</div>
      <div className="text-xs text-slate-500">
        {prompt.min === prompt.max ? `Choose ${prompt.max}` : `Choose ${prompt.min ? `${prompt.min} to ` : 'up to '}${prompt.max}`}
      </div>
      {prompt.from === 'options' ? (
        <div className="flex flex-wrap gap-1">
          {prompt.options.map((o) => (
            <button key={o} className={primary} onClick={() => onAnswer({ type: 'choose', player: prompt.player, picks: [o] })}>
              {prompt.labels?.[o] ?? o}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex max-h-80 flex-wrap gap-1 overflow-y-auto">
          {prompt.options.map((o) => (
            <button key={o} onClick={() => toggle(o)} className={`w-16 rounded p-0.5 ${picks.includes(o) ? 'ring-2 ring-blue-500' : ''}`}>
              {prompt.from === 'cards' ? (
                <Pic s={s} db={db} tcg={tcg} uid={o} />
              ) : (
                <>
                  <Pic s={s} db={db} tcg={tcg} uid={top((o === ACTIVE ? s.players[prompt.owner!].active : s.players[prompt.owner!].bench[o])!)} />
                  <div className="truncate text-[10px]">{spotName(s, db, prompt.owner!, o)}</div>
                </>
              )}
            </button>
          ))}
          {seen.map((u) => (
            <div key={u} className="w-16 p-0.5 opacity-30" title="Can't be chosen">
              <Pic s={s} db={db} tcg={tcg} uid={u} />
            </div>
          ))}
        </div>
      )}
      {prompt.from !== 'options' && (
        <button className={primary} disabled={!ok} onClick={() => onAnswer({ type: 'choose', player: prompt.player, picks })}>
          {picks.length || prompt.min > 0 ? 'Confirm' : 'Choose nothing'}
        </button>
      )}
    </section>
  );
}
