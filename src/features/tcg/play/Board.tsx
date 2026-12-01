// The game board: both sides' Pokémon, the viewer's hand, what they can do, and any question they're being asked
import { useEffect, useMemo, useRef, useState } from 'react';
import { card as cardBox } from '../../../components/ui';
import { cardOf, pokemonOf, top } from '../../../tcg/sim/cards';
import { actionCard, describe, spotName } from '../../../tcg/sim/describe';
import { legalActions, retreatCost, toAct } from '../../../tcg/sim/game';
import { maxHp, providesOf } from '../../../tcg/sim/mods';
import { ACTIVE } from '../../../tcg/sim/types';
import type { Action, Db, GameState, Player, Prompt, Slot, Spot, Uid } from '../../../tcg/sim/types';
import type { EnergyType } from '../../../tcg/types';
import { CardImage, EnergyIcon } from '../bits';
import { ZoomProvider } from './Zoom';
import { useZoom } from './zoomContext';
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

  const act = (a: Action) => {
    setSelected(undefined);
    onAction(a);
  };
  const myTurn = s.phase === 'play' && !s.pending && canAct && acting === viewer;
  /** Tapping a card selects it (the action list below narrows to it) and offers its actions in the pop-up */
  const select = (uid: Uid) => {
    setSelected(uid);
    const mine = myTurn ? relatedActions(s, actions, uid) : [];
    return mine.length
      ? (close: () => void) =>
          mine.map((a, i) => (
            <button
              key={i}
              className={`${a.type === 'attack' ? primary : button} text-left`}
              onClick={() => {
                close();
                act(a);
              }}
            >
              {describe(s, db, a)}
            </button>
          ))
      : undefined;
  };

  return (
    <ZoomProvider s={s} db={db} tcg={tcg}>
    <div className="space-y-3">
      <Side s={s} db={db} tcg={tcg} player={them} name={names[them]} top selected={selected} onSelect={select} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-slate-500">
          Turn {s.turn} · {s.phase === 'over' ? 'game over' : `${names[s.current]} to play`}
        </span>
        {s.stadium && <StadiumBadge s={s} db={db} uid={s.stadium.uid} />}
      </div>
      <Side s={s} db={db} tcg={tcg} player={viewer} name={names[viewer]} selected={selected} onSelect={select} />
      <Hand s={s} db={db} tcg={tcg} player={viewer} selected={selected} onSelect={select} />

      {s.phase === 'setup' && canAct && acting === viewer && <SetupPicker s={s} db={db} tcg={tcg} player={viewer} onDone={act} />}
      {s.pending && canAct && s.pending.player === viewer && <PromptPanel key={s.log.length} s={s} db={db} tcg={tcg} prompt={s.pending} onAnswer={act} />}
      {s.phase === 'play' && !s.pending && canAct && acting === viewer && (
        <Actions s={s} db={db} actions={actions} selected={selected} onAction={act} />
      )}
    </div>
    </ZoomProvider>
  );
}

function StadiumBadge({ s, db, uid }: { s: GameState; db: Db; uid: Uid }) {
  const zoom = useZoom();
  return (
    <button onClick={() => zoom({ uid })} className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200">
      Stadium: {cardOf(s, db, uid).name}
    </button>
  );
}

/** The actions about one card: playing it from the hand, or what a Pokémon in play can do or have done to it */
function relatedActions(s: GameState, actions: Action[], uid: Uid): Action[] {
  const p = s.players[s.current];
  const spot = p.active && top(p.active) === uid ? ACTIVE : p.bench.findIndex((b) => top(b) === uid);
  const inPlay = spot === ACTIVE || spot >= 0;
  return actions.filter(
    (a) =>
      a.type !== 'end' &&
      (actionCard(s, a) === uid ||
        (inPlay && 'spot' in a && a.spot === spot && a.type !== 'ability') ||
        (inPlay && a.type === 'ability' && a.spot === spot) ||
        (spot === ACTIVE && (a.type === 'attack' || a.type === 'retreat'))),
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
  onSelect: Select;
}) {
  const p = s.players[player];
  const zoom = useZoom();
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
          {p.discard.length
            ? p.discard.map((u) => (
                <button key={u} onClick={() => zoom({ uid: u })} className="rounded bg-slate-100 px-1.5 py-0.5 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700">
                  {cardOf(s, db, u).name}
                </button>
              ))
            : 'Empty'}
        </div>
      )}
    </section>
  );
}

const CONDITION: Record<string, string> = { asleep: 'Asleep', paralyzed: 'Paralyzed', confused: 'Confused', poisoned: 'Poisoned', burned: 'Burned' };
/** Select a card; returns the buttons the pop-up offers for it, if any */
type Select = (uid: Uid) => ((close: () => void) => React.ReactNode) | undefined;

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
  onSelect: Select;
}) {
  const zoom = useZoom();
  const uid = top(slot);
  const t = { slot, owner, spot };
  const hp = maxHp(s, db, t);
  const left = Math.max(0, hp - slot.damage);
  /** an attached card: its own pop-up, not the Pokémon's */
  const attached = (u: Uid) => (e: React.MouseEvent) => {
    e.stopPropagation();
    zoom({ uid: u, inPlay: t });
  };
  return (
    <button
      onClick={() => zoom({ uid, inPlay: t, controls: onSelect(uid) })}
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
          <span key={e} role="button" tabIndex={-1} onClick={attached(e)}>
            <EnergyChip s={s} db={db} t={t} uid={e} />
          </span>
        ))}
      </div>
      {slot.tool !== undefined && (
        <div role="button" tabIndex={-1} onClick={attached(slot.tool)} className="truncate text-[10px] text-slate-500 underline decoration-dotted">
          🔧 {cardOf(s, db, slot.tool).name}
        </div>
      )}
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

function Hand({ s, db, tcg, player, selected, onSelect }: { s: GameState; db: Db; tcg: TcgData; player: Player; selected?: Uid; onSelect: Select }) {
  const zoom = useZoom();
  const hand = s.players[player].hand;
  return (
    <section>
      <div className="mb-1 text-xs text-slate-500">Your hand ({hand.length})</div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {hand.map((u) => (
          <button key={u} onClick={() => zoom({ uid: u, controls: onSelect(u) })} className={`w-16 shrink-0 rounded p-0.5 ${selected === u ? 'ring-2 ring-blue-500' : ''}`} title={cardOf(s, db, u).name}>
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
  const about = selected === undefined ? actions : relatedActions(s, actions, selected);
  const always = actions.filter((a) => a.type === 'attack' || a.type === 'end');
  const rest = about.filter((a) => a.type !== 'attack' && a.type !== 'end');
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
        {selected === undefined ? 'Tap a card to read it and see what you can do with it.' : `${cardOf(s, db, selected).name}:`}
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
  const zoom = useZoom();
  const makeActive = (u: Uid) => {
    setActive(u);
    setBench((b) => b.filter((x) => x !== u));
  };
  const toggleBench = (u: Uid) => setBench((b) => (b.includes(u) ? b.filter((x) => x !== u) : [...b, u]));
  const canBench = (u: Uid) => active !== u && (bench.includes(u) || bench.length < 5);
  return (
    <section className={`${cardBox} space-y-2 p-2 text-sm`}>
      <div className="font-semibold">Choose your Active Pokémon, then any Basic Pokémon for your Bench</div>
      <div className="flex flex-wrap gap-2">
        {basics.map((u) => (
          <div key={u} className="w-24">
            <button
              className="w-full"
              onClick={() =>
                zoom({
                  uid: u,
                  controls: (close) => (
                    <>
                      <button className={primary} disabled={active === u} onClick={() => (makeActive(u), close())}>
                        Make Active
                      </button>
                      <button className={button} disabled={!canBench(u)} onClick={() => (toggleBench(u), close())}>
                        {bench.includes(u) ? 'Take off the Bench' : 'Put on the Bench'}
                      </button>
                    </>
                  ),
                })
              }
            >
              <Pic s={s} db={db} tcg={tcg} uid={u} className={active === u ? 'ring-2 ring-blue-500' : bench.includes(u) ? 'ring-2 ring-emerald-500' : ''} />
            </button>
            <div className="mt-1 text-center text-[11px] text-slate-500">{active === u ? 'Active' : bench.includes(u) ? 'Bench' : '\u00a0'}</div>
            <div className="mt-1 flex flex-col gap-1">
              <button className={`${button} w-full px-1 py-1 text-xs`} disabled={active === u} onClick={() => makeActive(u)}>
                Active
              </button>
              <button className={`${button} w-full px-1 py-1 text-xs`} disabled={!canBench(u)} onClick={() => toggleBench(u)}>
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
  const zoom = useZoom();
  // a question needs an answer before anything else happens: bring it into view
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    // after the screen settles (a closing pop-up can cancel a scroll started now); instant, so nothing interrupts it
    const frame = requestAnimationFrame(() => {
      const r = panel.current?.getBoundingClientRect();
      if (r && (r.top < 0 || r.bottom > window.innerHeight)) panel.current?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  if (prompt.kind === 'promote') {
    return (
      <section ref={panel} className={`${cardBox} space-y-2 border-2 border-blue-500 p-2 text-sm`}>
        <div className="font-semibold">Choose your new Active Pokémon</div>
        <div className="flex flex-wrap gap-2">
          {s.players[prompt.player].bench.map((b, i) => (
            <button
              key={b.stack[0]}
              className="w-20"
              onClick={() =>
                zoom({
                  uid: top(b),
                  inPlay: { slot: b, owner: prompt.player, spot: i },
                  controls: (close) => (
                    <button className={primary} onClick={() => (close(), onAnswer({ type: 'promote', player: prompt.player, to: i }))}>
                      Send out {pokemonOf(s, db, b).name}
                    </button>
                  ),
                })
              }
            >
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
    <section ref={panel} className={`${cardBox} space-y-2 border-2 border-blue-500 p-2 text-sm`}>
      <div className="font-semibold">{prompt.title}</div>
      <div className="text-xs text-slate-500">
        {prompt.min === prompt.max ? `Choose ${prompt.max}` : `Choose ${prompt.min ? `${prompt.min} to ` : 'up to '}${prompt.max}`}
        {prompt.from !== 'options' && ': tap a card to read it, then "Choose this".'}
      </div>
      {prompt.from !== 'options' && picks.length > 0 && (
        <div className="text-xs">
          Chosen:{' '}
          {picks.map((o) => (prompt.from === 'cards' ? cardOf(s, db, o).name : spotName(s, db, prompt.owner!, o))).join(', ')}
        </div>
      )}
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
            <button
              key={o}
              onClick={() => {
                const slot = prompt.from === 'spots' ? (o === ACTIVE ? s.players[prompt.owner!].active : s.players[prompt.owner!].bench[o]) : undefined;
                zoom({
                  uid: slot ? top(slot) : o,
                  inPlay: slot && { slot, owner: prompt.owner!, spot: o },
                  controls: (close) => (
                    <button className={picks.includes(o) ? button : primary} onClick={() => (toggle(o), close())}>
                      {picks.includes(o) ? 'Remove from your choice' : 'Choose this'}
                    </button>
                  ),
                });
              }}
              className={`w-16 rounded p-0.5 ${picks.includes(o) ? 'ring-2 ring-blue-500' : ''}`}
            >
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
            <button key={u} className="w-16 p-0.5 opacity-30" title="Can't be chosen" onClick={() => zoom({ uid: u })}>
              <Pic s={s} db={db} tcg={tcg} uid={u} />
            </button>
          ))}
        </div>
      )}
      {prompt.from !== 'options' && (
        <button className={picks.length || prompt.min > 0 ? primary : button} disabled={!ok} onClick={() => onAnswer({ type: 'choose', player: prompt.player, picks })}>
          {picks.length ? `Confirm ${picks.length} ${picks.length === 1 ? 'choice' : 'choices'}` : prompt.min > 0 ? 'Confirm' : 'Take nothing'}
        </button>
      )}
    </section>
  );
}
