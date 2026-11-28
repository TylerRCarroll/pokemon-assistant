import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { input } from '../../components/ui';
import { usePromise } from '../../lib/usePromise';
import { getSet, kindLabel, loadIndex, SETS } from '../../tcg/cards';
import { FORMATS, type FormatId } from '../../tcg/formats';
import { searchCards } from '../../tcg/search';
import { ENERGY_TYPES, type EnergyType, type IndexRow } from '../../tcg/types';
import { CardImage, LegalityChips, Segmented } from './bits';

const PAGE = 60;
type Category = '' | IndexRow['c'];

const SUB_LABEL: Record<string, string> = { Stage1: 'Stage 1', Stage2: 'Stage 2', Normal: 'Basic', Tool: 'Pokémon Tool' };
const subLabel = (s: string) => SUB_LABEL[s] ?? s;

export function CardsPage() {
  const [params, setParams] = useSearchParams();
  const { data: index } = usePromise(loadIndex, []);
  const [shown, setShown] = useState(PAGE);

  const q = params.get('q') ?? '';
  const format = (params.get('format') ?? '') as FormatId | '';
  const category = (params.get('cat') ?? '') as Category;
  const type = (params.get('type') ?? '') as EnergyType | '';
  const sub = params.get('sub') ?? '';
  const set = params.get('set') ?? '';
  const unique = params.get('all') !== '1';

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
    setShown(PAGE);
  };

  const rows = index?.cards;
  // subtypes that exist for the chosen category, most common first
  const subs = useMemo(() => {
    if (!rows || !category) return [];
    const counts = new Map<string, number>();
    for (const r of rows) if (r.c === category && r.st) counts.set(r.st, (counts.get(r.st) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  }, [rows, category]);

  const hits = useMemo(
    () =>
      rows
        ? searchCards(rows, SETS, {
            q,
            format: format || undefined,
            category: category || undefined,
            type: type || undefined,
            sub: sub || undefined,
            set: set || undefined,
            unique: unique && !set,
          })
        : [],
    [rows, q, format, category, type, sub, set, unique],
  );

  const series = useMemo(() => {
    const groups = new Map<string, typeof SETS>();
    for (const s of SETS) groups.set(s.seriesName, [...(groups.get(s.seriesName) ?? []), s]);
    return [...groups];
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold">Cards</h1>
        <input
          value={q}
          onChange={(e) => update({ q: e.target.value })}
          placeholder="Search by name…"
          aria-label="Search cards by name"
          className={`${input} min-w-0 flex-1 sm:max-w-xs`}
        />
        <select value={format} onChange={(e) => update({ format: e.target.value })} className={input} aria-label="Format">
          <option value="">Any format</option>
          {FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              Legal in {f.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Category>
          value={category}
          onChange={(c) => update({ cat: c, sub: '', type: c === 'P' || c === '' ? type : '' })}
          options={[
            { value: '', label: 'All' },
            { value: 'P', label: 'Pokémon' },
            { value: 'T', label: 'Trainer' },
            { value: 'E', label: 'Energy' },
          ]}
        />
        {(category === '' || category === 'P') && (
          <select value={type} onChange={(e) => update({ type: e.target.value })} className={input} aria-label="Pokémon type">
            <option value="">Any type</option>
            {ENERGY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
        {subs.length > 0 && (
          <select value={sub} onChange={(e) => update({ sub: e.target.value })} className={input} aria-label="Kind">
            <option value="">Any kind</option>
            {subs.map((s) => (
              <option key={s} value={s}>
                {subLabel(s)}
              </option>
            ))}
          </select>
        )}
        <select value={set} onChange={(e) => update({ set: e.target.value })} className={`${input} max-w-[14rem]`} aria-label="Set">
          <option value="">Any set</option>
          {series.map(([name, sets]) => (
            <optgroup key={name} label={name}>
              {sets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.code ? ` (${s.code})` : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {!set && (
          <label className="flex items-center gap-1 text-sm text-slate-600 dark:text-slate-400">
            <input type="checkbox" checked={!unique} onChange={(e) => update({ all: e.target.checked ? '1' : '' })} />
            Every print
          </label>
        )}
      </div>

      {!rows ? (
        <p className="text-sm text-slate-500">Loading cards…</p>
      ) : (
        <>
          <p className="text-xs text-slate-500">
            {hits.length.toLocaleString()} {hits.length === 1 ? 'card' : 'cards'}
            {unique && !set && ' (newest print of each; tick “Every print” for all)'} · data from TCGdex, {index.fetchedAt}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {hits.slice(0, shown).map((r) => (
              <CardTile key={r.i} row={r} />
            ))}
          </div>
          {hits.length > shown && (
            <div className="text-center">
              <button
                onClick={() => setShown(shown + PAGE)}
                className="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                Show more ({(hits.length - shown).toLocaleString()} left)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function CardTile({ row }: { row: IndexRow }) {
  const set = getSet(row.s);
  return (
    <Link to={`/tcg/cards/${row.i}`} className="group block space-y-1">
      <CardImage card={row} className="shadow-sm transition group-hover:shadow-md group-hover:ring-2 group-hover:ring-blue-400" />
      <div className="text-sm font-medium leading-tight group-hover:underline">{row.n}</div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
        <span title={set?.name}>
          {set?.code ?? set?.name} {row.no}
        </span>
        <LegalityChips row={row} />
      </div>
      <div className="text-[11px] text-slate-500">{kindLabel(row)}</div>
    </Link>
  );
}
