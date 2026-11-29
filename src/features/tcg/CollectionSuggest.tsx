import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { card, link } from '../../components/ui';
import { usePromise } from '../../lib/usePromise';
import { useCollectionStore, useDecksStore } from '../../state/tcg';
import { getCard, getSet, loadMeta } from '../../tcg/cards';
import { normName } from '../../tcg/decklist';
import { FORMATS, formatInfo, type FormatId } from '../../tcg/formats';
import { deckCards, decksFromCollection, type BuildLine, type CollectionDeck, type CollectionMode } from '../../tcg/fromCollection';
import { usd } from '../../tcg/prices';
import type { MetaFile } from '../../tcg/meta';
import type { IndexRow } from '../../tcg/types';
import { CardImage, Segmented } from './bits';
import { snapUnit, useSnapshot } from './usePrices';
import { signature, type TcgData } from './useTcg';

type FormatPick = FormatId | 'any';
type FormatDeck = CollectionDeck & { format: FormatId };

/** Tournament decks you could build from the cards you own, best covered first, in one format or all of them */
export function CollectionSuggest({ format: initial, tcg }: { format: FormatId; tcg: TcgData }) {
  const owned = useCollectionStore((s) => s.cards);
  const decks = useDecksStore((s) => s.decks);
  const [mode, setMode] = useState<CollectionMode>('free');
  const [pick, setPick] = useState<FormatPick>(initial);
  const snap = useSnapshot();
  const formats = pick === 'any' ? FORMATS.map((f) => f.id) : [pick];
  const { data: metas, loading } = usePromise(
    async () => (await Promise.all(formats.map((f) => loadMeta(f)))).filter((m): m is MetaFile => !!m),
    [pick],
  );
  const meta = metas?.length ? metas : undefined;

  // Pokémon play as the same card only with the same attacks and Abilities, which needs their text
  const ownedKey = owned.map((o) => o.cardId).join(',');
  const deckKey = decks.map((d) => d.cards.map((c) => c.id).join(',')).join(';');
  const { data: keys } = usePromise(async () => {
    if (!meta) return undefined;
    const ids = new Set<string>();
    const add = (id: string) => tcg.byId.get(id)?.c === 'P' && ids.add(id);
    owned.forEach((o) => add(o.cardId));
    decks.forEach((d) => d.cards.forEach((c) => add(c.id)));
    meta.forEach((m) => m.archetypes.forEach((a) => a.samples.forEach((s) => s.cards.forEach((c) => add(c.id)))));
    const list = [...ids];
    const cards = await Promise.all(list.map((id) => getCard(id)));
    return new Map(list.map((id, i) => [id, cards[i] ? signature(cards[i]!) : (tcg.byId.get(id)?.n ?? id)]));
  }, [meta, ownedKey, deckKey, tcg]);

  const suggestions = useMemo((): FormatDeck[] | undefined => {
    if (!meta || !keys) return undefined;
    const playKey = (r: IndexRow) => (r.c === 'P' ? (keys.get(r.i) ?? r.n) : normName(r.n));
    const all = meta.flatMap((m) =>
      decksFromCollection({ meta: m, format: m.format, rows: tcg.byId, owned, decks, mode, playKey }).map((d) => ({ ...d, format: m.format })),
    );
    // across formats: fewest cards to get first, then the more played deck
    return all.sort((a, b) => a.missing - b.missing || b.arch.share - a.arch.share).slice(0, pick === 'any' ? 9 : 6);
  }, [meta, keys, tcg, owned, decks, mode, pick]);

  const name = pick === 'any' ? 'any format' : formatInfo(pick).name;
  return (
    <section className={`${card} space-y-3 p-3 text-sm`}>
      <h2 className="font-semibold">Decks from your collection</h2>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<FormatPick>
          value={pick}
          onChange={setPick}
          options={[...FORMATS.map((f) => ({ value: f.id as FormatPick, label: f.id === 'glc' ? 'GLC' : f.name })), { value: 'any', label: 'Any' }]}
        />
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'free', label: 'Cards not in a deck' },
            { value: 'all', label: 'Include cards in my decks' },
          ]}
        />
      </div>
      <p className="text-xs text-slate-500">
        {mode === 'free'
          ? 'Uses only copies your other decks don’t already play, so you can build it without taking a deck apart.'
          : 'Uses every copy you own. Cards your other decks play are pointed out, since one copy can’t be in two paper decks at once.'}{' '}
        Basic Energy isn’t counted: most players have plenty.
      </p>

      {!owned.length ? (
        <p className="text-slate-600 dark:text-slate-400">
          Your <Link to="/tcg/collection" className={link}>collection</Link> is empty. Add the cards you own and this will find tournament decks you can build from them.
        </p>
      ) : !meta && !loading && metas ? (
        <p className="text-slate-600 dark:text-slate-400">There are no tournament lists for {name} to build from.</p>
      ) : !suggestions ? (
        <p className="text-slate-500">Matching your cards against {name} tournament lists…</p>
      ) : !suggestions.length ? (
        <p className="text-slate-600 dark:text-slate-400">
          {mode === 'free' ? 'None of your free cards' : 'None of your cards'} appear in recent {name} tournament lists yet.
          {mode === 'free' && ' Try including the cards in your decks.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {suggestions.map((d) => (
            <Suggestion
              key={`${d.format}-${d.arch.id}`}
              deck={d}
              format={d.format}
              showFormat={pick === 'any'}
              tcg={tcg}
              mode={mode}
              unit={snap ? (id) => snapUnit(snap, id) : undefined}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Suggestion({
  deck: d,
  format,
  showFormat,
  tcg,
  mode,
  unit,
}: {
  deck: CollectionDeck;
  format: FormatId;
  showFormat: boolean;
  tcg: TcgData;
  mode: CollectionMode;
  unit?: (id: string) => number | undefined;
}) {
  const createDeck = useDecksStore((s) => s.createDeck);
  const updateDeck = useDecksStore((s) => s.updateDeck);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // the deck's face: its biggest Pokémon
  const face = d.lines.filter((l) => l.row.c === 'P').sort((x, y) => (y.row.hp ?? 0) - (x.row.hp ?? 0))[0]?.row;
  const pct = Math.round((d.owned / d.total) * 100);

  // what's left to buy, at snapshot prices
  let toBuy = 0;
  let unpriced = 0;
  for (const l of d.lines) {
    const short = l.need - l.have;
    if (!short) continue;
    const each = unit?.(l.row.i);
    if (each === undefined) unpriced += short;
    else toBuy += each * short;
  }

  // decks this one would take cards from (all mode), or that hold cards it still needs (free mode)
  const touched = new Map<string, string[]>();
  for (const l of d.lines) {
    if (mode === 'all' ? !l.have : !l.held) continue;
    for (const u of l.inDecks) touched.set(u.deckName, [...(touched.get(u.deckName) ?? []), l.row.n]);
  }

  const create = () => {
    const id = createDeck(`${d.arch.name} (from collection)`, format, deckCards(d));
    if (touched.size && mode === 'all')
      updateDeck(id, { notes: `Shares cards with: ${[...touched].map(([deck, cards]) => `${deck} (${[...new Set(cards)].join(', ')})`).join('; ')}` });
    navigate(`/tcg/decks/${id}`);
  };

  return (
    <li className="rounded border border-slate-200 p-2 dark:border-slate-700">
      <div className="flex gap-3">
        {face && <CardImage card={face} className="w-12 shrink-0" />}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Link to={`/tcg/meta/${format}/${d.arch.id}`} className="font-semibold hover:underline">
              {d.arch.name}
            </Link>
            {showFormat && (
              <span className="rounded bg-slate-100 px-1.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">{formatInfo(format).name}</span>
            )}
            <span className="text-xs text-slate-500">{d.arch.share < 0.005 ? 'under 1%' : `${Math.round(d.arch.share * 100)}%`} of the format</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-slate-200 dark:bg-slate-700" aria-hidden>
            <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
          </div>
          <p>
            You have {d.owned} of {d.total} cards ({pct}%)
            {d.missing > 0 ? (
              <>
                {' · '}
                <span className="text-amber-800 dark:text-amber-300">{d.missing} to get</span>
                {unit && toBuy > 0 && ` ≈ ${usd(toBuy)}${unpriced ? ` + ${unpriced} unpriced` : ''}`}
              </>
            ) : (
              ' · nothing to buy'
            )}
          </p>
          {touched.size > 0 && (
            <p className="text-xs text-blue-800 dark:text-blue-300">
              {mode === 'all' ? `Uses ${d.shared ? `${d.shared} ` : ''}cards that are in: ` : 'Some of what’s missing is in: '}
              {[...touched].map(([deck, cards], i) => (
                <span key={deck}>
                  {i > 0 && '; '}
                  <span className="font-medium">{deck}</span> ({[...new Set(cards)].join(', ')})
                </span>
              ))}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button onClick={create} className="rounded bg-slate-900 px-2 py-1 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900">
              Create this deck
            </button>
            <button
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {open ? 'Hide list' : 'Show list'}
            </button>
          </div>
        </div>
      </div>
      {open && (
        <ul className="mt-2 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
          {d.lines.map((l, i) => (
            <Line key={`${l.row.i}-${i}`} line={l} mode={mode} tcg={tcg} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Line({ line: l, mode, tcg }: { line: BuildLine; mode: CollectionMode; tcg: TcgData }) {
  const set = getSet(l.row.s);
  const short = l.need - l.have;
  // other prints of yours standing in for the list's
  const swapped = l.cards.filter((c) => c.id !== l.row.i).map((c) => tcg.byId.get(c.id)).filter((r): r is IndexRow => !!r);
  const notes = [
    l.assumed ? 'Basic Energy' : short ? (l.have ? `have ${l.have}, need ${short} more` : 'need all') : 'have them',
    swapped.length ? `your ${swapped.map((r) => `${getSet(r.s)?.code ?? r.s} ${r.no}`).join(', ')}` : undefined,
    mode === 'free' && l.held ? `${l.held} more in your decks` : undefined,
    mode === 'all' && l.have && l.inDecks.length ? `also in ${l.inDecks.map((u) => `${u.deckName} (${u.count})`).join(', ')}` : undefined,
  ].filter(Boolean);
  return (
    <li className="flex gap-2">
      <span className="w-4 shrink-0 text-right font-semibold tabular-nums">{l.need}</span>
      <span className="min-w-0 flex-1">
        <Link to={`/tcg/cards/${l.row.i}`} className="hover:underline">
          {l.row.n}
        </Link>{' '}
        <span className="text-slate-400">
          {set?.code} {l.row.no}
        </span>
        <span className={`block ${short && !l.assumed ? 'text-amber-800 dark:text-amber-300' : 'text-slate-500'}`}>{notes.join(' · ')}</span>
      </span>
    </li>
  );
}
