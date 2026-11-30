import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { card, input } from '../../components/ui';
import { matches } from '../../lib/search';
import { useCollectionStore, VARIANT_LABEL, type OwnedCard } from '../../state/tcg';
import { getSet, SETS } from '../../tcg/cards';
import { exportDeck } from '../../tcg/decklist';
import { finishesOf, usd } from '../../tcg/prices';
import type { IndexRow, TcgCard } from '../../tcg/types';
import { CardImage } from './bits';
import { CardSearchBox } from './CardSearchBox';
import { BulkImport } from './BulkImport';
import { ImportPanel } from './DecksPage';
import { copyOrSave } from './share';
import { useSnapshot } from './usePrices';
import { useTcg } from './useTcg';

export function CollectionPage() {
  const tcg = useTcg();
  const owned = useCollectionStore((s) => s.cards);
  const { setQty, addMany } = useCollectionStore.getState();
  const [filter, setFilter] = useState('');
  const [importing, setImporting] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [note, setNote] = useState<string>();

  const copies = owned.reduce((n, c) => n + c.qty, 0);
  const snap = useSnapshot();
  /** snapshot price of one copy in the finish you own */
  const each = (o: OwnedCard) => snap?.cards[o.cardId]?.v[o.variant]?.[0];
  // the finishes it's sold in (TCGplayer's listings, else the card data), so holo and reverse holo get their own rows
  const finishes = useCallback((r: IndexRow, c?: TcgCard) => finishesOf(c, snap?.cards[r.i]), [snap]);
  const value = owned.reduce((n, o) => n + (each(o) ?? 0) * o.qty, 0);
  const groups = useMemo(() => {
    if (!tcg) return [];
    const bySet = new Map<string, { entry: OwnedCard; row: IndexRow }[]>();
    for (const entry of owned) {
      const row = tcg.byId.get(entry.cardId);
      if (!row || (filter && !matches(row.n, filter))) continue;
      bySet.set(row.s, [...(bySet.get(row.s) ?? []), { entry, row }]);
    }
    // newest set first, collector order inside
    return SETS.filter((s) => bySet.has(s.id)).map((set) => ({
      set,
      items: bySet.get(set.id)!.sort((a, b) => a.row.no.localeCompare(b.row.no, undefined, { numeric: true }) || a.entry.variant.localeCompare(b.entry.variant)),
      distinct: new Set(bySet.get(set.id)!.map((x) => x.row.i)).size,
    }));
  }, [owned, tcg, filter]);

  const exportAll = async () => {
    if (!tcg) return;
    const counts = new Map<string, number>();
    for (const o of owned) counts.set(o.cardId, (counts.get(o.cardId) ?? 0) + o.qty);
    const text = exportDeck([...counts].map(([id, count]) => ({ id, count })), tcg.byId, tcg.resolver);
    const how = await copyOrSave(text, 'collection.txt');
    setNote(how === 'copied' ? 'Collection copied as a card list.' : 'Collection saved as a text file.');
    setTimeout(() => setNote(undefined), 4000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold">Collection</h1>
        <span className="text-sm text-slate-500">
          {new Set(owned.map((o) => o.cardId)).size} different cards · {copies} copies
          {snap && value > 0 && (
            <>
              {' · worth about '}
              <Link to="/tcg/prices" className="font-medium hover:underline">
                {usd(value)}
              </Link>
            </>
          )}
        </span>
        <button
          onClick={() => setImporting(!importing)}
          aria-expanded={importing}
          className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Paste a list…
        </button>
        <button
          onClick={() => setBulk(!bulk)}
          aria-expanded={bulk}
          className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Bulk add by set…
        </button>
        {owned.length > 0 && (
          <button onClick={exportAll} className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">
            Export
          </button>
        )}
      </div>
      {note && <p className="text-sm text-emerald-700 dark:text-emerald-400">{note}</p>}

      {bulk && tcg && (
        <BulkImport
          tcg={tcg}
          onAdd={(entries) => {
            addMany(entries);
            setNote(`Added ${entries.reduce((n, e) => n + e.qty, 0)} cards.`);
            setTimeout(() => setNote(undefined), 4000);
          }}
        />
      )}

      {importing && tcg && (
        <ImportPanel
          tcg={tcg}
          action="Add to collection"
          hint="Paste cards as “count name set number”, one per line (the TCG Live deck format works). Copies are added to what you have, as normal (non-holo) prints."
          onImport={(parsed) => {
            addMany(parsed.cards.map((c) => ({ cardId: c.id, qty: c.count })));
            setImporting(false);
            setNote(`Added ${parsed.cards.reduce((n, c) => n + c.count, 0)} cards.`);
            setTimeout(() => setNote(undefined), 4000);
          }}
        />
      )}

      {tcg && (
        <div className="grid gap-2 sm:grid-cols-2">
          <CardSearchBox
            tcg={tcg}
            prints
            setPicker
            placeholder="Add a card: name, or set code and number (ASC 16)…"
            finishes={finishes}
            note={(r, f) => {
              const n = owned.find((o) => o.id === `${r.i}|${f ?? 'normal'}`)?.qty;
              return n ? `you have ${n}` : undefined;
            }}
            onPick={(r, f = 'normal') => setQty(r.i, f, (owned.find((o) => o.id === `${r.i}|${f}`)?.qty ?? 0) + 1)}
          />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter your cards…" className={input} aria-label="Filter your cards" />
        </div>
      )}

      {!owned.length ? (
        <p className={`${card} p-4 text-sm text-slate-600 dark:text-slate-400`}>
          Nothing here yet. Add cards as you open packs or buy singles: search above, use the buttons on any card’s page, or paste a list.
          Your decks can then show which cards you still need.
        </p>
      ) : (
        groups.map(({ set, items, distinct }) => (
          <section key={set.id} className="space-y-1">
            <h2 className="flex flex-wrap items-baseline gap-x-2 font-semibold">
              <Link to={`/tcg/cards?set=${set.id}`} className="hover:underline">
                {set.name}
              </Link>
              <span className="text-xs font-normal text-slate-500">
                {set.code} · {distinct} of {set.official} cards ({Math.round((Math.min(distinct, set.official) / set.official) * 100)}%)
              </span>
            </h2>
            <ul className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
              {items.map(({ entry, row }) => (
                <li key={entry.id} className="flex items-center gap-2 px-2 py-1.5">
                  <Link to={`/tcg/cards/${row.i}`} className="shrink-0">
                    <CardImage card={row} className="w-9" />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link to={`/tcg/cards/${row.i}`} className="block truncate text-sm font-medium hover:underline">
                      {row.n}
                    </Link>
                    <div className="text-[11px] text-slate-500">
                      {getSet(row.s)?.code} {row.no} · {VARIANT_LABEL[entry.variant]}
                      {each(entry) !== undefined && ` · ${usd(each(entry))} each`}
                    </div>
                  </div>
                  <QtyStepper qty={entry.qty} onChange={(q) => setQty(entry.cardId, entry.variant, q)} label={row.n} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

export function QtyStepper({ qty, onChange, label }: { qty: number; onChange: (q: number) => void; label: string }) {
  const step = 'flex h-7 w-7 items-center justify-center rounded border border-slate-300 text-base leading-none hover:bg-slate-100 disabled:opacity-30 dark:border-slate-700 dark:hover:bg-slate-800';
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button onClick={() => onChange(qty - 1)} disabled={qty <= 0} className={step} aria-label={`One fewer ${label}`}>
        −
      </button>
      <span className="w-6 text-center text-sm font-semibold tabular-nums">{qty}</span>
      <button onClick={() => onChange(qty + 1)} className={step} aria-label={`One more ${label}`}>
        +
      </button>
    </div>
  );
}
