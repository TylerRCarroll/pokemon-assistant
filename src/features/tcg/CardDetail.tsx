import { useMemo, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { card, link } from '../../components/ui';
import { usePromise } from '../../lib/usePromise';
import { getCard, getSet, illegalReason, isPresumed, kindLabel, legalIn, loadIndex, prizeCount, SETS } from '../../tcg/cards';
import { FORMATS, STANDARD } from '../../tcg/formats';
import { printsOf } from '../../tcg/search';
import { CardImage, CardText, EnergyCost, EnergyIcon } from './bits';
import { CardTile } from './CardsPage';

export function CardDetail() {
  const { id = '' } = useParams();
  const { data: cardData, loading } = usePromise(() => getCard(id), [id]);
  const { data: index } = usePromise(loadIndex, []);
  const row = index?.cards.find((r) => r.i === id);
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
                <EnergyCost cost={a.cost} />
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

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
