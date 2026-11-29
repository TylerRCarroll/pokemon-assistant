import { useEffect } from 'react';
import { create } from 'zustand';
import { loadConfig, RateLimitError, syncNow, type SyncConfig } from '../lib/sync';
import { useBoxStore } from './box';
import { usePlaythroughStore } from './playthrough';
import { useQuizStore } from './quiz';
import { useRulesetStore } from './ruleset';
import { useCollectionStore, useDecksStore } from './tcg';
import { useTeamsStore } from './teams';
import { useTrainerPrefs } from './trainerPrefs';

/** Every persisted store, so synced data can be reloaded into the running app */
const STORES = [useTeamsStore, useBoxStore, useQuizStore, usePlaythroughStore, useTrainerPrefs, useRulesetStore, useDecksStore, useCollectionStore];

/** 'waiting': GitHub asked for a pause; it retries on its own at `retryAt` */
type Status = 'off' | 'idle' | 'syncing' | 'waiting' | 'error';

interface SyncState {
  status: Status;
  config?: SyncConfig;
  error?: string;
  retryAt?: number;
  /** Last pull's changes from other devices, shown briefly */
  lastChanges: string[];
  setConfig: (config?: SyncConfig) => void;
  sync: () => Promise<void>;
}

let applying = false;
/** When the last sync started, so bursts of edits share one sync */
let lastRun = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

export const useSyncStore = create<SyncState>()((set, get) => ({
  status: loadConfig() ? 'idle' : 'off',
  config: loadConfig(),
  lastChanges: [],
  setConfig: (config) => set({ config, status: config ? 'idle' : 'off', error: undefined }),
  async sync() {
    const { config, status, retryAt } = get();
    if (!config || status === 'syncing') return;
    // asking again during GitHub's pause only makes it longer
    if (status === 'waiting' && retryAt && Date.now() < retryAt) return;
    lastRun = Date.now();
    set({ status: 'syncing' });
    try {
      const result = await syncNow(config);
      if (result.changedKeys.length) {
        // reload the stores from storage without their change events triggering another sync
        applying = true;
        await Promise.all(STORES.map((s) => s.persist.rehydrate()));
        applying = false;
      }
      set({ status: 'idle', error: undefined, retryAt: undefined, config: loadConfig(), lastChanges: result.changes });
    } catch (e) {
      applying = false;
      if (e instanceof RateLimitError) {
        set({ status: 'waiting', error: e.message, retryAt: e.retryAt });
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => get().sync(), Math.max(0, e.retryAt - Date.now()) + 1000);
        return;
      }
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  },
}));

const DEBOUNCE_MS = 4000;
/** At most one change-triggered sync this often: GitHub limits how often a gist can be written */
const MIN_GAP_MS = 30_000;

/**
 * Keeps devices in step while sync is on: syncs on start, a few seconds after a change (no more than every
 * 30 seconds while you keep editing, like adding a pack's worth of cards), whenever the app comes back into
 * view, and right away when it's hidden with changes still waiting.
 */
export function useAutoSync() {
  const enabled = useSyncStore((s) => !!s.config);
  useEffect(() => {
    if (!enabled) return;
    const { sync } = useSyncStore.getState();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      timer = undefined;
      sync();
    };
    const later = () => {
      if (applying) return;
      clearTimeout(timer);
      timer = setTimeout(run, Math.max(DEBOUNCE_MS, lastRun + MIN_GAP_MS - Date.now()));
    };
    const unsubscribe = STORES.map((s) => (s as { subscribe: (fn: () => void) => () => void }).subscribe(later));
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
      // leaving the app (or locking the phone) sends what's waiting instead of holding it
      else if (timer) {
        clearTimeout(timer);
        run();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', sync);
    sync();
    return () => {
      clearTimeout(timer);
      unsubscribe.forEach((u) => u());
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', sync);
    };
  }, [enabled]);
}
