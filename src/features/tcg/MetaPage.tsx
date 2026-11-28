import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { card, link } from '../../components/ui';
import { usePromise } from '../../lib/usePromise';
import { useDecksStore } from '../../state/tcg';
import { getCard, legalIn, loadMeta } from '../../tcg/cards';
import type { DeckEntry } from '../../tcg/deck';
import type { DeckCard } from '../../tcg/decklist';
import { FORMATS, formatInfo, type FormatId } from '../../tcg/formats';
import type { Archetype, MetaFile, MetaList } from '../../tcg/meta';
import { usd, type PriceSnapshot } from '../../tcg/prices';
import { CardImage, Segmented } from './bits';
import { findCheaperPrints, snapUnit, useSnapshot } from './usePrices';
import { useTcg, type TcgData } from './useTcg';

const pctText = (p: number) => `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`;

/** A list's cost at snapshot prices; unpriced cards are counted */
function listCost(cards: DeckCard[], snap: PriceSnapshot) {
  let usdTotal = 0;
  let unpriced = 0;
  for (const c of cards) {
    const each = snapUnit(snap, c.id);
    if (each === undefined) unpriced += c.count;
    else usdTotal += each * c.count;
  }
  return { usd: usdTotal, unpriced };
}

/**
 * A rough budget figure for sorting the archetype table without loading card text: the cheapest sample, with every
 * Trainer and Energy at its cheapest legal print of the same name (Pokémon at the listed print).
 */
function budgetEstimate(a: Archetype, tcg: TcgData, snap: PriceSnapshot, cheapestByName: Map<string, number>) {
  let best: number | undefined;
  for (const s of a.samples) {
    let total = 0;
    for (const c of s.cards) {
      const row = tcg.byId.get(c.id);
      const each = row && row.c !== 'P' ? (cheapestByName.get(row.n) ?? snapUnit(snap, c.id)) : snapUnit(snap, c.id);
      total += (each ?? 0) * c.count;
    }
    best = best === undefined ? total : Math.min(best, total);
  }
  return best;
}

/** Limitless's archetype icons are Pokémon names; Showdown's sprite set covers nearly all of them */
function ArchIcons({ icons }: { icons: string[] }) {
  return (
    <span className="flex shrink-0 -space-x-2">
      {icons.slice(0, 2).map((i) => (
        <img
          key={i}
          src={`https://play.pokemonshowdown.com/sprites/gen5/${i}.png`}
          alt=""
          loading="lazy"
          className="h-10 w-10 [image-rendering:pixelated]"
          onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')}
        />
      ))}
      {!icons.length && <span className="h-10 w-10" />}
    </span>
  );
}

type Sort = 'popular' | 'winning' | 'budget';

export function MetaPage() {
  const { format: f = 'standard', arch } = useParams();
  const format = (FORMATS.some((x) => x.id === f) ? f : 'standard') as FormatId;
  const navigate = useNavigate();
  const { data: meta, loading } = usePromise(() => loadMeta(format), [format]);
  const tcg = useTcg();
  const snap = useSnapshot();

  const picked = meta?.archetypes.find((a) => a.id === arch);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold">Popular decks</h1>
        <Segmented<FormatId> value={format} onChange={(v) => navigate(`/tcg/meta/${v}`)} options={FORMATS.map((x) => ({ value: x.id, label: x.id === 'glc' ? 'GLC' : x.name }))} />
      </div>
      {loading ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : !meta || !meta.archetypes.length ? (
        <p className={`${card} p-4 text-sm text-slate-600 dark:text-slate-400`}>No tournament data for {formatInfo(format).name} yet (run npm run fetch:meta).</p>
      ) : picked && tcg ? (
        <ArchetypeView arch={picked} meta={meta} tcg={tcg} snap={snap} />
      ) : (
        <ArchetypeTable meta={meta} tcg={tcg} snap={snap} />
      )}
    </div>
  );
}

function Source({ meta }: { meta: MetaFile }) {
  return (
    <p className="text-xs text-slate-500">
      {meta.lists.toLocaleString()} decklists from {meta.events} online tournaments, {meta.from} to {meta.to}, from{' '}
      <a href="https://play.limitlesstcg.com/" target="_blank" rel="noreferrer" className={link}>
        Limitless
      </a>
      . Grassroots events on TCG Live and similar, not the big in-person ones, so treat it as a guide to what’s good rather than the exact
      top-level meta.
    </p>
  );
}

function ArchetypeTable({ meta, tcg, snap }: { meta: MetaFile; tcg?: TcgData; snap?: PriceSnapshot }) {
  const [params, setParams] = useSearchParams();
  const sort = (params.get('sort') ?? 'popular') as Sort;
  const cheapestByName = useMemo(() => {
    const m = new Map<string, number>();
    if (!tcg || !snap) return m;
    for (const r of tcg.rows) {
      if (r.c === 'P' || !legalIn(r, meta.format)) continue;
      const each = snapUnit(snap, r.i);
      if (each !== undefined && each < (m.get(r.n) ?? Infinity)) m.set(r.n, each);
    }
    return m;
  }, [tcg, snap, meta.format]);
  const rows = useMemo(() => {
    const list = meta.archetypes.map((a) => ({ a, budget: tcg && snap ? budgetEstimate(a, tcg, snap, cheapestByName) : undefined }));
    if (sort === 'winning') list.sort((x, y) => y.a.winRate - x.a.winRate);
    if (sort === 'budget') list.sort((x, y) => (x.budget ?? Infinity) - (y.budget ?? Infinity));
    return list;
  }, [meta, sort, tcg, snap, cheapestByName]);

  return (
    <div className="space-y-3">
      <Source meta={meta} />
      <div className="flex items-center gap-2 text-sm">
        <span className="text-slate-500">Sort by</span>
        <Segmented<Sort>
          value={sort}
          onChange={(v) => setParams(v === 'popular' ? {} : { sort: v }, { replace: true })}
          options={[
            { value: 'popular', label: 'Most played' },
            { value: 'winning', label: 'Win rate' },
            { value: 'budget', label: 'Cheapest' },
          ]}
        />
      </div>
      <ul className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
        {rows.map(({ a, budget }) => (
          <li key={a.id}>
            <Link to={`/tcg/meta/${meta.format}/${a.id}`} className="flex items-center gap-3 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800">
              <ArchIcons icons={a.icons} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{a.name}</div>
                <div className="flex flex-wrap gap-x-3 text-xs text-slate-500">
                  <span>{a.lists} lists</span>
                  <span title="(wins + ties/2) / games">win rate {pctText(a.winRate)}</span>
                  <span title="Top 8 finishes (top 4 at events under 16 players)">{a.topCuts} top cuts</span>
                  {budget !== undefined && <span title="Cheapest sample list, with cheap prints of its Trainers and Energy">from ≈ {usd(budget)}</span>}
                </div>
              </div>
              <div className="w-24 shrink-0 text-right sm:w-40">
                <div className="text-sm font-semibold tabular-nums">{pctText(a.share)}</div>
                <div className="mt-1 h-1.5 rounded bg-slate-100 dark:bg-slate-800">
                  <div className="h-1.5 rounded bg-blue-500" style={{ width: `${Math.min(100, (a.share / rows[0].a.share) * 100)}%` }} />
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {meta.otherLists > 0 && <p className="text-xs text-slate-500">Plus {meta.otherLists} lists of decks played only once.</p>}
    </div>
  );
}

const SECTION = { P: 'Pokémon', T: 'Trainers', E: 'Energy' } as const;

function ArchetypeView({ arch, meta, tcg, snap }: { arch: Archetype; meta: MetaFile; tcg: TcgData; snap?: PriceSnapshot }) {
  return (
    <div className="space-y-4">
      <Link to={`/tcg/meta/${meta.format}`} className={`${link} text-sm`}>
        ← All {formatInfo(meta.format).name} decks
      </Link>
      <div className="flex items-center gap-3">
        <ArchIcons icons={arch.icons} />
        <div>
          <h2 className="text-xl font-bold">{arch.name}</h2>
          <div className="flex flex-wrap gap-x-3 text-sm text-slate-500">
            <span>{pctText(arch.share)} of lists</span>
            <span>
              {arch.wins}–{arch.losses}–{arch.ties} ({pctText(arch.winRate)})
            </span>
            <span>{arch.topCuts} top cuts</span>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
        <section className="space-y-3">
          <h3 className="font-semibold">What these lists play</h3>
          <p className="text-xs text-slate-500">
            Of {arch.lists} lists: how many play each card, and the usual number of copies. Cards in nearly every list are the core;
            the rest are choices.
          </p>
          {(['P', 'T', 'E'] as const).map((c) => {
            const part = arch.cards.filter((x) => x.c === c);
            if (!part.length) return null;
            return (
              <div key={c}>
                <h4 className="mb-1 text-sm font-semibold text-slate-600 dark:text-slate-400">{SECTION[c]}</h4>
                <ul className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
                  {part.map((x) => {
                    const row = tcg.byId.get(x.id);
                    return (
                      <li key={x.name} className="flex items-center gap-2 px-2 py-1">
                        {row && <CardImage card={row} className="w-8 shrink-0" />}
                        <Link to={`/tcg/cards/${x.id}`} className="min-w-0 flex-1 truncate text-sm hover:underline">
                          {x.name}
                        </Link>
                        <span className="w-12 shrink-0 text-right text-sm font-semibold tabular-nums" title={`average ${x.avg} copies when played`}>
                          ×{x.usual}
                        </span>
                        <span className="flex w-24 shrink-0 items-center gap-1 sm:w-32">
                          <span className="h-1.5 flex-1 rounded bg-slate-100 dark:bg-slate-800">
                            <span className="block h-1.5 rounded bg-emerald-500" style={{ width: `${x.inclusion * 100}%` }} />
                          </span>
                          <span className="w-9 text-right text-xs tabular-nums text-slate-500">{Math.round(x.inclusion * 100)}%</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </section>

        <aside className="space-y-3">
          <h3 className="font-semibold">Lists that did well</h3>
          {arch.samples.map((s, i) => (
            <SampleList key={`${s.eventId}-${i}`} sample={s} arch={arch} format={meta.format} tcg={tcg} snap={snap} />
          ))}
        </aside>
      </div>
    </div>
  );
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

function SampleList({ sample, arch, format, tcg, snap }: { sample: MetaList; arch: Archetype; format: FormatId; tcg: TcgData; snap?: PriceSnapshot }) {
  const createDeck = useDecksStore((s) => s.createDeck);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const cost = snap && listCost(sample.cards, snap);
  const count = sample.cards.reduce((n, c) => n + c.count, 0);
  const label = `${sample.placing ? `${ordinal(sample.placing)} of ${sample.players}` : `${sample.players} players`}`;

  const start = async (budget: boolean) => {
    let cards = sample.cards;
    if (budget && snap) {
      setBusy(true);
      const entries: DeckEntry[] = await Promise.all(
        sample.cards.flatMap((c) => {
          const row = tcg.byId.get(c.id);
          return row ? [getCard(c.id).then((card) => ({ row, count: c.count, card }))] : [];
        }),
      );
      const cheaper = await findCheaperPrints(entries, tcg, snap, format);
      const merged = new Map<string, number>();
      for (const c of sample.cards) {
        const to = cheaper.get(c.id)?.row.i ?? c.id;
        merged.set(to, (merged.get(to) ?? 0) + c.count);
      }
      cards = [...merged].map(([id, n]) => ({ id, count: n }));
    }
    const id = createDeck(`${arch.name}${budget ? ' (budget)' : ''}`, format, cards);
    navigate(`/tcg/decks/${id}`);
  };

  return (
    <div className={`${card} p-3 text-sm`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-slate-500">
          {sample.record.wins}–{sample.record.losses}–{sample.record.ties} · {sample.date}
        </span>
      </div>
      <a href={`https://play.limitlesstcg.com/tournament/${sample.eventId}/standings`} target="_blank" rel="noreferrer" className="block truncate text-xs text-slate-500 hover:underline">
        {sample.event} ↗
      </a>
      {cost && (
        <div className="mt-1 text-xs">
          ≈ {usd(cost.usd)} as listed{cost.unpriced ? ` (${cost.unpriced} cards unpriced)` : ''}
          {count !== 60 && <span className="text-amber-700 dark:text-amber-400"> · {count} cards matched</span>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <button onClick={() => start(false)} className="rounded bg-slate-900 px-2 py-1 text-xs font-medium text-white dark:bg-slate-100 dark:text-slate-900">
          Start a deck from this
        </button>
        {snap && (
          <button onClick={() => start(true)} disabled={busy} className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800">
            {busy ? 'Finding cheap prints…' : 'Budget version'}
          </button>
        )}
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="px-1 text-xs text-blue-700 hover:underline dark:text-blue-400">
          {open ? 'Hide list' : 'Show list'}
        </button>
      </div>
      {open && (
        <ul className="mt-2 columns-2 gap-4 text-xs">
          {sample.cards.map((c) => {
            const row = tcg.byId.get(c.id);
            return (
              <li key={c.id} className="truncate">
                {c.count}{' '}
                <Link to={`/tcg/cards/${c.id}`} className="hover:underline">
                  {row?.n ?? c.id}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
