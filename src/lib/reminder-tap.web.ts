/**
 * A reminder tapped while Almari is open in a tab: the worker (public/sw.js) tells the page, and the page
 * goes to the Reminders screen itself, so nothing typed is lost.
 *
 * Mostly Almari has been away for a while by then and waits for its PIN. There are no screens yet, and it
 * locks by loading its page anew, often in that very moment: nobody heard the tap, and Almari opened where
 * it had been left (23 December 2026). So this tab keeps the tap until the Reminders screen has come.
 */
import { router } from 'expo-router';

const SCREEN = '/reminders';
const TAPPED = 'almari.reminder-tapped';
/** By then the screen has come. If the page was loaded anew instead, it finds the tap still kept. */
const COME_BY_MS = 3000;

let screens = false;

function keep(tapped: boolean): void {
  try {
    if (tapped) sessionStorage.setItem(TAPPED, '1');
    else sessionStorage.removeItem(TAPPED);
  } catch {
    // This browser keeps nothing for a tab: a tap is followed only while Almari is unlocked.
  }
}

function kept(): boolean {
  try {
    return sessionStorage.getItem(TAPPED) === '1';
  } catch {
    return false;
  }
}

function follow(): void {
  if (location.pathname !== SCREEN) router.push(SCREEN);
  setTimeout(() => keep(false), COME_BY_MS);
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const data = e.data as { type?: string; path?: string } | null;
    if (data?.type !== 'almari-open' || data.path !== SCREEN) return;
    keep(true);
    if (screens) follow();
  });
}

/** Call when the screens are there, after the PIN: a tap kept until now is followed. Returns what to call when they go. */
export function followReminderTaps(): () => void {
  screens = true;
  if (kept()) follow();
  return () => {
    screens = false;
  };
}
