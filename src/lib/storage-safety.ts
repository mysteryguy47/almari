/**
 * Whether this browser promised to keep Almari's storage. Without that
 * promise a browser may clear it: Safari after 7 days without a visit (unless
 * Almari is on the Home Screen), Chrome when the device is short of space.
 * Phones running the app keep their storage; this is about the web only.
 */
import { Platform } from 'react-native';
import { create } from 'zustand';

export const useStorageSafety = create<{
  /** undefined until asked (and always on a phone app). */
  persisted?: boolean;
  /** Opened from the Home Screen (an installed web app), not a browser tab. */
  installed: boolean;
  /** An iPhone or iPad, where only Home Screen web apps keep their storage and get reminders. */
  ios: boolean;
}>()(() => ({ installed: false, ios: false }));

/** iPhone, iPod or iPad (which says it is a Mac, but has a touch screen). */
export function isIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || !!window.matchMedia?.('(display-mode: standalone)').matches;
}

/** Asks the browser to keep Almari's storage, and remembers its answer. */
export async function checkStorageSafety(): Promise<void> {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return;
  let persisted = false;
  try {
    persisted = (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false;
  } catch {
    // Private windows can throw: that storage goes away with the window anyway.
  }
  useStorageSafety.setState({ persisted, installed: isInstalled(), ios: isIosBrowser() });
}

/** Phone-only families need a backup file this often while the browser has not promised to keep them. */
export const BACKUP_NUDGE_MS = 14 * 24 * 60 * 60 * 1000;
