import { card as cardCls } from '../../components/ui';
import { aggregate, FINISH_LABEL, finishesOf, playFinish, usd, type LivePrices, type PriceSnapshot } from '../../tcg/prices';
import type { TcgCard } from '../../tcg/types';

/** Every finish of a card, each source's price and the average, with where each number came from */
export function PricePanel({ card, snap, live, loading }: { card: TcgCard; snap?: PriceSnapshot; live?: LivePrices; loading?: boolean }) {
  if (!snap) return null;
  const entry = snap.cards[card.id];
  const finishes = finishesOf(card, entry, live);
  const base = playFinish(card, entry, live);
  const quotes = finishes.map((f) => aggregate(f, { live, snap: entry, snapDate: snap.fetchedAt, usdPerEur: snap.usdPerEur, base, name: card.name }));
  const any = quotes.some((q) => q.sources.length);

  return (
    <section className={`${cardCls} p-3 text-sm`}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Prices</h2>
        <span className="text-xs text-slate-500">{loading ? 'Checking live prices…' : live ? 'Live from TCGdex' : `Snapshot from ${snap.fetchedAt}`}</span>
      </div>
      {!any ? (
        <p className="text-slate-500">No price listed for this card on TCGplayer or Cardmarket.</p>
      ) : (
        <div className="space-y-3">
          {quotes
            .filter((q) => q.sources.length)
            .map((q) => (
              <div key={q.finish}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{FINISH_LABEL[q.finish]}</span>
                  <span>
                    <span className="text-lg font-bold">{usd(q.usd)}</span>
                    {q.sources.length > 1 && q.low !== q.high && (
                      <span className="ml-1 text-xs text-slate-500">
                        avg of {q.sources.length} ({usd(q.low)}–{usd(q.high)})
                      </span>
                    )}
                  </span>
                </div>
                <ul className="mt-1 space-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                  {q.sources.map((s) => (
                    <li key={s.id} className="flex flex-wrap justify-between gap-x-2">
                      <span>
                        {s.url ? (
                          <a href={s.url} target="_blank" rel="noreferrer" className="font-medium text-blue-700 hover:underline dark:text-blue-400">
                            {s.label} ↗
                          </a>
                        ) : (
                          <span className="font-medium">{s.label}</span>
                        )}{' '}
                        {s.detail}
                      </span>
                      <span className="tabular-nums">
                        {s.currency === 'EUR' ? `€${s.value.toFixed(2)} ≈ ${usd(s.usd)}` : usd(s.usd)}
                        {s.asOf && <span className="text-slate-400"> · {s.live ? s.asOf : `snapshot ${s.asOf}`}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-400">
        Near Mint, ungraded. Cardmarket (EU) is converted at €1 = ${snap.usdPerEur.toFixed(4)} (ECB, {snap.fetchedAt}). Prints with matching
        listings can share a price.
      </p>
    </section>
  );
}
