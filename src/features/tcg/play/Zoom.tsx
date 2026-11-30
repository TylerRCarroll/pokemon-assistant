// Tap any face-up card to see it large with its full text; tap outside (or press Esc) to close. Whatever can be done
// with the card right now (play it, choose it, send it out) is offered under the picture.
import { useEffect, useState, type ReactNode } from 'react';
import { cardOf } from '../../../tcg/sim/cards';
import { maxHp, providesOf } from '../../../tcg/sim/mods';
import type { Db, GameState, Uid } from '../../../tcg/sim/types';
import { ZoomContext, type ZoomRequest } from './zoomContext';
import { CardImage, EnergyCost } from '../bits';
import type { TcgData } from '../useTcg';



export function ZoomProvider({ s, db, tcg, children }: { s: GameState; db: Db; tcg: TcgData; children: ReactNode }) {
  // kept with the position it was opened on: after a move the card may not be where it was, so it closes
  const [opened, setOpened] = useState<{ z: ZoomRequest; s: GameState }>();
  const zoom = opened?.s === s ? opened.z : undefined;
  const close = () => setOpened(undefined);
  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpened(undefined);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);
  return (
    <ZoomContext.Provider value={(z) => setOpened({ z, s })}>
      {children}
      {zoom && s.cards[zoom.uid] && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={close} role="dialog" aria-modal="true" aria-label={cardOf(s, db, zoom.uid).name}>
          <div
            className="max-h-[92vh] w-full max-w-sm space-y-2 overflow-y-auto rounded-lg bg-white p-3 text-sm shadow-xl dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <CardImage card={tcg.byId.get(s.cards[zoom.uid]) ?? { set: '', number: '', name: cardOf(s, db, zoom.uid).name }} size="high" className="mx-auto w-full max-w-[18rem]" />
            <CardText s={s} db={db} uid={zoom.uid} inPlay={zoom.inPlay} />
            {zoom.controls && <div className="flex flex-col gap-1 border-t border-slate-200 pt-2 dark:border-slate-700">{zoom.controls(close)}</div>}
            <button className="w-full rounded border border-slate-300 py-1.5 text-sm dark:border-slate-700" onClick={close}>
              Close
            </button>
          </div>
        </div>
      )}
    </ZoomContext.Provider>
  );
}

const CONDITION: Record<string, string> = { asleep: 'Asleep', paralyzed: 'Paralyzed', confused: 'Confused', poisoned: 'Poisoned', burned: 'Burned' };

/** The card's text, readable even when its picture is missing or small */
function CardText({ s, db, uid, inPlay }: { s: GameState; db: Db; uid: Uid; inPlay?: ZoomRequest['inPlay'] }) {
  const c = cardOf(s, db, uid);
  const isPokemon = inPlay && inPlay.slot.stack[inPlay.slot.stack.length - 1] === uid;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-base font-semibold">{c.name}</span>
        <span className="text-xs text-slate-500">
          {c.category === 'Pokemon' ? `${c.stage === 'Basic' ? 'Basic' : c.stage === 'Stage1' ? 'Stage 1' : c.stage === 'Stage2' ? 'Stage 2' : ''} ${c.types?.join('/')} · ${c.hp} HP` : c.category === 'Trainer' ? c.trainerType : c.basicEnergy ? 'Basic Energy' : 'Special Energy'}
        </span>
      </div>
      {isPokemon && (
        <div className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">
          {maxHp(s, db, inPlay!) - inPlay!.slot.damage}/{maxHp(s, db, inPlay!)} HP left
          {inPlay!.slot.conditions.length > 0 && ` · ${inPlay!.slot.conditions.map((x) => CONDITION[x]).join(', ')}`}
          {inPlay!.slot.energy.length > 0 && ` · Energy: ${inPlay!.slot.energy.map((e) => `${cardOf(s, db, e).name} (${providesOf(s, db, inPlay!, e).join(', ') || 'nothing'})`).join(', ')}`}
          {inPlay!.slot.tool !== undefined && ` · Tool: ${cardOf(s, db, inPlay!.slot.tool).name}`}
          {inPlay!.slot.stack.length > 1 && ` · evolved from ${inPlay!.slot.stack.slice(0, -1).map((u) => cardOf(s, db, u).name).join(' → ')}`}
        </div>
      )}
      {c.abilities?.map((a) => (
        <div key={a.name}>
          <span className="font-semibold text-red-700 dark:text-red-400">{a.type === 'Ability' ? 'Ability' : a.type}: </span>
          <span className="font-semibold">{a.name}</span>
          <p className="text-slate-700 dark:text-slate-300">{a.effect}</p>
        </div>
      ))}
      {c.attacks?.map((a) => (
        <div key={a.name}>
          <div className="flex items-center gap-1.5">
            <EnergyCost cost={a.cost ?? []} />
            <span className="font-semibold">{a.name}</span>
            {a.damage && <span className="ml-auto font-semibold">{a.damage}</span>}
          </div>
          {a.effect && <p className="text-slate-700 dark:text-slate-300">{a.effect}</p>}
        </div>
      ))}
      {c.category === 'Pokemon' && (
        <div className="text-xs text-slate-500">
          Weakness {c.weaknesses?.map((w) => `${w.type} ${w.value || '×2'}`).join(', ') || 'none'} · Resistance {c.resistances?.map((r) => `${r.type} ${r.value}`).join(', ') || 'none'} · Retreat{' '}
          {c.retreat ?? 0}
          {c.prizes && c.prizes > 1 ? ` · gives up ${c.prizes} Prize cards` : ''}
        </div>
      )}
      {c.category !== 'Pokemon' && c.effect && <p className="whitespace-pre-line text-slate-700 dark:text-slate-300">{c.effect}</p>}
      {c.category !== 'Pokemon' && !c.effect && !c.basicEnergy && <p className="text-xs text-slate-500">No card text in the data yet.</p>}
    </div>
  );
}
