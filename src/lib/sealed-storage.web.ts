/**
 * Small values that must outlive a reload but never sit readable in the browser (re-test N18,
 * N32): sealed with the device key (a non-extractable key in IndexedDB, see device-key.web.ts)
 * and kept in sessionStorage (this tab only, gone when it closes) or localStorage (every tab of
 * Almari, so it survives the sign-up email opening a new one). Anything unreadable or in an older,
 * plain form is removed rather than trusted.
 */
import { openLocal, sealLocal } from '@/store/device-key.web';

export type SealedArea = 'session' | 'local';

function area(which: SealedArea): Storage | undefined {
  try {
    return which === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    return undefined; // storage turned off
  }
}

function toB64(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
}

function fromB64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/** Seals and keeps `text` under `name`; undefined removes it. Never throws: at worst it is kept nowhere. */
export async function saveSealed(which: SealedArea, name: string, text: string | undefined): Promise<void> {
  const store = area(which);
  if (!store) return;
  try {
    if (text === undefined) {
      store.removeItem(name);
      return;
    }
    const sealed = await sealLocal(text, name);
    store.setItem(name, JSON.stringify({ v: 1, iv: toB64(sealed.iv), data: toB64(new Uint8Array(sealed.data)) }));
  } catch {
    // Private mode, a full disk, or no device key: kept in memory only.
  }
}

/** The text kept under `name`, if it is there and opens with this browser's device key. */
export async function loadSealed(which: SealedArea, name: string): Promise<string | undefined> {
  const store = area(which);
  if (!store) return undefined;
  try {
    const raw = store.getItem(name);
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as { v?: unknown; iv?: unknown; data?: unknown };
    if (saved?.v === 1 && typeof saved.iv === 'string' && typeof saved.data === 'string') {
      const text = await openLocal({ v: 1, iv: fromB64(saved.iv), data: fromB64(saved.data).buffer }, name);
      if (text !== null) return text;
    }
  } catch {
    // Damaged: removed below.
  }
  try {
    store.removeItem(name);
  } catch {
    // nothing more to do
  }
  return undefined;
}
