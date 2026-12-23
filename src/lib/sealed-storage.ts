/**
 * Small values kept beside the app's own state (see sealed-storage.web.ts for the browser).
 *
 * On Android 'local' is the phone's own encrypted storage. An invite opened before signing in must outlive
 * the trip to the mail app for the code: Android may end Almari meanwhile, and the invite was gone
 * (23 Dec 2026). 'session' lasts as long as a browser's tab does; a phone has none, so nothing is kept.
 */
import { kv } from '@/store/kv';

export type SealedArea = 'session' | 'local';

/** One after the other, or a value just taken away could be written back by the one before. */
let last: Promise<void> = Promise.resolve();

/** Keeps `text` under `name`; undefined removes it. Never throws: at worst it is kept nowhere. */
export function saveSealed(which: SealedArea, name: string, text: string | undefined): Promise<void> {
  if (which === 'session') return Promise.resolve();
  last = last.then(() => (text === undefined ? kv.removeItem(name) : kv.setItem(name, text))).catch(() => undefined);
  return last;
}

export async function loadSealed(which: SealedArea, name: string): Promise<string | undefined> {
  if (which === 'session') return undefined;
  await last;
  return (await kv.getItem(name)) ?? undefined;
}
