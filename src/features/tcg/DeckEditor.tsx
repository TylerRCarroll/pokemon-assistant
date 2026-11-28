import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Tooltip } from '../../components/Tooltip';
import { card, input, link } from '../../components/ui';
import { useDecksStore } from '../../state/tcg';
import { getSet, legalIn } from '../../tcg/cards';
import { byTurn, pct } from '../../tcg/consistency';
import { analyzeDeck, isBasicEnergy, validateDeck, type DeckEntry, type DeckIssue } from '../../tcg/deck';
import { exportDeck } from '../../tcg/decklist';
import { usd } from '../../tcg/prices';
import { FORMATS, formatInfo, type FormatId } from '../../tcg/formats';
import { ROLE_LABEL, ROLE_TIP, rolesOf, type Role } from '../../tcg/roles';
import type { EnergyType } from '../../tcg/types';
import { CardImage, EnergyIcon } from './bits';
import { AdvicePanel } from './AdvicePanel';
import { CardSearchBox } from './CardSearchBox';
import { quoteFor, useCheaperPrints, useLivePrices, useSnapshot, type CheaperPrint } from './usePrices';
import { copyOrSave } from './share';
import { playKey, useDeckEntries, useOwnedForDeck, useTcg } from './useTcg';

const SECTIONS = [
  { c: 'P', title: 'Pokémon' },
  { c: 'T', title: 'Trainers' },
  { c: 'E', title: 'Energy' },
] as const;

const LEVEL_STYLE: Record<DeckIssue['level'], string> = {
  error: 'border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200',
  warning: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200',
  info: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

export function DeckEditor() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const imported = location.state as { unmatched?: string[]; guessed?: string[] } | null;
  const deck = useDecksStore((s) => s.decks.find((d) => d.id === id));
  const { updateDeck, setCount, deleteDeck } = useDecksStore.getState();
  const tcg = useTcg();
  const entries = useDeckEntries(deck?.cards, tcg);
  const owned = useOwnedForDeck(entries, tcg);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shared, setShared] = useState<string>();
  const [showOwned, setShowOwned] = useState(false);
  const snap = useSnapshot();
  const live = useLivePrices(deck?.cards.map((c) => c.id) ?? []);
  const cheaper = useCheaperPrints(entries, tcg, snap);

  const analysis = useMemo(() => (entries ? analyzeDeck(entries) : undefined), [entries]);
  const format = deck?.format;
  const issues = useMemo(
    () => (entries && format && analysis ? [...validateDeck(entries, format), ...analysis.issues] : []),
    [entries, format, analysis],
  );
  const flagged = useMemo(() => {
    const m = new Map<string, DeckIssue['level']>();
    for (const i of issues) for (const cid of i.ids ?? []) if (m.get(cid) !== 'error') m.set(cid, i.level);
    return m;
  }, [issues]);

  if (!deck) {
    return (
      <p className="text-sm">
        That deck isn’t here (deleted, or on another device that hasn’t synced). <Link to="/tcg/decks" className={link}>All decks</Link>
      </p>
    );
  }
  const info = formatInfo(deck.format);
  const size = deck.cards.reduce((n, c) => n + c.count, 0);

  // copies per plays-as card, for the copy limit and the odds
  const copies = new Map<string, number>();
  for (const e of entries ?? []) copies.set(playKey(e), (copies.get(playKey(e)) ?? 0) + e.count);
  const missing = [...copies].reduce((n, [key, want]) => n + Math.max(0, want - (owned?.get(key) ?? 0)), 0);

  // prices: live where TCGdex has answered, the snapshot otherwise
  const unit = new Map<string, number | undefined>();
  if (snap) for (const e of entries ?? []) unit.set(e.row.i, quoteFor(e.row, e.card, snap, live?.get(e.row.i)).usd);
  let cost = 0;
  let unpriced = 0;
  for (const e of entries ?? []) {
    const each = unit.get(e.row.i);
    if (each === undefined) unpriced += e.count;
    else cost += each * e.count;
  }
  // what the missing copies would cost, at the cheapest line of each plays-as card
  let toFinish = 0;
  for (const [key, want] of copies) {
    const need = Math.max(0, want - (owned?.get(key) ?? 0));
    const prices = (entries ?? []).filter((e) => playKey(e) === key).map((e) => unit.get(e.row.i)).filter((p): p is number => p !== undefined);
    if (need && prices.length) toFinish += need * Math.min(...prices);
  }
  const livePriced = (entries ?? []).filter((e) => live?.get(e.row.i)?.tcgplayer || live?.get(e.row.i)?.cardmarket).length;

  const add = (cardId: string) => {
    const has = deck.cards.find((c) => c.id === cardId)?.count ?? 0;
    setCount(deck.id, cardId, has + 1);
  };

  const share = async () => {
    if (!tcg) return;
    const text = exportDeck(deck.cards, tcg.byId, tcg.resolver);
    const how = await copyOrSave(text, `${deck.name.replace(/[^\w -]+/g, '').trim() || 'deck'}.txt`);
    setShared(how === 'copied' ? 'Copied. In TCG Live: Decks → Import.' : 'Saved as a text file (the clipboard isn’t available here).');
    setTimeout(() => setShared(undefined), 5000);
  };

  return (
    <div className="space-y-4">
      <Link to="/tcg/decks" className={`${link} text-sm`}>
        ← Decks
      </Link>

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={deck.name}
          onChange={(e) => updateDeck(deck.id, { name: e.target.value })}
          aria-label="Deck name"
          className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 text-xl font-bold hover:border-slate-300 focus:border-slate-400 sm:max-w-md dark:hover:border-slate-700"
        />
        <select value={deck.format} onChange={(e) => updateDeck(deck.id, { format: e.target.value as FormatId })} className={input} aria-label="Format">
          {FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <span className={`rounded px-2 py-0.5 text-sm font-semibold ${size === 60 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800'}`}>
          {size}/60
        </span>
        <button onClick={share} disabled={!deck.cards.length} className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800">
          Copy for TCG Live
        </button>
        {confirmDelete ? (
          <span className="flex items-center gap-1 text-sm">
            Delete this deck?
            <button
              onClick={() => {
                deleteDeck(deck.id);
                navigate('/tcg/decks');
              }}
              className="rounded bg-red-600 px-2 py-1 text-white"
            >
              Delete
            </button>
            <button onClick={() => setConfirmDelete(false)} className="rounded px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-800">
              Keep
            </button>
          </span>
        ) : (
          <button onClick={() => setConfirmDelete(true)} className="rounded px-3 py-1 text-sm text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950">
            Delete
          </button>
        )}
      </div>
      {shared && <p className="text-sm text-emerald-700 dark:text-emerald-400">{shared}</p>}

      {imported?.unmatched?.length ? (
        <p className={`rounded border p-2 text-sm ${LEVEL_STYLE.warning}`}>
          Some lines didn’t match any card and were left out: {imported.unmatched.map((l) => `“${l}”`).join(', ')}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 space-y-4">
          {tcg && <CardSearchBox tcg={tcg} format={deck.format} placeholder="Add a card by name…" onPick={(r) => add(r.i)} />}
          {tcg && entries && entries.length > 0 && <AdvicePanel deck={deck} entries={entries} tcg={tcg} snap={snap} />}
          {!entries ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : !entries.length ? (
            <p className={`${card} p-4 text-sm text-slate-600 dark:text-slate-400`}>
              Empty so far. Search above to add cards, or go back and import a list. The{' '}
              <Link to="/tcg/rules/deck-building" className={link}>
                deck-building guide
              </Link>{' '}
              has a starting recipe.
            </p>
          ) : (
            <>
              <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                <input type="checkbox" checked={showOwned} onChange={(e) => setShowOwned(e.target.checked)} />
                Compare with my collection
                {showOwned && owned && <span className="font-medium">({missing ? `${missing} cards missing` : 'you own everything'})</span>}
              </label>
              {SECTIONS.map(({ c, title }) => {
                const part = entries.filter((e) => e.row.c === c).sort((a, b) => b.count - a.count || a.row.n.localeCompare(b.row.n));
                if (!part.length) return null;
                return (
                  <section key={c}>
                    <h2 className="mb-1 font-semibold">
                      {title} <span className="text-slate-500">({part.reduce((n, e) => n + e.count, 0)})</span>
                    </h2>
                    <ul className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
                      {part.map((e) => (
                        <DeckLine
                          key={e.row.i}
                          entry={e}
                          format={deck.format}
                          copies={copies.get(playKey(e)) ?? e.count}
                          max={isBasicEnergy(e.row) ? 59 : info.maxCopies}
                          owned={showOwned ? owned?.get(playKey(e)) : undefined}
                          flag={flagged.get(e.row.i)}
                          price={unit.get(e.row.i)}
                          cheaper={cheaper?.get(e.row.i)}
                          onCount={(n) => setCount(deck.id, e.row.i, n)}
                          onSwap={(to) => {
                            const there = deck.cards.find((c) => c.id === to)?.count ?? 0;
                            updateDeck(deck.id, {
                              cards: [...deck.cards.filter((c) => c.id !== e.row.i && c.id !== to), { id: to, count: there + e.count }],
                            });
                          }}
                        />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </>
          )}
        </div>

        <aside className="space-y-4">
          <IssueList issues={issues} />
          {snap && entries && entries.length > 0 && (
            <div className={`${card} p-3 text-sm`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">Deck cost</span>
                <span className="text-lg font-bold">≈ {usd(cost)}</span>
              </div>
              {showOwned && owned && (
                <div className="flex items-baseline justify-between gap-2">
                  <span>To finish it from your collection</span>
                  <span className="font-semibold">≈ {usd(toFinish)}</span>
                </div>
              )}
              <p className="mt-1 text-xs text-slate-500">
                Average of TCGplayer and Cardmarket for the plain finish of each print: live for {livePriced} of {entries.length} cards, the rest
                from the {snap.fetchedAt} snapshot.
                {unpriced > 0 && ` ${unpriced} cards have no price.`}
                {!showOwned && ' Tick “Compare with my collection” to see what finishing it would cost.'}
              </p>
            </div>
          )}
          {analysis && analysis.total > 0 && <Breakdown a={analysis} />}
        </aside>
      </div>
    </div>
  );
}

function DeckLine({
  entry,
  format,
  copies,
  max,
  owned,
  flag,
  price,
  cheaper,
  onCount,
  onSwap,
}: {
  entry: DeckEntry;
  format: FormatId;
  copies: number;
  max: number;
  owned?: number;
  flag?: DeckIssue['level'];
  price?: number;
  cheaper?: CheaperPrint;
  onCount: (n: number) => void;
  onSwap: (toId: string) => void;
}) {
  const { row, count, card: full } = entry;
  const set = getSet(row.s);
  const roles = full ? rolesOf(full).filter((r) => r !== 'attacker' && r !== 'support') : [];
  const legal = legalIn(row, format);
  const short = owned !== undefined && owned < copies;
  const step = 'flex h-7 w-7 items-center justify-center rounded border border-slate-300 text-base leading-none hover:bg-slate-100 disabled:opacity-30 dark:border-slate-700 dark:hover:bg-slate-800';
  return (
    <li className={`flex items-center gap-2 px-2 py-1.5 ${flag === 'error' ? 'bg-red-50 dark:bg-red-950/40' : flag === 'warning' ? 'bg-amber-50 dark:bg-amber-950/40' : ''}`}>
      <Link to={`/tcg/cards/${row.i}`} className="shrink-0">
        <CardImage card={row} className="w-9" />
      </Link>
      <div className="min-w-0 flex-1">
        <Link to={`/tcg/cards/${row.i}`} className={`block truncate text-sm font-medium hover:underline ${legal ? '' : 'text-red-700 line-through dark:text-red-400'}`}>
          {row.n}
        </Link>
        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
          <span>
            {set?.code ?? set?.name} {row.no}
          </span>
          {roles.slice(0, 2).map((r) => (
            <span key={r} className="rounded bg-slate-100 px-1 dark:bg-slate-800">
              {ROLE_LABEL[r]}
            </span>
          ))}
          {!isBasicEnergy(row) && <span title="Chance of having seen at least one by your second turn">T2 {pct(byTurn(copies, 2))}</span>}
          {price !== undefined && <span title="Each, averaged across markets">{usd(price)}</span>}
          {owned !== undefined && (
            <span className={short ? 'font-medium text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>
              own {owned}
              {short ? `, need ${copies - owned} more` : ''}
            </span>
          )}
        </div>
        {cheaper && legalIn(cheaper.row, format) && (
          <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
            Same card, cheaper print: {getSet(cheaper.row.s)?.code} {cheaper.row.no} at {usd(cheaper.usd)} (saves about {usd(price !== undefined ? Math.max(0, price - cheaper.usd) : cheaper.saves)} each){' '}
            <button onClick={() => onSwap(cheaper.row.i)} className="underline">
              Use it
            </button>
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button onClick={() => onCount(count - 1)} className={step} aria-label={`One fewer ${row.n}`}>
          −
        </button>
        <span className="w-6 text-center text-sm font-semibold tabular-nums">{count}</span>
        <button onClick={() => onCount(count + 1)} disabled={copies >= max} className={step} aria-label={`One more ${row.n}`}>
          +
        </button>
      </div>
    </li>
  );
}

function IssueList({ issues }: { issues: DeckIssue[] }) {
  if (!issues.length) return <p className={`rounded border p-2 text-sm ${LEVEL_STYLE.info}`}>No problems found.</p>;
  const order = { error: 0, warning: 1, info: 2 };
  return (
    <ul className="space-y-2">
      {[...issues]
        .sort((a, b) => order[a.level] - order[b.level])
        .map((i, n) => (
          <li key={n} className={`rounded border p-2 text-sm ${LEVEL_STYLE[i.level]}`}>
            {i.text}
            {i.topic && (
              <>
                {' '}
                <Link to={`/tcg/rules/${i.topic}`} className="underline">
                  Why?
                </Link>
              </>
            )}
          </li>
        ))}
    </ul>
  );
}

function Stat({ label, value, tip }: { label: string; value: string | number; tip?: string }) {
  const body = (
    <div className="flex justify-between gap-2 py-0.5 text-sm">
      <span className="text-slate-600 dark:text-slate-400">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
  return tip ? <Tooltip content={<p>{tip}</p>}>{body}</Tooltip> : body;
}

function Breakdown({ a }: { a: ReturnType<typeof analyzeDeck> }) {
  return (
    <div className={`${card} space-y-3 p-3`}>
      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Counts</h3>
        <Stat label="Pokémon" value={`${a.pokemon} (${a.basics} Basic)`} />
        <Stat label="Trainers" value={a.trainers} />
        {Object.entries(a.trainerTypes).map(([t, n]) => (
          <Stat key={t} label={`  ${t === 'Tool' ? 'Pokémon Tool' : t}`} value={n} />
        ))}
        <Stat label="Energy" value={`${a.energy}${a.specialEnergy ? ` (${a.specialEnergy} Special)` : ''}`} />
        {Object.keys(a.basicEnergy).length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1 text-sm">
            {Object.entries(a.basicEnergy).map(([t, n]) => (
              <span key={t} className="inline-flex items-center gap-1">
                <EnergyIcon type={t as EnergyType} /> {n}
              </span>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">What the cards do</h3>
        {Object.entries(a.roles).map(([r, n]) => (
          <Stat key={r} label={ROLE_LABEL[r as Role]} value={n} tip={ROLE_TIP[r as Role]} />
        ))}
      </div>

      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Odds</h3>
        <Stat label="Mulligan (no Basic)" value={pct(a.odds.mulligan)} tip="Chance your opening 7 has no Basic Pokémon and you have to redraw." />
        <Stat label="Opening hand has draw" value={pct(a.odds.openingDraw)} tip="A kept opening hand with a draw Supporter or a draw-Ability Pokémon." />
        <Stat label="Opening hand has Pokémon search" value={pct(a.odds.openingSearch)} />
        <Stat
          label="All copies prized"
          value={`1: ${pct(a.odds.prized[1])} · 2: ${pct(a.odds.prized[2])} · 3: ${pct(a.odds.prized[3])}`}
          tip="Chance every copy of a card is stuck in your Prize cards, for a card you play 1, 2 or 3 of."
        />
      </div>

      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Prize liability</h3>
        <Stat label="1-Prize Pokémon" value={a.prizeLiability.one} />
        <Stat label="2-Prize Pokémon" value={a.prizeLiability.two} />
        {a.prizeLiability.three > 0 && <Stat label="3-Prize Pokémon" value={a.prizeLiability.three} />}
        {Object.keys(a.weaknesses).length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-sm">
            <span className="text-slate-600 dark:text-slate-400">Weak to</span>
            {Object.entries(a.weaknesses)
              .sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0))
              .map(([t, n]) => (
                <span key={t} className="inline-flex items-center gap-1">
                  <EnergyIcon type={t as EnergyType} /> {n}
                </span>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
