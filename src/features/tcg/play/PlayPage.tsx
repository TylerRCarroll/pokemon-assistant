// Play the card game: practice a deck on your own, or play two decks against each other on one device.
// The game itself is src/tcg/sim; this page picks the decks and shows the board.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { card as cardBox, input } from '../../../components/ui';
import { usePromise } from '../../../lib/usePromise';
import { useDecksStore } from '../../../state/tcg';
import { loadMeta } from '../../../tcg/cards';
import { FORMATS, type FormatId } from '../../../tcg/formats';
import { AiPool } from '../../../tcg/sim/ai/pool';
import { casualMove, type Level, type Thought } from '../../../tcg/sim/ai/players';
import { describe } from '../../../tcg/sim/describe';
import { apply, legalActions, newGame, replay, toAct } from '../../../tcg/sim/game';
import { deckGaps, loadDb, practiceDeck } from '../../../tcg/sim/load';
import type { Action, Db, DeckList, GameRecord, GameState, Player } from '../../../tcg/sim/types';
import { Segmented } from '../bits';
import { useTcg, type TcgData } from '../useTcg';
import { Board, button, primary } from './Board';
import { Review } from './Review';
import { deleteGame, loadGames, saveGame, type SavedGame } from './saved';

type Mode = 'practice' | 'computer' | 'hotseat';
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
  const [level, setLevel] = useState<Level>('smart');
  const [game, setGame] = useState<{ db: Db; record: GameRecord; mode: Mode; hide: boolean; level: Level } | undefined>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(loadGames);
  const [reviewing, setReviewing] = useState<{ db: Db; record: GameRecord; names: [string, string]; players: Player[] } | undefined>();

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
  if (reviewing) return <Review tcg={tcg} {...reviewing} onBack={() => setReviewing(undefined)} />;
  if (game)
    return (
      <Game
        tcg={tcg}
        {...game}
        onExit={() => {
          setGame(undefined);
          setSaved(loadGames());
        }}
      />
    );

  const review = async (record: GameRecord, names: [string, string], players: Player[]) => {
    try {
      setReviewing({ db: await loadDb(record.decks), record, names, players });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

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
      setGame({ db, record, mode, hide, level });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Play</h1>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Play a deck the way it plays at the table: practice on your own to see how it sets up, play against the computer, or play two decks
        against each other on one device. A review of your games is on the way.
      </p>
      <section className={`${cardBox} space-y-3 p-3 text-sm`}>
        <Segmented<Mode>
          value={mode}
          onChange={setMode}
          options={[
            { value: 'practice', label: 'Practice' },
            { value: 'computer', label: 'vs Computer' },
            { value: 'hotseat', label: 'Two players' },
          ]}
        />
        {mode === 'computer' && (
          <label className="flex flex-wrap items-center gap-2">
            <span className="w-24">Computer</span>
            <Segmented<Level>
              value={level}
              onChange={setLevel}
              options={[
                { value: 'casual', label: 'Casual' },
                { value: 'smart', label: 'Smart' },
              ]}
            />
            <span className="text-xs text-slate-500">
              {level === 'smart' ? 'Thinks each move through to the end of your next turn.' : 'Takes whatever looks best right now. Quick.'}
            </span>
          </label>
        )}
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
        <DeckSelect label={mode === 'hotseat' ? 'Player 1' : 'Your deck'} value={myDeck?.key ?? ''} options={options} onChange={setMine} />
        {mode === 'computer' && <DeckSelect label="Computer's deck" value={theirDeck?.key ?? ''} options={options} onChange={setTheirs} />}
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
      <RecentGames
        games={saved}
        onReview={(g) => review(g.record, g.names, g.mode === 'hotseat' ? [0, 1] : [0])}
        onDelete={(g) => {
          deleteGame(g.id);
          setSaved(loadGames());
        }}
        onPaste={(record) => review(record, [record.decks[0].name, record.decks[1].name], [0])}
      />
    </div>
  );
}

/** Finished games kept on this device, and a box to review a copied game */
function RecentGames({
  games,
  onReview,
  onDelete,
  onPaste,
}: {
  games: SavedGame[];
  onReview: (g: SavedGame) => void;
  onDelete: (g: SavedGame) => void;
  onPaste: (record: GameRecord) => void;
}) {
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const paste = () => {
    try {
      const record = JSON.parse(text) as GameRecord;
      if (!Array.isArray(record.actions) || record.decks?.length !== 2) throw new Error('not a game');
      setBad(false);
      onPaste(record);
    } catch {
      setBad(true);
    }
  };
  return (
    <section className={`${cardBox} space-y-2 p-3 text-sm`}>
      <h2 className="font-semibold">Review a game</h2>
      {games.length ? (
        <ul className="space-y-1">
          {games.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className="text-xs text-slate-500">{new Date(g.date).toLocaleDateString()} </span>
                {g.names[0]} vs {g.names[1]}:{' '}
                {g.winner === undefined ? 'unfinished' : g.winner === 'draw' ? 'draw' : `${g.names[g.winner]} won`} in {g.turns} turns
              </span>
              <button className={button} onClick={() => onReview(g)}>
                Review
              </button>
              <button className={button} onClick={() => onDelete(g)} aria-label="Forget this game">
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-slate-500">Finished games are kept here (the last 10) so you can go over them.</p>
      )}
      <details>
        <summary className="cursor-pointer text-slate-600 dark:text-slate-400">Review a copied game</summary>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className="mt-1 w-full rounded border border-slate-300 p-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-800" placeholder="Paste a game from Copy game" />
        {bad && <p className="text-red-600">That doesn't look like a copied game.</p>}
        <button className={button} onClick={paste} disabled={!text.trim()}>
          Review it
        </button>
      </details>
    </section>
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

function Game({
  tcg,
  db,
  record: start,
  mode,
  hide,
  level,
  onExit,
}: {
  tcg: TcgData;
  db: Db;
  record: GameRecord;
  mode: Mode;
  hide: boolean;
  level: Level;
  onExit: () => void;
}) {
  const [record, setRecord] = useState(start);
  const [s, setS] = useState(() => newGame(db, start));
  const [problem, setProblem] = useState<string>();
  // who has seen the board since the device was passed (two players, hidden hands)
  const [shownTo, setShownTo] = useState<Player | undefined>(mode === 'practice' || !hide ? 0 : undefined);
  const human = (p: Player | undefined) => p !== undefined && (mode === 'hotseat' || p === 0);
  const acting = toAct(s);
  const viewer: Player = mode === 'hotseat' ? (acting ?? s.current) : 0;
  const names: [string, string] =
    mode === 'practice' ? ['You', 'Practice'] : mode === 'computer' ? ['You', `Computer (${record.decks[1].name})`] : [record.decks[0].name, record.decks[1].name];
  // the computer thinks in background workers
  const pool = useRef<AiPool | undefined>(undefined);
  const [thinking, setThinking] = useState(false);
  useEffect(() => {
    if (mode !== 'computer') return;
    const p = new AiPool();
    p.init(db);
    pool.current = p;
    return () => p.stop();
  }, [db, mode]);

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

  // the other side plays itself: the practice Target, or the computer
  useEffect(() => {
    if (acting === undefined || human(acting)) return;
    if (mode === 'practice') {
      const t = setTimeout(() => act(practiceMove(s, db)), 250);
      return () => clearTimeout(t);
    }
    let live = true;
    const started = Date.now();
    setThinking(true);
    pool.current
      ?.move(s, level)
      .then((a) => {
        // a short pause between the computer's moves, so they can be followed
        if (live) setTimeout(() => live && act(a), Math.max(0, 450 - (Date.now() - started)));
      })
      .catch((e: unknown) => {
        if (!live) return;
        // its background worker failed: make a quick move here instead, so the game goes on
        act(casualMove(s, db, { rng: Date.now() & 0x7fffffff }));
        const why = e instanceof Error ? e.message : String(e);
        setProblem(
          `The computer's thinking failed (${why}), so it made a quick move instead.${/worker failed/.test(why) ? ' If the app was updated while this page was open, reload the page.' : ''}`,
        );
      })
      .finally(() => live && setThinking(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);

  // passing the device: cover the board when the other player has to act
  const covered = mode === 'hotseat' && hide && acting !== undefined && shownTo !== acting;

  // a finished game is kept for review
  const [reviewing, setReviewing] = useState(false);
  useEffect(() => {
    if (s.phase !== 'over') return;
    saveGame({ id: String(record.seed), date: Date.now(), record, names, mode, level: mode === 'computer' ? level : undefined, winner: s.winner, reason: s.reason, turns: s.turn });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.phase]);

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

  if (reviewing) return <Review db={db} tcg={tcg} record={record} names={names} players={mode === 'hotseat' ? [0, 1] : [0]} onBack={() => setReviewing(false)} />;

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
        {mode === 'computer' && thinking && <span className="text-sm text-slate-500">Computer is thinking…</span>}
      </div>
      {s.phase === 'over' && (
        <div className={`${cardBox} border-blue-400 p-3 text-sm font-semibold`}>
          {s.winner === 'draw' ? "It's a draw." : `${names[s.winner as Player]} won.`} {s.reason}
          <button className={`${primary} ml-2`} onClick={() => setReviewing(true)}>
            Review this game
          </button>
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
      {human(acting) && s.phase === 'play' && !covered && <Hint key={record.actions.length} s={s} db={db} />}
      <Log s={s} names={names} />
    </div>
  );
}

/** What the smart AI would do in your place: each move played forward many times, best first */
function Hint({ s, db }: { s: GameState; db: Db }) {
  const [thoughts, setThoughts] = useState<Thought[] | { since: number } | { error: string }>();
  const [, tick] = useState(0);
  const pool = useRef<AiPool | undefined>(undefined);
  useEffect(() => () => pool.current?.stop(), []);
  const thinking = !!thoughts && 'since' in thoughts;
  // a clock while thinking, so a slow device shows it's working
  useEffect(() => {
    if (!thinking) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [thinking]);
  const ask = async () => {
    setThoughts({ since: Date.now() });
    pool.current ??= new AiPool();
    pool.current.init(db);
    try {
      setThoughts(await pool.current.think(s));
    } catch (e) {
      setThoughts({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  const cancel = () => {
    pool.current?.stop();
    setThoughts(undefined);
  };
  if (!thoughts)
    return (
      <button className={button} onClick={ask}>
        Hint: what would the computer do?
      </button>
    );
  if ('since' in thoughts)
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
        Thinking it through… {Math.floor((Date.now() - thoughts.since) / 1000)}s
        <button className={button} onClick={cancel}>
          Cancel
        </button>
      </div>
    );
  if ('error' in thoughts)
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-red-600">
          The computer couldn't think this through ({thoughts.error}).
          {/worker failed/.test(thoughts.error) && ' If the app was updated while this page was open, reloading the page fixes it.'}
        </span>
        <button className={button} onClick={ask}>
          Try again
        </button>
      </div>
    );
  const best = thoughts[0];
  // differences smaller than the playouts' own noise are a coin toss
  const noise = (t: Thought) => (t.spread + best.spread) / Math.sqrt(t.playouts);
  return (
    <section className={`${cardBox} space-y-1 p-2 text-sm`}>
      <div className="font-semibold">The computer's view of this move</div>
      <ol className="space-y-0.5">
        {thoughts.slice(0, 5).map((t, i) => (
          <li key={i} className="flex justify-between gap-2">
            <span>
              {i + 1}. {describe(s, db, t.action)}
            </span>
            <span className="shrink-0 text-xs text-slate-500">
              {i === 0 ? 'best' : best.score - t.score < noise(t) ? 'about as good' : `${Math.round(best.score - t.score)} worse`}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-slate-500">
        Each move is played forward to the end of the opponent's next turn {best.playouts} times, with the hidden cards guessed differently
        each time. Scores count Prize cards first, then board, Energy and threats.
      </p>
    </section>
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
