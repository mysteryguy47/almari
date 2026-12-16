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
 * Browsers without Web Locks (very old ones) keep the old way: every tab loads.
 */
import { create } from 'zustand';

import { flushSaves, setWritesAllowed } from '@/store/persist-storage';

export type TabState = 'checking' | 'active' | 'elsewhere';

export const useTab = create<{ state: TabState }>()(() => ({ state: 'checking' }));

const LOCK = 'almari-tab';
const RELEASE_WAIT_MS = 3000;

let loadData: (() => Promise<void>) | null = null;
let leaving = false;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('almari-tab') : null;

function locks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}

async function becomeActive(): Promise<void> {
  setWritesAllowed(true);
  await loadData?.();
  useTab.setState({ state: 'active' });
}

/** Another tab took over: save what is waiting, stop saving, and start again as a waiting tab. */
async function stepBack(): Promise<void> {
  if (leaving) return;
  leaving = true;
  await flushSaves().catch(() => undefined);
  setWritesAllowed(false);
  channel?.postMessage({ type: 'released' });
  location.reload();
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
  if (await hold({ ifAvailable: true })) {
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
