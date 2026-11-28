import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { card, input, link } from '../../components/ui';
import { usePromise } from '../../lib/usePromise';
import { useCollectionStore, useDecksStore, type TcgDeck } from '../../state/tcg';
import { advise, adviceReady, type CompareItem, type Option, type PoolCard } from '../../tcg/advice';
import { getCard, loadMeta } from '../../tcg/cards';
import { normName } from '../../tcg/decklist';
import type { DeckEntry } from '../../tcg/deck';
import { isBasicEnergy } from '../../tcg/deck';
import { formatInfo, type FormatId } from '../../tcg/formats';
import type { PriceSnapshot } from '../../tcg/prices';
import { CardImage } from './bits';
import { snapUnit } from './usePrices';
import type { TcgData } from './useTcg';

const pools = new Map<string, Promise<PoolCard[]>>();
/** Every card the format's tournament lists play, with text (for roles); loaded once per format */
function formatPool(format: FormatId, tcg: TcgData): Promise<PoolCard[]> {
  let p = pools.get(format);
  if (!p) {
    p = loadMeta(format).then(async (meta) => {
      const ids = [...new Set((meta?.archetypes ?? []).flatMap((a) => a.cards.map((c) => c.id)))];
      const cards = await Promise.all(ids.map((id) => getCard(id)));
      return ids.flatMap((id, i) => {
        const row = tcg.byId.get(id);
        return row && cards[i] ? [{ row, card: cards[i]! }] : [];
      });
    });
    pools.set(format, p);
  }
  return p;
}

export function AdvicePanel({ deck, entries, tcg, snap }: { deck: TcgDeck; entries: DeckEntry[]; tcg: TcgData; snap?: PriceSnapshot }) {
  const [open, setOpen] = useState(true);
  const { updateDeck, setCount } = useDecksStore.getState();
  const collection = useCollectionStore((s) => s.cards);
  const { data: meta } = usePromise(() => loadMeta(deck.format), [deck.format]);
  const ownedIds = collection.map((o) => o.cardId).sort().join(',');

  // the format's pool plus the cards you own, so your own cards can be suggested too
  const { data: pool } = usePromise(async () => {
    const base = await formatPool(deck.format, tcg);
    const have = new Set(base.map((p) => p.row.i));
    const extra = ownedIds ? ownedIds.split(',').filter((id) => !have.has(id)) : [];
    const cards = await Promise.all(extra.map((id) => getCard(id)));
    return [...base, ...extra.flatMap((id, i) => (cards[i] && tcg.byId.get(id) ? [{ row: tcg.byId.get(id)!, card: cards[i]! }] : []))];
  }, [deck.format, tcg, ownedIds]);

  const ownedByName = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of collection) {
      const name = tcg.byId.get(o.cardId)?.n;
      if (name) m.set(normName(name), (m.get(normName(name)) ?? 0) + o.qty);
    }
    return m;
  }, [collection, tcg]);
  const tracking = collection.length > 0;

  const advice = useMemo(() => {
    if (!pool || !adviceReady(entries)) return undefined;
    return advise({
      entries,
      format: deck.format,
      meta,
      pool,
      owned: tracking ? (name) => ownedByName.get(normName(name)) ?? 0 : undefined,
      price: snap ? (id) => snapUnit(snap, id) : undefined,
      archetypeId: deck.archetype,
    });
  }, [pool, entries, deck.format, meta, tracking, ownedByName, snap, deck.archetype]);

  if (!adviceReady(entries)) return null;
  const max = formatInfo(deck.format).maxCopies;
  const countOf = (name: string) => entries.filter((e) => normName(e.row.n) === normName(name)).reduce((n, e) => n + e.count, 0);

  /** Set how many of a card name the deck plays, adjusting the print already there (or adding this one) */
  const setName = (name: string, id: string, n: number) => {
    const there = entries.filter((e) => normName(e.row.n) === normName(name));
    if (!there.length) return setCount(deck.id, id, n);
    const keep = there.sort((a, b) => b.count - a.count)[0];
    const others = there.reduce((sum, e) => sum + (e === keep ? 0 : e.count), 0);
    setCount(deck.id, keep.row.i, Math.max(0, n - others));
  };
  const swap = (out: DeckEntry, to: string) => {
    const there = deck.cards.find((c) => c.id === to)?.count ?? 0;
    updateDeck(deck.id, { cards: [...deck.cards.filter((c) => c.id !== out.row.i && c.id !== to), { id: to, count: Math.min(there + out.count, isBasicEnergy(out.row) ? 59 : max) }] });
  };

  const total = advice ? advice.compare.filter((c) => c.kind !== 'unusual').length + advice.fills.length + advice.replacements.length : 0;

  return (
    <section className={`${card} p-3 text-sm`}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 text-left">
        <span className="font-semibold">Suggestions{advice ? ` (${total})` : ''}</span>
        <span className="text-xs text-slate-500">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open &&
        (!advice ? (
          <p className="mt-2 text-slate-500">Looking at this format’s tournament lists…</p>
        ) : (
          <div className="mt-2 space-y-4">
            {meta && (
              <div className="flex flex-wrap items-center gap-2">
                {advice.match ? (
                  <span>
                    Compared with{' '}
                    <Link to={`/tcg/meta/${deck.format}/${advice.match.arch.id}`} className={link}>
                      {advice.match.arch.name}
                    </Link>{' '}
                    ({Math.round(advice.match.similarity * 100)}% alike, {advice.match.arch.lists} lists)
                  </span>
                ) : (
                  <span className="text-slate-500">Doesn’t look like a known {formatInfo(deck.format).name} archetype.</span>
                )}
                <select
                  value={deck.archetype ?? ''}
                  onChange={(e) => updateDeck(deck.id, { archetype: e.target.value || undefined })}
                  className={`${input} max-w-[14rem] text-xs`}
                  aria-label="Archetype to compare with"
                >
                  <option value="">Closest match</option>
                  {advice.candidates.map((c) => (
                    <option key={c.arch.id} value={c.arch.id}>
                      {c.arch.name} ({Math.round(c.similarity * 100)}%)
                    </option>
                  ))}
                  {deck.archetype && !advice.candidates.some((c) => c.arch.id === deck.archetype) && advice.match && (
                    <option value={deck.archetype}>{advice.match.arch.name}</option>
                  )}
                </select>
              </div>
            )}

            {advice.compare.length > 0 && (
              <div>
                <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Against the archetype</h4>
                <ul className="space-y-1">
                  {advice.compare.map((c) => (
                    <CompareLine key={`${c.kind}-${c.name}`} item={c} tcg={tcg} max={max} have={countOf(c.name)} onSet={(n) => setName(c.name, c.id, n)} />
                  ))}
                </ul>
              </div>
            )}

            {advice.fills.map((f) => (
              <div key={f.role}>
                <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{f.text}</h4>
                <OptionList options={f.options} action="Add" onPick={(o) => setName(o.row.n, o.row.i, Math.min(max, countOf(o.row.n) + Math.max(1, Math.min(2, f.want - f.have))))} />
              </div>
            ))}

            {advice.replacements.map((r) => (
              <div key={r.out.row.i}>
                <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {r.out.count} {r.out.row.n}: {r.why}
                </h4>
                <OptionList options={r.options} action="Swap in" onPick={(o) => swap(r.out, o.row.i)} />
              </div>
            ))}

            {!total && <p className="text-slate-500">Nothing to suggest: it lines up with its archetype and covers the usual roles.</p>}
            <p className="text-[11px] text-slate-400">
              From {meta ? `${meta.lists.toLocaleString()} recent ${formatInfo(deck.format).name} tournament lists` : 'rules of thumb'}
              {tracking ? ', your collection' : ''}
              {snap ? ` and ${snap.fetchedAt} prices` : ''}. Suggestions, not rules: off-meta choices can be right.
            </p>
          </div>
        ))}
    </section>
  );
}

const KIND_STYLE: Record<CompareItem['kind'], string> = {
  missing: 'text-red-800 dark:text-red-300',
  fewer: 'text-amber-800 dark:text-amber-300',
  more: 'text-slate-700 dark:text-slate-300',
  unusual: 'text-slate-500',
};

function CompareLine({ item, tcg, max, have, onSet }: { item: CompareItem; tcg: TcgData; max: number; have: number; onSet: (n: number) => void }) {
  const row = tcg.byId.get(item.id);
  const target = Math.min(max, item.usual);
  return (
    <li className="flex items-center gap-2">
      {row && <CardImage card={row} className="w-6 shrink-0" />}
      <span className={`min-w-0 flex-1 ${KIND_STYLE[item.kind]}`}>{item.text}</span>
      {item.kind === 'unusual' ? null : (
        <button onClick={() => onSet(target)} disabled={have === target} className="shrink-0 rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800">
          {item.kind === 'more' ? `Set to ${target}` : have ? `Make it ${target}` : `Add ${target}`}
        </button>
      )}
    </li>
  );
}

function OptionList({ options, action, onPick }: { options: Option[]; action: string; onPick: (o: Option) => void }) {
  return (
    <ul className="grid gap-1 sm:grid-cols-2">
      {options.map((o) => (
        <li key={o.row.i} className="flex items-center gap-2 rounded border border-slate-200 p-1 dark:border-slate-700">
          <CardImage card={o.row} className="w-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <Link to={`/tcg/cards/${o.row.i}`} className="block truncate font-medium hover:underline">
              {o.row.n}
            </Link>
            <div className="truncate text-[11px] text-slate-500">{o.reasons.join(' · ')}</div>
          </div>
          <button onClick={() => onPick(o)} className="shrink-0 rounded bg-slate-900 px-2 py-0.5 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900">
            {action}
          </button>
        </li>
      ))}
    </ul>
  );
}
