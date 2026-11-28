import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { card, input, link } from '../../components/ui';
import { useCollectionStore, useDecksStore, VARIANT_LABEL, type Variant } from '../../state/tcg';
import { usePromise } from '../../lib/usePromise';
import { getCard, getSet, illegalReason, isPresumed, kindLabel, legalIn, loadIndex, prizeCount, SETS } from '../../tcg/cards';
import { FORMATS, STANDARD } from '../../tcg/formats';
import { printsOf } from '../../tcg/search';
import { CardImage, CardText, EnergyCost, EnergyIcon } from './bits';
import { CardTile } from './CardsPage';
import { QtyStepper } from './CollectionPage';
import { PricePanel } from './PricePanel';
import { useLivePrices, useSnapshot } from './usePrices';
import type { TcgCard } from '../../tcg/types';

export function CardDetail() {
  const { id = '' } = useParams();
  const { data: cardData, loading } = usePromise(() => getCard(id), [id]);
  const { data: index } = usePromise(loadIndex, []);
  const row = index?.cards.find((r) => r.i === id);
  const snap = useSnapshot();
  const live = useLivePrices(cardData ? [cardData.id] : []);
  const prints = useMemo(() => (index && cardData ? printsOf(index.cards, SETS, cardData.name).filter((r) => r.i !== id) : []), [index, cardData, id]);

  if (loading) return <p className="text-sm text-slate-500">Loading…</p>;
  if (!cardData) {
    return (
      <p className="text-sm">
        No card “{id}”. <Link to="/tcg/cards" className={link}>Back to cards</Link>
      </p>
    );
  }
  const c = cardData;
  const set = getSet(c.set);
  const prizes = prizeCount(c);

  return (
    <div className="space-y-4">
      <Link to="/tcg/cards" className={`${link} text-sm`}>
        ← Cards
      </Link>
      <div className="grid gap-4 md:grid-cols-[minmax(0,20rem)_1fr]">
        <CardImage card={c} size="high" className="mx-auto w-full max-w-[20rem] shadow-md" />

        <div className="min-w-0 space-y-4">
          <header>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="text-2xl font-bold">{c.name}</h1>
              {c.hp && <span className="text-lg font-semibold">{c.hp} HP</span>}
              {c.types?.map((t) => <EnergyIcon key={t} type={t} size={22} />)}
            </div>
            <div className="text-sm text-slate-500">
              {row ? kindLabel(row) : c.category}
              {c.evolvesFrom && (
                <>
                  {' · evolves from '}
                  <Link to={`/tcg/cards?q=${encodeURIComponent(c.evolvesFrom)}&cat=P`} className={link}>
                    {c.evolvesFrom}
                  </Link>
                </>
              )}
              {prizes && prizes > 1 && <> · gives up <strong>{prizes} Prize cards</strong> when Knocked Out</>}
            </div>
          </header>

          {c.abilities?.map((a) => (
            <section key={a.name} className={`${card} p-3`}>
              <div className="mb-1 flex items-center gap-2">
                <span className="rounded bg-red-600 px-1.5 text-[11px] font-bold uppercase text-white">{a.type}</span>
                <span className="font-semibold">{a.name}</span>
              </div>
              <p className="text-sm">
                <CardText text={a.effect} />
              </p>
            </section>
          ))}

          {c.attacks?.map((a, i) => (
            <section key={`${a.name}${i}`} className={`${card} p-3`}>
              <div className="mb-1 flex items-center gap-2">
                <EnergyCost cost={a.cost ?? []} />
                <span className="font-semibold">{a.name}</span>
                {a.damage && <span className="ml-auto text-lg font-bold">{a.damage}</span>}
              </div>
              {a.effect && (
                <p className="text-sm">
                  <CardText text={a.effect} />
                </p>
              )}
            </section>
          ))}

          {c.effect && (
            <section className={`${card} p-3`}>
              <p className="text-sm">
                <CardText text={c.effect} />
              </p>
            </section>
          )}

          {c.category === 'Pokemon' && (
            <dl className="grid grid-cols-3 gap-2 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Weakness</dt>
                <dd className="flex items-center gap-1">
                  {c.weaknesses?.map((w) => (
                    <span key={w.type} className="inline-flex items-center gap-1">
                      <EnergyIcon type={w.type} /> {w.value}
                    </span>
                  )) ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Resistance</dt>
                <dd className="flex items-center gap-1">
                  {c.resistances?.map((w) => (
                    <span key={w.type} className="inline-flex items-center gap-1">
                      <EnergyIcon type={w.type} /> {w.value}
                    </span>
                  )) ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">
                  <Link to="/tcg/rules/retreat" className="hover:underline">
                    Retreat
                  </Link>
                </dt>
                <dd>{c.retreat ? <EnergyCost cost={Array(c.retreat).fill('Colorless')} /> : 'free'}</dd>
              </div>
            </dl>
          )}

          <section className={`${card} divide-y divide-slate-100 text-sm dark:divide-slate-800`}>
            {row &&
              FORMATS.map((f) => {
                const ok = legalIn(row, f.id);
                return (
                  <div key={f.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span>{f.name}</span>
                    <span className={ok ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}>
                      {ok ? (f.id === 'standard' && isPresumed(row) ? 'Legal (presumed)' : 'Legal') : illegalReason(row, f.id)}
                    </span>
                  </div>
                );
              })}
            {row && isPresumed(row) && (
              <p className="px-3 py-2 text-xs text-slate-500">
                This set is newer than the {STANDARD.rotation.slice(0, 4)} rotation and its regulation marks aren’t in the data yet, so it’s
                counted as Standard legal.
              </p>
            )}
          </section>

          <MineAndDecks card={c} />
          <PricePanel card={c} snap={snap} live={live?.get(c.id)} loading={!live?.has(c.id)} />

          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
            <Info label="Set">
              <Link to={`/tcg/cards?set=${c.set}`} className={link}>
                {set?.name ?? c.set}
              </Link>
            </Info>
            <Info label="Number">
              {c.number}
              {set ? ` / ${set.official}` : ''}
              {set?.code ? ` · ${set.code}` : ''}
            </Info>
            {set?.releaseDate && <Info label="Released">{set.releaseDate}</Info>}
            {c.rarity && <Info label="Rarity">{c.rarity}</Info>}
            {c.regulationMark && <Info label="Regulation mark">{c.regulationMark}</Info>}
            {c.illustrator && <Info label="Illustrator">{c.illustrator}</Info>}
          </dl>
        </div>
      </div>

      {prints.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Other prints named {c.name}</h2>
          <p className="text-xs text-slate-500">Prints with the same name count together toward a deck’s copy limit, even when their text differs.</p>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
            {prints.slice(0, 24).map((r) => (
              <CardTile key={r.i} row={r} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** How many you own in each finish this card was printed in, and a quick add to one of your decks */
function MineAndDecks({ card: c }: { card: TcgCard }) {
  const all = useCollectionStore((s) => s.cards);
  const owned = useMemo(() => all.filter((o) => o.cardId === c.id), [all, c.id]);
  const setQty = useCollectionStore((s) => s.setQty);
  const decks = useDecksStore((s) => s.decks);
  const { setCount, createDeck } = useDecksStore.getState();
  const navigate = useNavigate();
  const [deckId, setDeckId] = useState('');
  const [added, setAdded] = useState<string>();

  const variants = (['normal', 'holo', 'reverse', 'firstEdition'] as Variant[]).filter((v) => c.variants[v]);
  // anything already owned in a finish the data doesn't list still gets its row
  for (const o of owned) if (!variants.includes(o.variant)) variants.push(o.variant);
  if (!variants.length) variants.push('normal');
  const target = decks.find((d) => d.id === deckId) ?? [...decks].sort((a, b) => b.updatedAt - a.updatedAt)[0];

  const addToDeck = () => {
    if (!target) {
      navigate(`/tcg/decks/${createDeck(`${c.name} deck`, 'standard', [{ id: c.id, count: 1 }])}`);
      return;
    }
    const has = target.cards.find((x) => x.id === c.id)?.count ?? 0;
    setCount(target.id, c.id, has + 1);
    setAdded(`Added to ${target.name} (${has + 1} there now).`);
    setTimeout(() => setAdded(undefined), 3000);
  };

  return (
    <section className={`${card} space-y-3 p-3 text-sm`}>
      <div>
        <h2 className="mb-1 font-semibold">Your copies</h2>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {variants.map((v) => (
            <div key={v} className="flex items-center gap-2">
              <span className="text-slate-600 dark:text-slate-400">{VARIANT_LABEL[v]}</span>
              <QtyStepper qty={owned.find((o) => o.variant === v)?.qty ?? 0} onChange={(q) => setQty(c.id, v, q)} label={`${VARIANT_LABEL[v]} ${c.name}`} />
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {decks.length > 1 && (
          <select value={target?.id ?? ''} onChange={(e) => setDeckId(e.target.value)} className={input} aria-label="Deck to add to">
            {[...decks]
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        )}
        <button onClick={addToDeck} className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">
          {target ? (decks.length > 1 ? 'Add to deck' : `Add to ${target.name}`) : 'Start a deck with this'}
        </button>
        {added && (
          <span className="text-emerald-700 dark:text-emerald-400">
            {added}{' '}
            <Link to={`/tcg/decks/${target?.id}`} className={link}>
              Open
            </Link>
          </span>
        )}
      </div>
    </section>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
