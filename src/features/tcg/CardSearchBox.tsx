import { useMemo, useState } from 'react';
import { input } from '../../components/ui';
import { getSet, kindLabel, legalIn, SETS } from '../../tcg/cards';
import type { FormatId } from '../../tcg/formats';
import { searchCards } from '../../tcg/search';
import type { IndexRow } from '../../tcg/types';
import { CardImage } from './bits';
import type { TcgData } from './useTcg';

/**
 * Type a name, pick a print. With a format, legal prints come first and illegal ones are marked.
 * `prints` shows every print (for the collection, where the exact one matters) instead of one per name.
 */
export function CardSearchBox({
  tcg,
  format,
  prints = false,
  placeholder = 'Add a card…',
  onPick,
}: {
  tcg: TcgData;
  format?: FormatId;
  prints?: boolean;
  placeholder?: string;
  onPick: (row: IndexRow) => void;
}) {
  const [q, setQ] = useState('');
  const hits = useMemo(() => {
    if (q.trim().length < 2) return [];
    const found = searchCards(tcg.rows, SETS, { q, unique: !prints });
    if (!format) return found.slice(0, 12);
    // legal prints first, keeping the search's order otherwise
    return [...found.filter((r) => legalIn(r, format)), ...found.filter((r) => !legalIn(r, format))].slice(0, 12);
  }, [q, tcg, format, prints]);

  return (
    <div className="relative">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits[0]) {
            onPick(hits[0]);
            setQ('');
          }
          if (e.key === 'Escape') setQ('');
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${input} w-full`}
      />
      {hits.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-96 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {hits.map((r) => {
            const set = getSet(r.s);
            const ok = !format || legalIn(r, format);
            return (
              <li key={r.i}>
                <button
                  onClick={() => {
                    onPick(r);
                    setQ('');
                  }}
                  className="flex w-full items-center gap-2 px-2 py-1 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <CardImage card={r} className="w-8 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate font-medium ${ok ? '' : 'text-slate-400 line-through'}`}>{r.n}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {set?.code ?? set?.name} {r.no} · {kindLabel(r)}
                      {!ok && ' · not legal here'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
