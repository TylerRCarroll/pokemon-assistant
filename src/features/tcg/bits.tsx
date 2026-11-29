import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Tooltip } from '../../components/Tooltip';
import { input } from '../../components/ui';
import { cardImage, illegalReason, isPresumed, legalIn, limitlessImage, SETS } from '../../tcg/cards';
import { FORMATS, type FormatId } from '../../tcg/formats';
import { RULE_TERMS } from '../../tcg/rules';
import type { EnergyType, IndexRow } from '../../tcg/types';

const ENERGY_COLOR: Record<EnergyType, { bg: string; fg: string; letter: string }> = {
  Grass: { bg: '#3f9a3a', fg: '#fff', letter: 'G' },
  Fire: { bg: '#e4572e', fg: '#fff', letter: 'R' },
  Water: { bg: '#2f8fd8', fg: '#fff', letter: 'W' },
  Lightning: { bg: '#f2c418', fg: '#1e293b', letter: 'L' },
  Psychic: { bg: '#9b59b6', fg: '#fff', letter: 'P' },
  Fighting: { bg: '#b5651d', fg: '#fff', letter: 'F' },
  Darkness: { bg: '#2d3a4a', fg: '#fff', letter: 'D' },
  Metal: { bg: '#8a9aa8', fg: '#fff', letter: 'M' },
  Fairy: { bg: '#e573b5', fg: '#fff', letter: 'Y' },
  Dragon: { bg: '#b49a2f', fg: '#fff', letter: 'N' },
  Colorless: { bg: '#e2e8f0', fg: '#1e293b', letter: 'C' },
};

/** A round Energy symbol with the letter TCG Live and deck lists use ({R} for Fire, {C} for Colorless...) */
export function EnergyIcon({ type, size = 18 }: { type: EnergyType; size?: number }) {
  const c = ENERGY_COLOR[type] ?? ENERGY_COLOR.Colorless;
  return (
    <span
      title={type}
      aria-label={type}
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold ring-1 ring-black/20"
      style={{ width: size, height: size, backgroundColor: c.bg, color: c.fg, fontSize: size * 0.55 }}
    >
      {c.letter}
    </span>
  );
}

export function EnergyCost({ cost }: { cost: EnergyType[] }) {
  if (!cost.length) return <span className="text-xs text-slate-500">free</span>;
  return (
    <span className="inline-flex gap-0.5">
      {cost.map((t, i) => (
        <EnergyIcon key={i} type={t} />
      ))}
    </span>
  );
}

// How TCGdex's image server is doing this session: after a few failures and no successes it's probably down,
// so cards go straight to the backup instead of waiting on a failed request each
let tcgdexLoaded = 0;
let tcgdexFailed = 0;
const tcgdexDown = () => tcgdexFailed >= 3 && tcgdexLoaded === 0;

/** A card scan from TCGdex, then Limitless's copy if that fails, then a plain text stand-in */
export function CardImage({
  card,
  size = 'low',
  className = '',
}: {
  card: IndexRow | { set: string; number: string; name: string; hasImage?: boolean };
  size?: 'low' | 'high';
  className?: string;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const name = 'i' in card ? card.n : card.name;
  const hasImage = 'i' in card ? !!card.img : !!card.hasImage;
  const tcgdex = hasImage ? cardImage(card, size) : undefined;
  const backup = limitlessImage(card, size);
  const sources = (tcgdexDown() ? [backup, tcgdex] : [tcgdex, backup]).filter((s): s is string => !!s);
  const src = sources.find((s) => !failed.includes(s));
  return (
    <div className={`relative aspect-[63/88] overflow-hidden rounded-[4.5%] bg-slate-200 dark:bg-slate-800 ${className}`}>
      {src ? (
        <img
          key={src}
          src={src}
          alt={name}
          loading="lazy"
          decoding="async"
          onLoad={() => src === tcgdex && tcgdexLoaded++}
          onError={() => {
            if (src === tcgdex) tcgdexFailed++;
            setFailed((f) => [...f, src]);
          }}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full items-center justify-center p-2 text-center text-xs text-slate-500">{name}</div>
      )}
    </div>
  );
}

const FORMAT_SHORT: Record<FormatId, string> = { standard: 'STD', expanded: 'EXP', glc: 'GLC' };

/** Small STD / EXP / GLC chips: solid when legal, struck through when not */
export function LegalityChips({ row }: { row: IndexRow }) {
  return (
    <span className="inline-flex gap-1">
      {FORMATS.map((f) => {
        const ok = legalIn(row, f.id);
        const presumed = ok && f.id === 'standard' && isPresumed(row);
        return (
          <span
            key={f.id}
            title={ok ? `Legal in ${f.name}${presumed ? ' (presumed: newest set)' : ''}` : illegalReason(row, f.id)}
            className={`rounded px-1 text-[10px] font-semibold ${
              ok
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                : 'bg-slate-100 text-slate-400 line-through dark:bg-slate-800 dark:text-slate-500'
            }`}
          >
            {FORMAT_SHORT[f.id]}
            {presumed && '*'}
          </span>
        );
      })}
    </span>
  );
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TERMS = [...RULE_TERMS].sort((a, b) => b.term.length - a.term.length);
// Energy symbols are written {R}, {C}... in card text; rule terms are matched as whole words
const TERM_RE = new RegExp(`\\{([A-Z])\\}|\\b(${TERMS.map((t) => escape(t.term)).join('|')})(?![\\w'’])`, 'g');
const termFor = (word: string) => TERMS.find((t) => t.term === word);
const LETTER_TYPE = Object.fromEntries(Object.entries(ENERGY_COLOR).map(([type, c]) => [c.letter, type as EnergyType]));

/** Card text with Energy symbols drawn and rule terms ("Bench", "Special Condition", ...) linked to the rules guide */
export function CardText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TERM_RE)) {
    if (m.index === undefined) continue;
    const energy = m[1] && LETTER_TYPE[m[1]];
    if (energy) {
      parts.push(text.slice(last, m.index));
      parts.push(
        <span key={m.index} className="mx-px inline-block align-[-3px]">
          <EnergyIcon type={energy} size={15} />
        </span>,
      );
      last = m.index + m[0].length;
      continue;
    }
    const t = m[2] ? termFor(m[2]) : undefined;
    if (!t) continue;
    parts.push(text.slice(last, m.index));
    parts.push(
      <Tooltip key={m.index} content={<p>{t.tip}</p>}>
        <Link to={`/tcg/rules/${t.topic}`} className="underline decoration-dotted underline-offset-2 hover:text-blue-700 dark:hover:text-blue-400">
          {m[0]}
        </Link>
      </Tooltip>,
    );
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return (
    <>
      {text.split('\n').length > 1
        ? // keep the card's paragraph breaks
          splitLines(parts)
        : parts}
    </>
  );
}

/** Turn "\n\n" inside the string parts into line breaks */
function splitLines(parts: ReactNode[]) {
  return parts.map((p, i) =>
    typeof p === 'string' ? (
      <Fragment key={`s${i}`}>
        {p.split(/\n+/).map((line, j, all) => (
          <Fragment key={j}>
            {line}
            {j < all.length - 1 && <br />}
          </Fragment>
        ))}
      </Fragment>
    ) : (
      p
    ),
  );
}

/** Segmented buttons, the same look as the Dex tabs */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex overflow-hidden rounded border border-slate-300 text-sm dark:border-slate-700">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`px-3 py-1 ${
            value === o.value ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const SERIES = (() => {
  const groups = new Map<string, typeof SETS>();
  for (const s of SETS) groups.set(s.seriesName, [...(groups.get(s.seriesName) ?? []), s]);
  return [...groups];
})();

/** Pick a set (expansion), grouped by series, newest first */
export function SetSelect({ value, onChange, className = '' }: { value: string; onChange: (set: string) => void; className?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={`${input} ${className}`} aria-label="Set">
      <option value="">Any set</option>
      {SERIES.map(([name, sets]) => (
        <optgroup key={name} label={name}>
          {sets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.code ? ` (${s.code})` : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
