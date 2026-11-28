import { z } from 'zod';

/**
 * Backups of everything the app keeps in localStorage (teams, quiz progress, playthrough and trainer
 * settings, chosen ruleset), so it can move between sites (localhost → GitHub Pages) or browsers.
 * Each store is saved by zustand's persist middleware as `{ state, version }` under a `pokeplanner:` key.
 */
export const PREFIX = 'pokeplanner:';

const backupSchema = z.object({
  app: z.literal('pokeplanner'),
  version: z.literal(1),
  exportedAt: z.string(),
  data: z.record(z.string(), z.object({ state: z.record(z.string(), z.unknown()), version: z.number().optional() })),
});
export type Backup = z.infer<typeof backupSchema>;
type Stored = Backup['data'][string];

/** Every pokeplanner store in `storage`, parsed (unparseable entries come back undefined) */
export function readStores(storage: Pick<Storage, 'length' | 'key' | 'getItem'>): Record<string, Stored | undefined> {
  const out: Record<string, Stored | undefined> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      out[key] = JSON.parse(storage.getItem(key)!);
    } catch {
      out[key] = undefined;
    }
  }
  return out;
}

/** Read every pokeplanner store out of `storage` */
export function createBackup(storage: Pick<Storage, 'length' | 'key' | 'getItem'>, now = new Date()): Backup {
  const data: Backup['data'] = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      data[key] = JSON.parse(storage.getItem(key)!);
    } catch {
      // a corrupt entry isn't worth failing the whole backup over
    }
  }
  return { app: 'pokeplanner', version: 1, exportedAt: now.toISOString(), data };
}

export function parseBackup(text: string): { backup?: Backup; error?: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: "That isn't valid JSON. Pick the file this page exported, or paste its full contents." };
  }
  const result = backupSchema.safeParse(json);
  return result.success ? { backup: result.data } : { error: "That JSON isn't a PokéPlanner backup." };
}

interface TeamLike {
  id: string;
  name: string;
  rulesetId: string;
  updatedAt: number;
}

/** Anything kept as a list of records with ids, edit times and deletion tombstones (teams, PC mons) */
interface Dated {
  id: string;
  updatedAt: number;
}

export interface ImportPlan {
  /** New localStorage values to write, keyed by store */
  writes: Record<string, string>;
  summary: string[];
}

export type ImportMode = 'merge' | 'replace';

/**
 * Merge keeps everything already here and adds what's missing: teams are matched by id (the newer edit
 * wins), quiz progress keeps whichever side has answered more, and settings only fill in rulesets that
 * have none. Replace makes this browser match the backup exactly.
 */
export function planImport(current: Record<string, Stored | undefined>, backup: Backup, mode: ImportMode): ImportPlan {
  const writes: Record<string, string> = {};
  const summary: string[] = [];
  const keys = new Set([...Object.keys(backup.data), ...(mode === 'replace' ? Object.keys(current) : [])]);

  for (const key of keys) {
    const incoming = backup.data[key];
    const local = current[key];
    if (mode === 'replace' || !local) {
      if (incoming) writes[key] = JSON.stringify(incoming);
      else writes[key] = ''; // replace: drop stores the backup doesn't have
      continue;
    }
    if (!incoming) continue;
    const merged = mergeStore(key, local, incoming, summary);
    if (merged) writes[key] = JSON.stringify(merged);
  }

  const teams = (backup.data[`${PREFIX}teams`]?.state.teams ?? []) as TeamLike[];
  if (mode === 'replace' || !current[`${PREFIX}teams`]) summary.unshift(`${teams.length} team${teams.length === 1 ? '' : 's'} from the backup`);
  const mons = (backup.data[`${PREFIX}box`]?.state.mons ?? []) as Dated[];
  if (mons.length && (mode === 'replace' || !current[`${PREFIX}box`])) summary.push(`${mons.length} PC mon${mons.length === 1 ? '' : 's'} from the backup`);
  return { writes, summary };
}

function mergeStore(key: string, local: Stored, incoming: Stored, summary: string[]): Stored | undefined {
  const name = key.slice(PREFIX.length);
  if (name === 'teams') {
    const { list, deleted, counts } = mergeDated(local, incoming, 'teams');
    if (counts) summary.push(counts.replace(/^(\d+) new/, (_, n) => `${n} new team${n === '1' ? '' : 's'}`));
    const active = { ...(incoming.state.activeByRuleset as object), ...(local.state.activeByRuleset as object) };
    return { ...local, state: { ...local.state, teams: list, activeByRuleset: active, deleted } };
  }
  if (name === 'box') {
    const { list, deleted, counts } = mergeDated(local, incoming, 'mons');
    if (counts) summary.push(`PC: ${counts}`);
    return { ...local, state: { ...local.state, mons: list, deleted } };
  }
  // the card game: decks like teams, the collection like the PC (an entry at 0 copies stays deleted)
  if (name === 'tcg-decks') {
    const { list, deleted, counts } = mergeDated(local, incoming, 'decks');
    if (counts) summary.push(`TCG decks: ${counts}`);
    return { ...local, state: { ...local.state, decks: list, deleted } };
  }
  if (name === 'tcg-collection') {
    const { list, deleted, counts } = mergeDated(local, incoming, 'cards');
    if (counts) summary.push(`TCG collection: ${counts}`);
    return { ...local, state: { ...local.state, cards: list, deleted } };
  }
  if (name === 'quiz') {
    type Progress = { answered: number };
    const mine = (local.state.byRuleset ?? {}) as Record<string, Progress>;
    const theirs = (incoming.state.byRuleset ?? {}) as Record<string, Progress>;
    const out = { ...mine };
    let taken = 0;
    for (const [rs, p] of Object.entries(theirs)) {
      if (!out[rs] || p.answered > out[rs].answered) {
        out[rs] = p;
        taken++;
      }
    }
    if (taken) summary.push(`quiz progress for ${taken} ruleset${taken === 1 ? '' : 's'}`);
    return { ...local, state: { ...local.state, byRuleset: out } };
  }
  // per-ruleset settings (playthrough, trainer difficulty): fill in what's missing, keep the rest
  for (const field of ['byRuleset', 'difficulty']) {
    if (field in incoming.state) {
      const merged = { ...(incoming.state[field] as object), ...(local.state[field] as object) };
      return { ...local, state: { ...local.state, [field]: merged } };
    }
  }
  // anything else (the chosen ruleset): keep this browser's
  return undefined;
}

/** Merge two lists by id: the newer edit wins, and a deletion wins over any edit made before it, from either side */
function mergeDated(local: Stored, incoming: Stored, field: string): { list: Dated[]; deleted: Record<string, number>; counts?: string } {
  const mine = (local.state[field] ?? []) as Dated[];
  const theirs = (incoming.state[field] ?? []) as Dated[];
  const deleted: Record<string, number> = { ...(incoming.state.deleted as object) };
  for (const [id, at] of Object.entries((local.state.deleted ?? {}) as Record<string, number>)) deleted[id] = Math.max(at, deleted[id] ?? 0);
  const byId = new Map(mine.map((t) => [t.id, t]));
  let added = 0;
  let updated = 0;
  for (const t of theirs) {
    const existing = byId.get(t.id);
    if ((deleted[t.id] ?? -1) >= t.updatedAt) continue;
    if (!existing) added++;
    else if (t.updatedAt > existing.updatedAt) updated++;
    else continue;
    byId.set(t.id, t);
  }
  let removed = 0;
  for (const [id, t] of byId) {
    if ((deleted[id] ?? -1) >= t.updatedAt) {
      byId.delete(id);
      removed++;
    }
  }
  const counts = added || updated || removed ? [`${added} new`, `${updated} updated`, ...(removed ? [`${removed} deleted`] : [])].join(', ') : undefined;
  return { list: [...byId.values()], deleted, counts };
}
