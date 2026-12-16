/**
 * Saving the app state without slowing it down: the newest state is written
 * shortly after changes settle (a sync can make hundreds of changes in a
 * second), and at once when the app goes to the background or the page is
 * closed.
 *
 * Two rules keep saved data from being overwritten by mistake:
 * - Nothing is written until the saved data has been read. A state made before
 *   that (or after a failed read) is the empty starting state, and writing it
 *   would replace everything saved.
 * - Writing can be switched off (on the web, while another tab has Almari open:
 *   that tab is the one that saves).
 *
 * A failed write is kept and tried again, and the app is told so it can say so.
 */
import type { PersistStorage, StorageValue } from 'zustand/middleware';
import { create } from 'zustand';

interface Kv {
  getItem(name: string): Promise<string | null>;
  setItem(name: string, value: string): Promise<void>;
  removeItem(name: string): Promise<void>;
}

/** What the screens need to know about saving on this device. */
export const useSaveHealth = create<{
  /** The saved data could not be read. Nothing is written until it can be. */
  loadFailed: boolean;
  /** The last write failed; it is being tried again. */
  writeFailing: boolean;
}>()(() => ({ loadFailed: false, writeFailing: false }));

const RETRY_MS = 5000;
const flushers = new Set<() => Promise<void>>();
const writeSwitches = new Set<(on: boolean) => void>();

/** Writes anything waiting, now. */
export async function flushSaves(): Promise<void> {
  await Promise.all([...flushers].map((f) => f()));
}

/** Switches writing on or off (off drops anything waiting: it belongs to the tab that stops saving). */
export function setWritesAllowed(on: boolean): void {
  writeSwitches.forEach((f) => f(on));
}

export function batchedStorage<S>(kv: Kv, delayMs = 100): PersistStorage<S> {
  let pending: { name: string; value: StorageValue<S> } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();
  let loaded = false;
  let allowed = true;

  const schedule = (ms: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), ms);
  };

  const flush = async () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const job = pending;
    pending = null;
    if (!job || !loaded || !allowed) return writing;
    writing = writing.then(async () => {
      try {
        await kv.setItem(job.name, JSON.stringify(job.value));
        if (useSaveHealth.getState().writeFailing) useSaveHealth.setState({ writeFailing: false });
      } catch (e) {
        console.warn('Could not save on this device', e);
        // Keep it, unless something newer is already waiting, and try again.
        if (!pending) pending = job;
        useSaveHealth.setState({ writeFailing: true });
        schedule(RETRY_MS);
      }
    });
    return writing;
  };
  flushers.add(flush);
  writeSwitches.add((on) => {
    allowed = on;
    if (!on) {
      pending = null;
      if (timer) clearTimeout(timer);
      timer = null;
    }
  });

  return {
    async getItem(name) {
      // A new read: whatever was waiting was made from the state before it.
      pending = null;
      loaded = false;
      let raw: string | null;
      try {
        raw = await kv.getItem(name);
      } catch (e) {
        useSaveHealth.setState({ loadFailed: true });
        throw e;
      }
      let value: StorageValue<S> | null = null;
      if (raw) {
        try {
          value = JSON.parse(raw) as StorageValue<S>;
        } catch (e) {
          useSaveHealth.setState({ loadFailed: true });
          throw e;
        }
      }
      loaded = true;
      if (useSaveHealth.getState().loadFailed) useSaveHealth.setState({ loadFailed: false });
      return value;
    },
    setItem(name, value) {
      if (!loaded || !allowed) return;
      pending = { name, value };
      schedule(delayMs);
    },
    async removeItem(name) {
      pending = null;
      await kv.removeItem(name);
    },
  };
}
