/**
 * Reminders in the browser (report H5), as web push with no content.
 *
 * The browser gives a push address; the server keeps it with the times of this device's
 * next reminders, worked out here from the family's papers and tasks (reminder-plan.ts).
 * The server never learns what a reminder is about. At each time it sends an empty push and
 * the service worker (public/sw.js) shows "Something in Almari needs you"; tapping it opens
 * the Reminders screen, behind the lock as always.
 *
 * Needs an Almari account on this browser (the server must know whose times they are). On an
 * iPhone, Safari allows web push only once Almari is added to the Home Screen.
 */
import { router, type Href } from 'expo-router';

import { reminderPlans } from '@/lib/reminder-plan';
import { useApp } from '@/store/app-store';
import { kv } from '@/store/kv';
import { api, cloudConfigured } from '@/sync/runtime';
import { isIosBrowser } from '@/lib/storage-safety';

/** The public half of Almari's push key. Not a secret: browsers show it to the push service. */
const VAPID_PUBLIC_KEY = process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY || 'BPPddMIS35E-pHgVefp-H2AY6j55d62ZVsKuBJHqNT2h-ohkPX2TWtXDB4AXa3tGrtAAiF-QjW-l5R97Y1JVoVs';

export const NOTIFY_AVAILABLE = true;

/** 'on'; 'off' (the browser can still ask); 'blocked' (only the browser's site settings can turn it on). */
export type NotifyStatus = 'on' | 'off' | 'blocked';

/** Why this browser cannot have reminders yet: add to Home Screen (iPhone), sign in, or not at all. */
export type NotifyBlocker = 'install' | 'account' | 'unsupported';

function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function notifyBlocker(): NotifyBlocker | null {
  if (!pushSupported()) {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone;
    return isIosBrowser() && !standalone ? 'install' : 'unsupported';
  }
  if (!cloudConfigured() || !useApp.getState().cloud) return 'account';
  return null;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  // The worker is registered by boot.js; in the dev server there is none.
  return (await navigator.serviceWorker.getRegistration('/')) ?? null;
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const plain = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(plain + '==='.slice((plain.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** This browser's push address, made if permission is given and there is none yet. */
async function subscription(create: boolean): Promise<PushSubscription | null> {
  const reg = await registration();
  if (!reg) {
    console.warn('Reminders: no service worker in this browser');
    return null;
  }
  const existing = await reg.pushManager.getSubscription();
  if (existing || !create) return existing;
  // The browser asks its push service for an address. Just after the browser starts this can
  // take half a minute (Chrome measured at 28 to 30 s while it connects); give up only after 90.
  // If it answers later, the next visit to Almari hands the address to the server.
  const subscribed = reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
  const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The browser’s push service did not answer')), 90_000));
  return Promise.race([subscribed, late]);
}

let saved: { device: string; endpoint: string } | null = null;

/**
 * Set by Turn off. The browser's permission stays given after that, so without this a reload
 * would quietly make a new address and turn reminders back on.
 */
const OFF_KEY = 'web-push-off';
async function turnedOff(): Promise<boolean> {
  return (await kv.getItem(OFF_KEY)) === '1';
}

/** Gives the server this browser's push address, for this device. */
async function saveAddress(sub: PushSubscription): Promise<void> {
  const device = useApp.getState().device.deviceId;
  if (saved?.device === device && saved.endpoint === sub.endpoint) return;
  const json = sub.toJSON();
  await api().savePushDevice(device, sub.endpoint, json.keys?.p256dh ?? '', json.keys?.auth ?? '');
  saved = { device, endpoint: sub.endpoint };
  lastSignature = '';
}

export async function notifyStatus(): Promise<NotifyStatus> {
  if (notifyBlocker()) return 'off';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted' || (await turnedOff())) return 'off';
  return (await subscription(false)) ? 'on' : 'off';
}

/** Asks the browser (it must follow a tap), then hands the server the address and the times. */
export async function turnOnNotifications(): Promise<NotifyStatus> {
  if (notifyBlocker()) return 'off';
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') {
    console.warn('Reminders: the browser answered', answer);
    return answer === 'denied' ? 'blocked' : 'off';
  }
  await kv.removeItem(OFF_KEY);
  const sub = await subscription(true);
  if (!sub) return 'off';
  await saveAddress(sub);
  await sendTimes(true);
  return 'on';
}

/**
 * Browsers ask only after a tap, so nothing is asked after a save. The Reminders screen and
 * its settings show the way to turn them on.
 */
export async function askOnceForReminders(): Promise<void> {}

let lastSignature = '';

/** Replaces this browser's reminder times on the server; only times, never what they are about. */
async function sendTimes(force = false): Promise<void> {
  if (notifyBlocker() || Notification.permission !== 'granted' || (await turnedOff())) return;
  const sub = await subscription(true);
  if (!sub) return;
  await saveAddress(sub);
  const times = [...new Set(reminderPlans(useApp.getState(), new Date(), 0).map((p) => p.date.toISOString()))];
  const signature = `${useApp.getState().device.deviceId}|${times.join(',')}`;
  if (!force && signature === lastSignature) return;
  try {
    await api().setPushTimes(useApp.getState().device.deviceId, times);
  } catch (e) {
    // The server forgot this address (the push service said it was gone): give it again next time.
    saved = null;
    throw e;
  }
  lastSignature = signature;
}

let running: Promise<void> | null = null;
function sendSoon(force = false) {
  running = (running ?? Promise.resolve()).then(() => sendTimes(force)).catch((e) => console.warn('Could not plan reminders', e));
}

/** Turns reminders off in this browser: the server forgets the address and its times. */
export async function turnOffNotifications(): Promise<void> {
  await kv.setItem(OFF_KEY, '1');
  const sub = await subscription(false);
  await sub?.unsubscribe();
  if (useApp.getState().cloud) await api().forgetPushDevice(useApp.getState().device.deviceId);
  saved = null;
  lastSignature = '';
}

/** Keeps the server's times in step with the families, and when Almari comes back to the front. */
export function startNotifications(): () => void {
  if (!pushSupported()) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = useApp.subscribe((s, prev) => {
    if (s.families === prev.families && s.cloud === prev.cloud && s.session === prev.session) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => sendSoon(), 2000);
  });
  const visible = () => {
    if (document.visibilityState === 'visible') sendSoon(true);
  };
  document.addEventListener('visibilitychange', visible);
  // A tap on a reminder while Almari is open in a tab (public/sw.js).
  const message = (e: MessageEvent) => {
    const data = e.data as { type?: string; path?: string } | null;
    if (data?.type === 'almari-open' && data.path === '/reminders') router.push(data.path as Href);
  };
  navigator.serviceWorker.addEventListener('message', message);
  sendSoon(true);
  return () => {
    unsubscribe();
    document.removeEventListener('visibilitychange', visible);
    navigator.serviceWorker.removeEventListener('message', message);
    if (timer) clearTimeout(timer);
  };
}
