// Play the card game: practice a deck on your own, or play two decks against each other on one device.
// The game itself is src/tcg/sim; this page picks the decks and shows the board.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { card as cardBox, input } from '../../../components/ui';
import { usePromise } from '../../../lib/usePromise';
import { useDecksStore } from '../../../state/tcg';
import { loadMeta } from '../../../tcg/cards';
import { FORMATS, type FormatId } from '../../../tcg/formats';
import { apply, legalActions, newGame, replay, toAct } from '../../../tcg/sim/game';
import { deckGaps, loadDb, practiceDeck } from '../../../tcg/sim/load';
import type { Action, Db, DeckList, GameRecord, GameState, Player } from '../../../tcg/sim/types';
import { Segmented } from '../bits';
import { useTcg, type TcgData } from '../useTcg';
import { Board, button, primary } from './Board';

type Mode = 'practice' | 'hotseat';
interface DeckOption {
  key: string;
  label: string;
  list: DeckList;
}

const expand = (name: string, cards: { id: string; count: number }[]): DeckList => ({ name, cards: cards.flatMap((c) => Array(c.count).fill(c.id) as string[]) });

export function PlayPage() {
  const tcg = useTcg();
  const decks = useDecksStore((s) => s.decks);
  const [format, setFormat] = useState<FormatId>('standard');
  const { data: meta } = usePromise(() => loadMeta(format), [format]);
  const [mode, setMode] = useState<Mode>('practice');
  const [mine, setMine] = useState('');
  const [theirs, setTheirs] = useState('');
  const [hide, setHide] = useState(true);
  const [game, setGame] = useState<{ db: Db; record: GameRecord; mode: Mode; hide: boolean } | undefined>();
  const [error, setError] = useState<string>();

  const options = useMemo((): DeckOption[] => {
    const own = decks
      .filter((d) => d.cards.reduce((n, c) => n + c.count, 0) === 60)
      .map((d) => ({ key: `deck:${d.id}`, label: `${d.name} (yours)`, list: expand(d.name, d.cards) }));
    const lists = (meta?.archetypes ?? [])
      .map((a) => ({ a, sample: a.samples.find((x) => x.cards.reduce((n, c) => n + c.count, 0) === 60) }))
      .filter((x) => !!x.sample)
      .map(({ a, sample }) => ({ key: `meta:${a.id}`, label: `${a.name} (${(a.share * 100).toFixed(1)}% of the meta)`, list: expand(a.name, sample!.cards) }));
    return [...own, ...lists];
  }, [decks, meta]);
  const pick = (key: string) => options.find((o) => o.key === key) ?? options[0];
  const myDeck = pick(mine);
  const theirDeck = mode === 'practice' ? undefined : pick(theirs);

  // the chosen decks' card data, for the coverage warning now and the game later
  const chosen = [myDeck?.list, theirDeck?.list].filter((d): d is DeckList => !!d);
  const { data: db, loading } = usePromise(() => loadDb(chosen), [myDeck?.key, theirDeck?.key]);

  if (!tcg) return <p className="text-slate-500">Loading cards…</p>;
  if (game) return <Game tcg={tcg} {...game} onExit={() => setGame(undefined)} />;

  const start = () => {
    if (!db || !myDeck) return;
    const record: GameRecord = {
      seed: Math.floor(Math.random() * 2 ** 31),
      decks: [myDeck.list, theirDeck?.list ?? practiceDeck()],
      actions: [],
      first: mode === 'practice' ? 0 : undefined,
    };
    try {
      newGame(db, record);
      setError(undefined);
      setGame({ db, record, mode, hide });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Play</h1>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Play a deck the way it plays at the table. Practice on your own to see how it sets up, or play two decks against each other on one
        device. A computer opponent and a review of your games are on the way.
      </p>
      <section className={`${cardBox} space-y-3 p-3 text-sm`}>
        <Segmented<Mode>
          value={mode}
          onChange={setMode}
          options={[
            { value: 'practice', label: 'Practice alone' },
            { value: 'hotseat', label: 'Two players' },
          ]}
        />
        <label className="flex flex-wrap items-center gap-2">
          <span className="w-24">Tournament lists</span>
          <select value={format} onChange={(e) => setFormat(e.target.value as FormatId)} className={input}>
            {FORMATS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <DeckSelect label={mode === 'practice' ? 'Your deck' : 'Player 1'} value={myDeck?.key ?? ''} options={options} onChange={setMine} />
        {mode === 'hotseat' && (
          <>
            <DeckSelect label="Player 2" value={theirDeck?.key ?? ''} options={options} onChange={setTheirs} />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
              Hide each player's hand between turns (pass the device)
            </label>
          </>
        )}
        {!decks.length && (
          <p className="text-xs text-slate-500">
            Your own 60-card decks appear here too; build one in <Link className="underline" to="/tcg/decks">Decks</Link>.
          </p>
        )}
        {db && chosen.map((d) => <Gaps key={d.name} deck={d} db={db} />)}
        {error && <p className="text-red-600">{error}</p>}
        <button className={primary} disabled={!db || loading || !myDeck} onClick={start}>
          {loading ? 'Loading cards…' : 'Start game'}
        </button>
      </section>
    </div>
  );
}

function DeckSelect({ label, value, options, onChange }: { label: string; value: string; options: DeckOption[]; onChange: (k: string) => void }) {
  return (
    <label className="flex flex-wrap items-center gap-2">
      <span className="w-24">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${input} min-w-0 flex-1`}>
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Which cards in a deck the simulator can't fully play yet */
function Gaps({ deck, db }: { deck: DeckList; db: Db }) {
  const gaps = deckGaps(deck, db);
  if (!gaps.length) return <p className="text-xs text-emerald-700 dark:text-emerald-400">✓ Every card in {deck.name} is fully simulated.</p>;
  return (
    <details className="text-xs text-amber-800 dark:text-amber-300">
      <summary>
        {gaps.reduce((n, g) => n + g.copies, 0)} cards in {deck.name} aren't fully simulated yet
      </summary>
      <ul className="ml-4 list-disc">
        {gaps.map((g) => (
          <li key={g.name}>
            {g.copies}× {g.name}: {g.gaps.join('; ')}
          </li>
        ))}
      </ul>
      <p className="mt-1">Unsimulated Trainers can't be played; unsimulated attacks only do their printed damage.</p>
    </details>
  );
}

// ---- the game ------------------------------------------------------------------------------------------------------

/** The practice opponent's move: put one Target in the Active Spot, then just end its turns */
function practiceMove(s: GameState, db: Db): Action {
  const options = legalActions(s, db);
  const setup = options.find((a) => a.type === 'setup');
  if (setup?.type === 'setup') return { ...setup, bench: [] };
  return options.find((a) => a.type === 'end') ?? options[0];
}

function Game({ tcg, db, record: start, mode, hide, onExit }: { tcg: TcgData; db: Db; record: GameRecord; mode: Mode; hide: boolean; onExit: () => void }) {
  const [record, setRecord] = useState(start);
  const [s, setS] = useState(() => newGame(db, start));
  const [problem, setProblem] = useState<string>();
  // who has seen the board since the device was passed (two players, hidden hands)
  const [shownTo, setShownTo] = useState<Player | undefined>(mode === 'practice' || !hide ? 0 : undefined);
  const human = (p: Player | undefined) => p !== undefined && (mode === 'hotseat' || p === 0);
  const acting = toAct(s);
  const viewer: Player = mode === 'practice' ? 0 : (acting ?? s.current);
  const names: [string, string] = mode === 'practice' ? ['You', 'Practice'] : [record.decks[0].name, record.decks[1].name];

  const act = (a: Action) => {
    const next = structuredClone(s);
    try {
      apply(next, db, a);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return;
    }
    setProblem(undefined);
    setS(next);
    setRecord((r) => ({ ...r, actions: [...r.actions, a] }));
  };

  // the practice opponent plays itself
  useEffect(() => {
    if (acting === undefined || human(acting)) return;
    const t = setTimeout(() => act(practiceMove(s, db)), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);

  // passing the device: cover the board when the other player has to act
  const covered = mode === 'hotseat' && hide && acting !== undefined && shownTo !== acting;

  /** Take back your last move (and the practice opponent's moves after it) */
  const undo = () => {
    const actors = actorsOf(db, record);
    let n = record.actions.length;
    while (n > 0 && !human(actors[n - 1])) n--;
    if (n > 0) n--;
    const back = { ...record, actions: record.actions.slice(0, n) };
    setRecord(back);
    setS(replay(db, back));
    setProblem(undefined);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className={button} onClick={onExit}>
          ← New game
        </button>
        <button className={button} onClick={undo} disabled={!record.actions.length}>
          Undo
        </button>
        <CopyGame record={record} />
      </div>
      {s.phase === 'over' && (
        <div className={`${cardBox} border-blue-400 p-3 text-sm font-semibold`}>
          {s.winner === 'draw' ? "It's a draw." : `${names[s.winner as Player]} won.`} {s.reason}
        </div>
      )}
      {problem && <p className="text-sm text-red-600">{problem}</p>}
      {covered ? (
        <div className={`${cardBox} space-y-3 p-6 text-center`}>
          <p className="text-lg font-semibold">Pass to {names[acting!]}</p>
          <button className={primary} onClick={() => setShownTo(acting)}>
            I'm {names[acting!]}: show my hand
          </button>
        </div>
      ) : (
        <Board s={s} db={db} tcg={tcg} viewer={viewer} names={names} canAct={human(acting)} onAction={act} />
      )}
      <Log s={s} names={names} />
    </div>
  );
}

/** Who took each action in a game, by replaying it */
function actorsOf(db: Db, record: GameRecord): (Player | undefined)[] {
  const s = newGame(db, record);
  return record.actions.map((a) => {
    const who = toAct(s);
    apply(s, db, a);
    return who;
  });
}

function Log({ s, names }: { s: GameState; names: [string, string] }) {
  const entries = s.log.slice(-60).reverse();
  return (
    <details className={`${cardBox} p-2 text-sm`} open>
      <summary className="cursor-pointer font-semibold">Game log</summary>
      <ol className="mt-1 max-h-72 space-y-0.5 overflow-y-auto">
        {entries.map((e, i) => (
          <li key={s.log.length - i} className="text-slate-700 dark:text-slate-300">
            <span className="text-xs text-slate-400">T{e.turn} </span>
            {e.player !== undefined && <span className="font-medium">{names[e.player]}: </span>}
            {e.text}
          </li>
        ))}
      </ol>
    </details>
  );
}

/** Copy the game (decks, seed and moves) to send or replay later; saves a file where copying isn't allowed */
function CopyGame({ record }: { record: GameRecord }) {
  const [done, setDone] = useState('');
  const copy = async () => {
    const text = JSON.stringify(record);
    try {
      await navigator.clipboard.writeText(text);
      setDone('Copied');
    } catch {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = `tcg-game-${record.seed}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      setDone('Saved as a file');
    }
    setTimeout(() => setDone(''), 2000);
  };
  return (
    <button className={button} onClick={copy}>
      {done || 'Copy game'}
    </button>
  );
}
