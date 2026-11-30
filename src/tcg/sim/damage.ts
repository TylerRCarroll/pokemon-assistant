// Attack damage: the printed number, then Weakness and Resistance on the Active Pokémon
import type { EnergyType, TypeMod } from '../types';

/** "180+" -> 180, "60×" -> 60, "" -> 0 */
export function baseDamage(printed?: string): number {
  const m = /\d+/.exec(printed ?? '');
  return m ? Number(m[0]) : 0;
}

/** Apply a Weakness ("×2", "+20") or Resistance ("-30") value */
function modify(damage: number, mod: TypeMod): number {
  const v = mod.value.replace('−', '-').trim();
  const n = Number(/\d+/.exec(v)?.[0] ?? 0);
  if (/^[x×]/i.test(v)) return damage * (n || 2);
  if (v.startsWith('+')) return damage + n;
  if (v.startsWith('-')) return damage - n;
  // an empty value on modern cards means the usual ×2 for a Weakness
  return v === '' ? damage * 2 : damage + n;
}

/**
 * Damage after Weakness and Resistance. Both apply only to the Defending (Active) Pokémon, and only when
 * there's damage to modify.
 */
export function applyTypeMods(
  damage: number,
  attackerTypes: EnergyType[],
  defender: { weaknesses?: TypeMod[]; resistances?: TypeMod[] },
  active: boolean,
): number {
  if (!active || damage <= 0) return Math.max(0, damage);
  let d = damage;
  const weak = defender.weaknesses?.find((w) => attackerTypes.includes(w.type));
  if (weak) d = modify(d, weak.value === '' ? { ...weak, value: '×2' } : weak);
  const resist = defender.resistances?.find((r) => attackerTypes.includes(r.type));
  if (resist) d = modify(d, resist);
  return Math.max(0, d);
}
