import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { card, input } from '../../components/ui';
import { useDecksStore } from '../../state/tcg';
import type { ParsedList } from '../../tcg/decklist';
import { FORMATS, formatInfo, type FormatId } from '../../tcg/formats';
import { CardImage } from './bits';
import { CollectionSuggest } from './CollectionSuggest';
import { useTcg, type TcgData } from './useTcg';

export function DecksPage() {
  const tcg = useTcg();
  const decks = useDecksStore((s) => s.decks);
  const createDeck = useDecksStore((s) => s.createDeck);
  const navigate = useNavigate();
  const [format, setFormat] = useState<FormatId>('standard');
  const [importing, setImporting] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  const sorted = [...decks].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold">Decks</h1>
        <select value={format} onChange={(e) => setFormat(e.target.value as FormatId)} className={input} aria-label="Format for a new deck">
          {FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <button
          onClick={() => navigate(`/tcg/decks/${createDeck(`New ${formatInfo(format).name} deck`, format)}`)}
          className="rounded bg-slate-900 px-3 py-1 text-sm font-medium text-white dark:bg-slate-100 dark:text-slate-900"
        >
          New deck
        </button>
        <button
          onClick={() => setImporting(!importing)}
          aria-expanded={importing}
          className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Import a list…
        </button>
        <button
          onClick={() => setSuggesting(!suggesting)}
          aria-expanded={suggesting}
          className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Suggest from my collection…
        </button>
      </div>

      {suggesting && tcg && <CollectionSuggest format={format} tcg={tcg} />}

      {importing && tcg && (
        <ImportPanel
          tcg={tcg}
          format={format}
          action="Create deck"
          hint="Paste a deck list from TCG Live or Limitless (“4 Ultra Ball SVI 196” per line)."
          onImport={(parsed, name) => {
            const id = createDeck(name || `Imported ${formatInfo(format).name} deck`, format, parsed.cards);
            setImporting(false);
            navigate(`/tcg/decks/${id}`, { state: { unmatched: parsed.unmatched, guessed: parsed.guessed } });
          }}
          askName
        />
      )}

      {!sorted.length ? (
        <p className={`${card} p-4 text-sm text-slate-600 dark:text-slate-400`}>
          No decks yet. Start an empty one, or import a list. You can paste the starter decks from TCG Live, or any list from a tournament
          site.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sorted.map((d) => {
            const count = d.cards.reduce((n, c) => n + c.count, 0);
            // the deck's face: its most-played Pokémon
            const face = tcg && d.cards.map((c) => tcg.byId.get(c.id)).filter((r) => r?.c === 'P').sort((a, b) => (b!.hp ?? 0) - (a!.hp ?? 0))[0];
            return (
              <li key={d.id}>
                <Link to={`/tcg/decks/${d.id}`} className={`${card} flex gap-3 p-3 hover:ring-2 hover:ring-blue-400`}>
                  {face ? <CardImage card={face} className="w-14 shrink-0" /> : <div className="aspect-[63/88] w-14 shrink-0 rounded bg-slate-100 dark:bg-slate-800" />}
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{d.name}</div>
                    <div className="text-sm text-slate-500">
                      {formatInfo(d.format).name} · {count} cards
                    </div>
                    <div className="text-xs text-slate-400">edited {new Date(d.updatedAt).toLocaleDateString()}</div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Paste a list, see what matched, then act on it */
export function ImportPanel({
  tcg,
  format,
  action,
  hint,
  askName,
  onImport,
}: {
  tcg: TcgData;
  format?: FormatId;
  action: string;
  hint: string;
  askName?: boolean;
  onImport: (parsed: ParsedList, name: string) => void;
}) {
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const parsed = text.trim() ? tcg.resolver.parse(text, format) : undefined;
  const count = parsed?.cards.reduce((n, c) => n + c.count, 0) ?? 0;
  return (
    <div className={`${card} space-y-2 p-3`}>
      <p className="text-sm text-slate-600 dark:text-slate-400">{hint}</p>
      {askName && <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Deck name" className={`${input} w-full sm:w-72`} />}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        placeholder={'Pokémon: 12\n4 Dreepy TWM 128\n…'}
        className={`${input} block w-full font-mono text-xs`}
        aria-label="Card list"
      />
      {parsed && (
        <div className="space-y-1 text-xs">
          <p>
            {count} cards matched ({parsed.cards.length} different).
          </p>
          {parsed.unmatched.length > 0 && (
            <p className="text-red-700 dark:text-red-400">
              Not found, left out: {parsed.unmatched.map((l) => `“${l}”`).join(', ')}
            </p>
          )}
          {parsed.guessed.length > 0 && (
            <details className="text-amber-800 dark:text-amber-300">
              <summary>{parsed.guessed.length} matched by name only</summary>
              <ul className="ml-4 list-disc">
                {parsed.guessed.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      <button
        disabled={!parsed?.cards.length}
        onClick={() => parsed && onImport(parsed, name.trim())}
        className="rounded bg-slate-900 px-3 py-1 text-sm font-medium text-white disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900"
      >
        {action}
      </button>
    </div>
  );
}
