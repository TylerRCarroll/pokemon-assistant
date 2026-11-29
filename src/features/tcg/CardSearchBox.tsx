import { useMemo, useState } from "react";
import { input } from "../../components/ui";
import { usePromise } from "../../lib/usePromise";
import { getCard, getSet, kindLabel, legalIn, SETS } from "../../tcg/cards";
import type { FormatId } from "../../tcg/formats";
import { FINISH_LABEL, type Finish } from "../../tcg/prices";
import { searchCards } from "../../tcg/search";
import type { IndexRow, TcgCard } from "../../tcg/types";
import { CardImage, SetSelect } from "./bits";
import type { TcgData } from "./useTcg";

/**
 * Type a name, pick a print. With a format, legal prints come first and illegal ones are marked.
 * `prints` shows every print (for the collection, where the exact one matters) instead of one per name.
 * `finishes` splits each print into the finishes it comes in (normal, holo, reverse holo...), one row each.
 * `setPicker` adds a set dropdown; with a set picked, the whole set is listed before you type.
 * Typing a set code and number ("pikachu asc", "ASC 16") finds one print.
 */
export function CardSearchBox({
  tcg,
  format,
  prints = false,
  placeholder = "Add a card…",
  finishes,
  note,
  setPicker = false,
  onPick,
}: {
  tcg: TcgData;
  format?: FormatId;
  prints?: boolean;
  placeholder?: string;
  finishes?: (row: IndexRow, card?: TcgCard) => Finish[];
  /** extra text for a row, e.g. how many you own */
  note?: (row: IndexRow, finish?: Finish) => string | undefined;
  setPicker?: boolean;
  onPick: (row: IndexRow, finish?: Finish) => void;
}) {
  const [q, setQ] = useState("");
  const [set, setSet] = useState("");
  const [focused, setFocused] = useState(false);
  const hits = useMemo(() => {
    if (q.trim().length < 2 && !(set && focused)) return [];
    const found = searchCards(tcg.rows, SETS, {
      q,
      set: set || undefined,
      unique: !prints,
    });
    // a picked set is browsable as a whole; a plain search shows the best few
    const limit = set ? 400 : 12;
    if (!format) return found.slice(0, limit);
    // legal prints first, keeping the search's order otherwise
    return [
      ...found.filter((r) => legalIn(r, format)),
      ...found.filter((r) => !legalIn(r, format)),
    ].slice(0, limit);
  }, [q, tcg, format, prints, set, focused]);
  // the finishes need the card's full data, loaded per set (cached after the first time)
  const { data: cards } = usePromise(
    async () => (finishes ? Promise.all(hits.map((r) => getCard(r.i))) : []),
    [hits, !!finishes],
  );
  const rows = useMemo(
    () =>
      hits.flatMap((r, i): { row: IndexRow; finish?: Finish }[] =>
        finishes && cards?.length === hits.length
          ? finishes(r, cards[i]).map((finish) => ({ row: r, finish }))
          : [{ row: r }],
      ),
    [hits, cards, finishes],
  );
  const pick = (r: { row: IndexRow; finish?: Finish }) => {
    onPick(r.row, r.finish);
    // keep the list open while browsing a set, so you can add card after card
    if (!set) setQ("");
  };

  return (
    <div
      className="relative"
      onFocus={() => setFocused(true)}
      onBlur={(e) =>
        !e.currentTarget.contains(e.relatedTarget) && setFocused(false)
      }
    >
      <div className="flex gap-2">
        {setPicker && (
          <SetSelect
            value={set}
            onChange={setSet}
            className="w-32 shrink-0 sm:w-40"
          />
        )}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && rows[0]) pick(rows[0]);
            if (e.key === "Escape") setQ("");
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          className={`${input} min-w-0 flex-1`}
        />
      </div>
      {rows.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-96 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {rows.map(({ row: r, finish }) => {
            const set = getSet(r.s);
            const ok = !format || legalIn(r, format);
            const extra = note?.(r, finish);
            return (
              <li key={`${r.i}|${finish ?? ""}`}>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick({ row: r, finish })}
                  className="flex w-full items-center gap-2 px-2 py-1 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <CardImage card={r} className="w-8 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate font-medium ${ok ? "" : "text-slate-400 line-through"}`}
                    >
                      {r.n}
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      {set?.code ?? set?.name} {r.no} ·{" "}
                      {finish ? FINISH_LABEL[finish] : kindLabel(r)}
                      {!ok && " · not legal here"}
                      {extra && ` · ${extra}`}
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
