/**
 * One Almari at a time in this browser. Each tab keeps a whole copy of the
 * family in memory and saves all of it, so two open tabs would overwrite each
 * other's saves. The tab holding the "almari" lock is the only one that loads,
 * syncs and saves; any other tab shows "Almari is open in another tab".
 *
 * "Use it here" asks the other tab to save and step back, takes the lock, and
 * only then reads the saved data, so nothing either tab saved is lost. The tab
 * that stepped back reloads, which stops its syncing, and shows the same
 * "Use it here". A waiting tab never takes over by itself: reloading the
 * active tab lets go of the lock for a moment, and Almari must not jump to a
 * tab in the background then. (When the active tab is closed, "Use it here"
 * simply opens.)
 *
 * The reloaded tab itself can find the lock still held: the page it replaces
 * lets go a moment after the new one starts (seen once in about a hundred
 * reloads). So a tab that had Almari open, marked in its sessionStorage
 * (which a reload keeps and other tabs cannot see), asks again for a short
 * while before saying "open in another tab". A new tab asks once.
 *
 * Browsers without Web Locks (very old ones) keep the old way: every tab loads.
 */
import { create } from 'zustand';

import { flushSaves, setWritesAllowed } from '@/store/persist-storage';

import { reloadNow } from './reload.web';

export type TabState = 'checking' | 'active' | 'elsewhere';

export const useTab = create<{ state: TabState }>()(() => ({ state: 'checking' }));

const LOCK = 'almari-tab';
const RELEASE_WAIT_MS = 3000;
/** How long a reloaded tab waits for the page it replaces to let go of the lock. */
export const RELOAD_WAIT_MS = 2000;
const RELOAD_RETRY_MS = 100;
/** In this tab's sessionStorage while it is the tab with Almari open. */
const ACTIVE_HERE = 'almari-tab-active';

let loadData: (() => Promise<void>) | null = null;
let leaving = false;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('almari-tab') : null;

function locks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}

function markActiveHere(active: boolean): void {
  try {
    if (active) sessionStorage.setItem(ACTIVE_HERE, '1');
    else sessionStorage.removeItem(ACTIVE_HERE);
  } catch {
    // Storage switched off: a reload then asks once, as a new tab does.
  }
}

function wasActiveHere(): boolean {
  try {
    return sessionStorage.getItem(ACTIVE_HERE) === '1';
  } catch {
    return false;
  }
}

async function becomeActive(): Promise<void> {
  markActiveHere(true);
  setWritesAllowed(true);
  await loadData?.();
  useTab.setState({ state: 'active' });
}

/** Another tab took over: save what is waiting, stop saving, and start again as a waiting tab. */
async function stepBack(): Promise<void> {
  if (leaving) return;
  leaving = true;
  markActiveHere(false);
  await flushSaves().catch(() => undefined);
  setWritesAllowed(false);
  channel?.postMessage({ type: 'released' });
  reloadNow();
}

/**
 * Holds the lock for as long as this page is open. Resolves true once held, or
 * false when `ifAvailable` and another tab has it. Losing it to a steal starts
 * `stepBack`.
 */
function hold(options: { ifAvailable?: boolean; steal?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    locks()!
      .request(LOCK, options, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise<void>(() => undefined); // held until the page closes (or it is stolen)
      })
      .catch((e: unknown) => {
        // AbortError: the lock was taken from us by a tab that the person chose to use.
        if (useTab.getState().state === 'active') void stepBack();
        resolve(false);
        void e;
      });
  });
}

/**
 * This tab had Almari open and was reloaded: the page it replaces may still hold
 * the lock for a moment, so it is asked for again until RELOAD_WAIT_MS has passed.
 */
async function holdAfterReload(): Promise<boolean> {
  const until = Date.now() + RELOAD_WAIT_MS;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, RELOAD_RETRY_MS));
    if (await hold({ ifAvailable: true })) return true;
  }
  return false;
}

export async function startTab(load: () => Promise<void>): Promise<void> {
  loadData = load;
  if (!locks()) {
    await becomeActive();
    return;
  }
  channel?.addEventListener('message', (event: MessageEvent<{ type?: string }>) => {
    if (event.data?.type === 'take' && useTab.getState().state === 'active') void stepBack();
  });
  // Nothing is saved until this tab is the one that saves.
  setWritesAllowed(false);
  if ((await hold({ ifAvailable: true })) || (wasActiveHere() && (await holdAfterReload()))) {
    await becomeActive();
    return;
  }
  useTab.setState({ state: 'elsewhere' });
}

/** "Use it here": the other tab saves and steps back, then this one loads. */
export async function openAlmariHere(): Promise<void> {
  if (useTab.getState().state !== 'elsewhere' || !locks()) return;
  useTab.setState({ state: 'checking' });
  if (channel) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, RELEASE_WAIT_MS);
      function done() {
        clearTimeout(timer);
        channel!.removeEventListener('message', onMessage);
        resolve();
      }
      function onMessage(event: MessageEvent<{ type?: string }>) {
        if (event.data?.type === 'released') done();
      }
      channel!.addEventListener('message', onMessage);
      channel!.postMessage({ type: 'take' });
    });
  }
  await hold({ steal: true });
  await becomeActive();
}
