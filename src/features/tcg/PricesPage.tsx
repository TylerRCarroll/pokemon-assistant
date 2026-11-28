import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { card, link } from '../../components/ui';
import { usePromise } from '../../lib/usePromise';
import { useCollectionStore, VARIANT_LABEL } from '../../state/tcg';
import { getCard, getSet } from '../../tcg/cards';
import { usd } from '../../tcg/prices';
import { CardImage } from './bits';
import { CardSearchBox } from './CardSearchBox';
import { PricePanel } from './PricePanel';
import { useLivePrices, useSnapshot } from './usePrices';
import { useTcg } from './useTcg';

export function PricesPage() {
  const tcg = useTcg();
  const snap = useSnapshot();
  const [params, setParams] = useSearchParams();
  const id = params.get('card') ?? '';
  const { data: picked } = usePromise(() => (id ? getCard(id) : Promise.resolve(undefined)), [id]);
  const live = useLivePrices(id ? [id] : []);
  const owned = useCollectionStore((s) => s.cards);

  // collection value from the snapshot, in the finish you own
  const value = useMemo(() => {
    if (!snap || !tcg) return undefined;
    let total = 0;
    let unpriced = 0;
    const items = owned.flatMap((o) => {
      const row = tcg.byId.get(o.cardId);
      const v = snap.cards[o.cardId]?.v;
      const each = v?.[o.variant]?.[0] ?? (o.variant === 'normal' ? (v?.holo?.[0] ?? v?.reverse?.[0]) : undefined);
      if (!row) return [];
      if (each === undefined) {
        unpriced += o.qty;
        return [];
      }
      total += each * o.qty;
      return [{ o, row, each }];
    });
    return { total, unpriced, top: items.sort((a, b) => b.each - a.each).slice(0, 10) };
  }, [owned, snap, tcg]);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Prices</h1>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Prices from <strong>TCGplayer</strong> (US) and <strong>Cardmarket</strong> (EU, converted to dollars), side by side and averaged. Live
        prices come from TCGdex for the cards you open. Deck costs and collection value use a snapshot
        {snap ? ` from ${snap.fetchedAt}` : ''}.
      </p>

      {tcg && <CardSearchBox tcg={tcg} prints placeholder="Look up a card’s price (pick the print)…" onPick={(r) => setParams({ card: r.i })} />}

      {picked && tcg && (
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Link to={`/tcg/cards/${picked.id}`}>
            <CardImage card={picked} className="mx-auto w-40 shadow" />
          </Link>
          <div className="min-w-0 space-y-1">
            <Link to={`/tcg/cards/${picked.id}`} className="text-lg font-semibold hover:underline">
              {picked.name}
            </Link>
            <div className="text-sm text-slate-500">
              {getSet(picked.set)?.name} · {picked.number} · {picked.rarity}
            </div>
            <PricePanel card={picked} snap={snap} live={live?.get(picked.id)} loading={!live?.has(picked.id)} />
          </div>
        </div>
      )}

      {value && owned.length > 0 && (
        <section className={`${card} p-3`}>
          <h2 className="font-semibold">
            Your collection: about {usd(value.total)}
            {value.unpriced > 0 && <span className="ml-2 text-xs font-normal text-slate-500">({value.unpriced} copies have no price)</span>}
          </h2>
          <p className="mb-2 text-xs text-slate-500">TCGplayer market prices from the {snap?.fetchedAt} snapshot, in the finish you own.</p>
          <ol className="space-y-1 text-sm">
            {value.top.map(({ o, row, each }) => (
              <li key={o.id} className="flex items-center gap-2">
                <CardImage card={row} className="w-7 shrink-0" />
                <button onClick={() => setParams({ card: row.i })} className={`${link} min-w-0 flex-1 truncate text-left`}>
                  {row.n} <span className="font-normal text-slate-500">{getSet(row.s)?.code} {row.no} · {VARIANT_LABEL[o.variant]}</span>
                </button>
                <span className="tabular-nums">
                  {o.qty > 1 && <span className="text-xs text-slate-500">{o.qty} × </span>}
                  {usd(each)}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
