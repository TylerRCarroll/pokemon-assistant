// Typing a big stack of cards into the collection, set by set (the format is described in src/tcg/bulk.ts)
import { useMemo, useState } from 'react';
import { card as cardBox } from '../../components/ui';
import { usePromise } from '../../lib/usePromise';
import { bySet, checkFinishes, finishDataKnown, parseBulk, retryText, totals } from '../../tcg/bulk';
import { getSet, loadSet } from '../../tcg/cards';
import type { Variant } from '../../state/tcg';
import type { TcgCard } from '../../tcg/types';
import type { TcgData } from './useTcg';

const EXAMPLE = `[ASC]
001
005 H
012 RH
020 x3
031 044 052 RH
[DLR]
007
018 H`;

export function BulkImport({ tcg, onAdd }: { tcg: TcgData; onAdd: (entries: { cardId: string; variant: Variant; qty: number }[]) => void }) {
  const [text, setText] = useState('');
  const [left, setLeft] = useState<string>();
  const parsed = useMemo(() => (text.trim() ? parseBulk(text, tcg.resolver) : undefined), [text, tcg]);
  // the named sets' card data, to check finishes (one download per set, then cached)
  const setIds = useMemo(() => [...new Set(parsed?.items.map((i) => i.setId) ?? [])].sort().join(','), [parsed]);
  const { data: sets, loading } = usePromise(async () => {
    const ids = setIds ? setIds.split(',') : [];
    return new Map(await Promise.all(ids.map(async (id) => [id, await loadSet(id)] as [string, TcgCard[]])));
  }, [setIds]);
  const result = useMemo(() => {
    if (!parsed) return undefined;
    if (!sets) return parsed;
    const cards = new Map([...sets.values()].flat().map((c) => [c.id, c]));
    return checkFinishes(parsed, (id) => cards.get(id), (setId) => finishDataKnown(sets.get(setId) ?? []));
  }, [parsed, sets]);
  const unchecked = sets ? [...sets].filter(([, cards]) => !finishDataKnown(cards)).map(([id]) => getSet(id)?.name ?? id) : [];
  const copies = result?.items.reduce((n, e) => n + e.qty, 0) ?? 0;
  const notes = result?.items.filter((i) => i.note) ?? [];

  const add = () => {
    if (!result) return;
    onAdd(totals(result.items));
    // what couldn't be added stays in the box to fix
    const rest = retryText(result.problems);
    setText(rest);
    setLeft(rest ? `Added ${copies} ${copies === 1 ? 'card' : 'cards'}. The lines that couldn't be added are left in the box, with the reason after //: fix them and add again.` : undefined);
  };

  return (
    <section className={`${cardBox} space-y-2 p-3 text-sm`}>
      <div className="font-semibold">Bulk add by set</div>
      <p className="text-slate-600 dark:text-slate-400">
        Start each set with its code in brackets, like <code>[ASC]</code>, then one card number per line. Add <code>H</code> for holo or{' '}
        <code>RH</code> for reverse holo (upper or lower case), and <code>x3</code> for three copies (or just repeat the line). Several numbers can
        share a line, and <code>//</code> starts a comment. Copies are added to what you already have.
      </p>
      {left && <p className="rounded bg-amber-50 p-2 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">{left}</p>}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={12}
        spellCheck={false}
        autoCapitalize="characters"
        placeholder={EXAMPLE}
        aria-label="Cards to add, set by set"
        className="w-full rounded border border-slate-300 p-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-800"
      />
      {result && (
        <div className="space-y-1">
          {result.items.length > 0 && (
            <ul className="space-y-0.5">
              {bySet(result.items).map((s) => (
                <li key={s.header}>
                  <span className="font-mono">{s.header}</span> {getSet(s.setId)?.name ?? ''}: {s.copies} {s.copies === 1 ? 'card' : 'cards'}
                  {s.holo > 0 && `, ${s.holo} holo`}
                  {s.reverse > 0 && `, ${s.reverse} reverse holo`}
                </li>
              ))}
            </ul>
          )}
          {loading && <p className="text-xs text-slate-500">Checking which finishes each card comes in…</p>}
          {unchecked.length > 0 && (
            <p className="text-xs text-slate-500">Finishes aren't checked for {unchecked.join(', ')}: the card data doesn't list them yet.</p>
          )}
          {notes.length > 0 && (
            <ul className="ml-4 list-disc text-xs text-slate-600 dark:text-slate-400">
              {notes.map((i) => (
                <li key={`${i.line}-${i.cardId}`}>
                  Line {i.line}: {i.note}, so it's added as that.
                </li>
              ))}
            </ul>
          )}
          {result.problems.length > 0 && (
            <div className="text-amber-800 dark:text-amber-300">
              <div className="font-medium">
                {result.problems.length} {result.problems.length === 1 ? "card or line can't" : "cards or lines can't"} be added yet; they'll stay in the
                box to fix:
              </div>
              <ul className="ml-4 list-disc">
                {result.problems.slice(0, 30).map((p, i) => (
                  <li key={i}>
                    Line {p.line}
                    {p.text && (
                      <>
                        {' '}
                        <span className="font-mono">{p.text}</span>
                      </>
                    )}
                    : {p.why}
                  </li>
                ))}
                {result.problems.length > 30 && <li>…and {result.problems.length - 30} more</li>}
              </ul>
            </div>
          )}
        </div>
      )}
      <button
        disabled={!copies || loading}
        onClick={add}
        className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900"
      >
        {copies ? `Add ${copies} ${copies === 1 ? 'card' : 'cards'}` : 'Add cards'}
      </button>
    </section>
  );
}
