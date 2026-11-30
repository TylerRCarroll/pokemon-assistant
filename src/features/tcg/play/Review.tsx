// The after-action report for a finished game: the moves the computer would have made differently, patterns in
// the player's turns, and how the Prize race went. The heavy part (scoring every decision) runs in AI workers.
import { useEffect, useMemo, useRef, useState } from 'react';
import { card as cardBox } from '../../../components/ui';
import { AiPool } from '../../../tcg/sim/ai/pool';
import { describe } from '../../../tcg/sim/describe';
import { decisions, judge, keyMoments, prizeWords, summarize, type Moment } from '../../../tcg/sim/review';
import type { Db, GameRecord, Player } from '../../../tcg/sim/types';
import type { TcgData } from '../useTcg';
import { Board, button, primary } from './Board';

/** How hard to look at each decision: playouts per move */
const PLAYOUTS = 24;

export function Review({
  db,
  tcg,
  record,
  names,
  players,
  onBack,
}: {
  db: Db;
  tcg: TcgData;
  record: GameRecord;
  names: [string, string];
  /** whose decisions to review */
  players: Player[];
  onBack: () => void;
}) {
  // by value: a new array with the same players mustn't restart the review
  const who = players.join(',');
  const points = useMemo(() => decisions(db, record, who.split(',').map(Number) as Player[]), [db, record, who]);
  const summaries = useMemo(() => who.split(',').map((p) => ({ player: Number(p) as Player, ...summarize(db, record, Number(p) as Player) })), [db, record, who]);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [running, setRunning] = useState(true);
  const [open, setOpen] = useState<number>();
  const pool = useRef<AiPool | undefined>(undefined);

  useEffect(() => {
    const p = new AiPool();
    p.init(db);
    pool.current = p;
    let live = true;
    (async () => {
      for (const d of points) {
        if (!live) return;
        try {
          const thoughts = await p.think(d.state, PLAYOUTS);
          if (live) setMoments((m) => [...m, judge(db, d, thoughts)]);
        } catch {
          // a position the AI couldn't think about (rare); skip it
        }
      }
      if (live) setRunning(false);
    })();
    return () => {
      live = false;
      p.stop();
    };
  }, [db, points]);

  const flagged = keyMoments(moments, db);
  const found = moments.filter((m) => !m.flagged).length;
  const stop = () => {
    pool.current?.stop();
    setRunning(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className={button} onClick={onBack}>
          ← Back
        </button>
        <h2 className="text-xl font-bold">Game review</h2>
      </div>

      <section className={`${cardBox} space-y-1 p-3 text-sm`}>
        {running ? (
          <div className="flex flex-wrap items-center gap-2">
            <span>
              Looking at decision {moments.length + 1} of {points.length}…
            </span>
            <div className="h-2 w-40 overflow-hidden rounded bg-slate-200 dark:bg-slate-700">
              <div className="h-full bg-blue-500" style={{ width: `${(100 * moments.length) / Math.max(1, points.length)}%` }} />
            </div>
            <button className={button} onClick={stop}>
              Stop here
            </button>
          </div>
        ) : (
          <span>
            Looked at {moments.length} of {points.length} decisions.
          </span>
        )}
        <p>
          {flagged.length ? (
            <>
              <b>{flagged.length}</b> {flagged.length === 1 ? 'move' : 'moves'} the computer would clearly have made differently; {found} where you made the
              best move or one about as good.
            </>
          ) : moments.length ? (
            `No clear mistakes so far: ${found} decisions as good as the computer's choice.`
          ) : null}
        </p>
        <p className="text-xs text-slate-500">
          Each decision is replayed with every move you could have made, each played forward {PLAYOUTS} times to the end of the opponent's next
          turn. A move is flagged only when the gap is well beyond that guesswork and worth at least a tenth of a Prize card.
        </p>
      </section>

      {flagged.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-semibold">Key moments (biggest first)</h3>
          {flagged.map((m) => (
            <div key={m.decision.index} className={`${cardBox} space-y-2 p-2 text-sm`}>
              <div>{m.text}</div>
              <div className="text-xs text-slate-500">
                {names[m.decision.player]} · {m.chosen && m.chosen.losses > m.best.losses ? 'risked the game' : `cost ${prizeWords(m.loss)}`}
              </div>
              <button className={button} onClick={() => setOpen(open === m.decision.index ? undefined : m.decision.index)}>
                {open === m.decision.index ? 'Hide the position' : 'Show the position'}
              </button>
              {open === m.decision.index && <Position db={db} tcg={tcg} m={m} names={names} />}
            </div>
          ))}
        </section>
      )}

      {summaries.map((sum) => (
        <section key={sum.player} className={`${cardBox} space-y-2 p-3 text-sm`}>
          <h3 className="font-semibold">{players.length > 1 ? `${names[sum.player]}'s turns` : 'Your turns'}</h3>
          {sum.notes.length ? (
            <ul className="ml-4 list-disc space-y-0.5">
              {sum.notes.map((n, i) => (
                <li key={i}>
                  <span className="text-slate-500">Turn {n.turn}: </span>
                  {n.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-500">Nothing stood out: no turns ended with Energy, a Supporter or an attack left unused.</p>
          )}
          <p className="text-xs text-slate-500">Left in the Prize cards: {sum.prizedCards[sum.player].join(', ') || 'none'}.</p>
        </section>
      ))}

      <PrizeRace prizes={summaries[0]?.prizes ?? []} names={names} />

      {!running && (
        <button className={primary} onClick={onBack}>
          Done
        </button>
      )}
    </div>
  );
}

/** The board at a flagged decision, with the computer's top choices */
function Position({ db, tcg, m, names }: { db: Db; tcg: TcgData; m: Moment; names: [string, string] }) {
  const s = m.decision.state;
  return (
    <div className="space-y-2">
      <Board s={s} db={db} tcg={tcg} viewer={m.decision.player} names={names} canAct={false} onAction={() => undefined} />
      <ol className="space-y-0.5 text-xs">
        <li>
          <b>Computer:</b> {describe(s, db, m.best.action)}
        </li>
        <li>
          <b>You:</b> {describe(s, db, m.decision.chosen)} ({m.chosen && m.chosen.losses > m.best.losses ? 'riskier' : `${prizeWords(m.loss)} worse`})
        </li>
      </ol>
    </div>
  );
}

/** Prize cards taken over the game, turn by turn */
function PrizeRace({ prizes, names }: { prizes: { turn: number; taken: [number, number] }[]; names: [string, string] }) {
  if (!prizes.length) return null;
  return (
    <section className={`${cardBox} space-y-1 p-3 text-sm`}>
      <h3 className="font-semibold">The Prize race</h3>
      <div className="flex items-end gap-0.5 overflow-x-auto pb-1" role="img" aria-label="Prize cards taken by each player after each turn">
        {prizes.map((p) => (
          <div key={p.turn} className="flex w-4 shrink-0 flex-col items-center gap-px" title={`Turn ${p.turn}: ${names[0]} ${p.taken[0]}, ${names[1]} ${p.taken[1]}`}>
            <div className="flex h-12 items-end gap-px">
              <div className="w-1.5 bg-blue-500" style={{ height: `${(p.taken[0] / 6) * 100}%` }} />
              <div className="w-1.5 bg-rose-500" style={{ height: `${(p.taken[1] / 6) * 100}%` }} />
            </div>
            <span className="text-[9px] text-slate-400">{p.turn}</span>
          </div>
        ))}
      </div>
      <div className="flex gap-3 text-xs">
        <span>
          <span className="mr-1 inline-block h-2 w-2 bg-blue-500" />
          {names[0]}
        </span>
        <span>
          <span className="mr-1 inline-block h-2 w-2 bg-rose-500" />
          {names[1]}
        </span>
      </div>
    </section>
  );
}
