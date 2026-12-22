/**
 * The cloud, running inside the app: the Supabase client, the store as a sync
 * replica, the watcher that queues every local edit, and the scheduler that
 * syncs on start, on every change, when realtime says the family changed,
 * when the app comes back to the foreground or online, and every minute.
 */
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { AppState as RNAppState, Platform } from 'react-native';
import { create } from 'zustand';

import { displayName } from '@/domain/access';
import { fromB64, initCrypto, keyPairFromMaster, openSealed, randomKey, seal, toB64, type KeyPair } from '@/lib/crypto';
import { useApp, viewerIdIn } from '@/store/app-store';
import { newId } from '@/store/secrets';
import { cipherStore, setFileKeepPolicy, setFileRemote } from '@/store/files';
import { kv } from '@/store/kv';
import * as vault from '@/store/vault';
import { flushSaves, useSaveHealth } from '@/store/persist-storage';
import { toast } from '@/store/ui-store';

import { CloudApi, CloudError, type DeviceRequest } from './api';
import { nextRetryAt, queueChanges, readyToSend, resealAll, retryWaitMs, syncFamily, type Replica, type SyncNotices } from './engine';
import { tellServer } from './erase';
import { diffFamily, emptyFamily } from './model';
import { emptySync } from './types';
import { currentEntry } from './vault';

// ---------------------------------------------------------------- the client

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;

export function cloudConfigured(): boolean {
  return !!SUPABASE_URL && !!SUPABASE_KEY;
}

let client: SupabaseClient | null = null;
let cloudApi: CloudApi | null = null;

/**
 * Re-test N16: while a link from Google or an email is being finished, the app's client can hold
 * a sign-in that is not yet known to be this device's own account. Meanwhile nothing reads or
 * writes family data (those requests fail as if offline and go again afterwards); only the
 * sign-in's own requests go through.
 */
let checkingSignIn = 0;

function guardedFetch(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  if (checkingSignIn > 0) {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('/auth/v1/')) return Promise.reject(new TypeError('Network request failed: a sign-in is being checked'));
  }
  return fetch(input, init);
}

/** Runs work that may give the app's client another account's sign-in for a moment (see above). */
export async function whileCheckingSignIn<T>(work: () => Promise<T>): Promise<T> {
  checkingSignIn++;
  try {
    return await work();
  } finally {
    checkingSignIn--;
    if (checkingSignIn === 0) requestSync(0);
  }
}

let separateClients = 0;

/**
 * A client of its own that keeps nothing and never touches the app's sign-in: for checking whose
 * account a sign-in is before this device takes it (re-test N16).
 */
export function separateClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new CloudError('Almari is not connected to its server.');
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `almari-check-${++separateClients}` },
  });
}

export function supabase(): SupabaseClient {
  if (!client) {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      throw new CloudError('Almari is not connected to its server. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_KEY.');
    }
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        flowType: 'pkce',
        detectSessionInUrl: false,
        persistSession: true,
        autoRefreshToken: true,
        // The session is kept with the rest of Almari's data, encrypted with the device key on the web.
        storage: { getItem: (k) => kv.getItem(`auth:${k}`), setItem: (k, v) => kv.setItem(`auth:${k}`, v), removeItem: (k) => kv.removeItem(`auth:${k}`) },
      },
      global: { fetch: guardedFetch },
    });
  }
  return client;
}

export function api(): CloudApi {
  if (!cloudApi) cloudApi = new CloudApi(supabase());
  return cloudApi;
}

// ---------------------------------------------------------------- status for the screens

/** signed-out: this device's sign-in ended on the server (a password change elsewhere, or it expired). The data stays. */
export type SyncState = 'idle' | 'syncing' | 'offline' | 'error' | 'signed-out';

class SessionGone extends Error {}
/** The sign-in on this device is another account's (re-test N16): nothing is synced with it. */
class OtherAccountSignedIn extends Error {}

export const useSyncStatus = create<{ state: SyncState; lastSyncedAt?: number; message?: string }>(() => ({ state: 'idle' }));

// ---------------------------------------------------------------- the store as a replica

let applying = 0;
const pairs = new Map<string, KeyPair>();

export const appReplica: Replica = {
  get userId() {
    return useApp.getState().cloud?.userId ?? '';
  },
  family: (familyId) => useApp.getState().families[familyId],
  applyRemote(familyId, fn) {
    applying++;
    try {
      useApp.setState((s) => {
        const family = s.families[familyId];
        if (family) fn(family);
      });
    } finally {
      applying--;
    }
  },
  sync: (familyId) => useApp.getState().cloud?.sync[familyId],
  updateSync(familyId, fn) {
    useApp.setState((s) => {
      const sync = s.cloud?.sync[familyId];
      if (sync) fn(sync);
    });
  },
  keyPair(version) {
    const cloud = useApp.getState().cloud;
    const entry = cloud && currentEntry(cloud.keyring, version);
    if (!entry) return undefined;
    const cacheKey = `${cloud.userId}:${version}:${entry.amk.slice(0, 8)}`;
    let pair = pairs.get(cacheKey);
    if (!pair) {
      pair = keyPairFromMaster(fromB64(entry.amk));
      pairs.set(cacheKey, pair);
    }
    return pair;
  },
  familyKey(familyId, keyVersion) {
    const b64 = useApp.getState().cloud?.familyKeys[familyId]?.[String(keyVersion)];
    return b64 ? fromB64(b64) : undefined;
  },
  currentFamilyKey(familyId) {
    const keys = useApp.getState().cloud?.familyKeys[familyId];
    if (!keys) return undefined;
    const version = Math.max(...Object.keys(keys).map(Number));
    return Number.isFinite(version) ? { version, key: fromB64(keys[String(version)]) } : undefined;
  },
};

/** The device holds the account's current key: it can sync. */
/**
 * Web only (report H1): lets this account, signed in again, open this browser's saved data
 * after a forgotten PIN. Done once per account and device, while the vault is open.
 */
async function saveUnlockSecret(): Promise<void> {
  const s = useApp.getState();
  if (!vault.VAULT_LOCK || !vault.isOpen() || !s.cloud) return;
  const { userId, email } = s.cloud;
  const deviceId = s.device.deviceId;
  if (vault.accountKeyFor(userId, deviceId, email)) return;
  await vault.setAccountKey({ userId, email, deviceId }, (secret) => api().setDeviceUnlock(deviceId, secret));
}

export function deviceReady(): boolean {
  const cloud = useApp.getState().cloud;
  return !!cloud && cloud.currentVersion > 0 && !!currentEntry(cloud.keyring, cloud.currentVersion);
}

// ---------------------------------------------------------------- one sync round

const notices: SyncNotices = {
  merged(_familyId, _kind, title, restored) {
    toast(
      restored
        ? `“${title}” was deleted on one phone and changed on another, so it was kept.`
        : `Two people changed “${title}” at the same time. Both changes are kept; the earlier one is in its history.`,
      { tone: 'info' },
    );
  },
};

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/**
 * Re-test N45: after a sync that failed (not for being offline), the next one waits 2 s, then 4,
 * 8… up to 5 minutes, however often something asks for one; Try again (syncNow) goes at once.
 * Items the server answered oddly wait on their own (engine), and a sync is booked for when
 * the first may go again.
 */
let failedRounds = 0;
let holdUntil = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function bookRetry(at: number | undefined) {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (at === undefined) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    requestSync(0);
  }, Math.max(0, at - Date.now()) + 50);
}
let onRevoked: (() => void) | null = null;

/** What to do when this device was removed from the account (set by the account module). */
let onKeyChanged: ((familyId: string) => Promise<void>) | null = null;

/** Told after this device changed a family's key: open invites were cancelled and need new links. */
export function setKeyChangedHandler(fn: (familyId: string) => Promise<void>) {
  onKeyChanged = fn;
}

export function setRevokedHandler(fn: () => void) {
  onRevoked = fn;
}

export function deviceName(): string {
  if (Platform.OS === 'android') {
    // "Samsung SM-S918B" or "Google Pixel 8": enough to tell two phones apart in the device list.
    const { Brand, Model } = Platform.constants as { Brand?: string; Model?: string };
    const brand = Brand ? Brand[0].toUpperCase() + Brand.slice(1) : '';
    const name = [brand, Model].filter(Boolean).join(' ').trim();
    return name ? `${name} (Android)` : 'Android phone';
  }
  if (Platform.OS !== 'web') return 'Phone';
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'computer';
  return `${browser} on ${os}`;
}

/**
 * The families this person is out of on this device, told to the server. The device goes first and the
 * server second, so a dropped connection leaves nobody half way, and an answer that never comes takes
 * nothing away: a family moved to this phone only used to be lost with it, here and there (22 Dec 2026).
 */
async function finishLeaving(userId: string, listed: string[]): Promise<void> {
  const leaving = useApp.getState().cloud?.leaving ?? [];
  if (!leaving.length) return;
  // What this device keeps is saved before the server's copy goes.
  await flushSaves();
  if (useSaveHealth.getState().writeFailing) return;
  const told = await tellServer(api(), userId, leaving, listed);
  useApp.setState((s) => {
    if (s.cloud?.leaving) s.cloud.leaving = s.cloud.leaving.filter((id) => !told.includes(id));
  });
}

/** Families and family keys from the server: new ones arrive, ones this account left or was removed from go. */
export async function syncMemberships(): Promise<void> {
  const cloud = useApp.getState().cloud;
  if (!cloud) return;
  const listed = await api().myFamilies(cloud.userId);
  await finishLeaving(cloud.userId, listed.map((f) => f.family_id));
  // Not the ones this person is out of here, told or not yet: they must not come back.
  const server = listed.filter((f) => !cloud.leaving?.includes(f.family_id));
  const keys = await api().myFamilyKeys(cloud.userId);
  const opened: Record<string, Record<string, string>> = {};
  for (const k of keys) {
    const pair = appReplica.keyPair(k.user_key_version);
    if (!pair) continue;
    try {
      (opened[k.family_id] ??= {})[String(k.key_version)] = toB64(openSealed(k.box, pair));
    } catch {
      // sealed for a key this device does not have
    }
  }
  const serverIds = new Set(server.map((f) => f.family_id));
  const now = useApp.getState();
  // A family moved to this phone only meanwhile is not the server's to take away: this is its one copy (22 Dec 2026).
  const gone = Object.keys(now.cloud?.memberships ?? {}).filter((id) => cloud.memberships[id] && !serverIds.has(id) && now.families[id]?.storage !== 'local');
  for (const id of gone) {
    const name = useApp.getState().families[id]?.name;
    useApp.getState().forgetFamily(id);
    if (name) toast(`You are no longer in ${name}. Its papers have left this device.`, { tone: 'info' });
  }
  useApp.setState((s) => {
    if (!s.cloud) return;
    for (const f of server) {
      // Left, or moved to this phone only, while the server was answering.
      if (s.cloud.leaving?.includes(f.family_id) || s.families[f.family_id]?.storage === 'local') continue;
      // Left and joined again: a new member card, so the old copy and place in the sync are stale.
      // Bring the family down again from the start (re-test N36).
      const before = s.cloud.memberships[f.family_id]?.memberId;
      if (before && before !== f.member_id) {
        s.cloud.sync[f.family_id] = emptySync();
        s.families[f.family_id] = emptyFamily(f.family_id, s.families[f.family_id]?.name);
      }
      s.cloud.memberships[f.family_id] = { memberId: f.member_id };
      s.cloud.sync[f.family_id] ??= emptySync();
      const known = s.cloud.familyKeys[f.family_id] ?? {};
      const arrived = Object.keys(opened[f.family_id] ?? {}).some((v) => !known[v]);
      const sync = s.cloud.sync[f.family_id];
      if (arrived && Object.keys(known).length && Object.keys(sync.locked).length) {
        // A key this device did not have: records it could not open before are fetched again.
        sync.cursor = 0;
        sync.locked = {};
      }
      if (opened[f.family_id]) s.cloud.familyKeys[f.family_id] = { ...s.cloud.familyKeys[f.family_id], ...opened[f.family_id] };
      if (!s.families[f.family_id]) s.families[f.family_id] = emptyFamily(f.family_id);
    }
    if (!s.session.familyId || !s.families[s.session.familyId]) {
      const first = familyToOpen(server, s.cloud.familyKeys);
      if (first) s.session = { familyId: first };
    }
    s.cloud.membershipsAt = Date.now();
  });
}

/**
 * The family to open when none is open yet: one this device has the key for comes first. After a
 * family member lets you in, a family only you were in has no key here, and opening it first left
 * the person on "Opening…" (18 Dec 2026).
 */
export function familyToOpen(server: { family_id: string }[], familyKeys: Record<string, Record<string, string>>): string | undefined {
  return (server.find((f) => Object.keys(familyKeys[f.family_id] ?? {}).length > 0) ?? server[0])?.family_id;
}

/** The same moment, however the server or the device wrote it ("+00:00" or "Z"). */
export function sameMoment(a: string | undefined, b: string | undefined): boolean {
  return a === b || (!!a && !!b && new Date(a).getTime() === new Date(b).getTime());
}

const KIT_CHECK_MS = 5 * 60_000;
let kitCheckedAt = 0;

/**
 * The Recovery Kit belongs to the account, so it can be made on another device (or there, made
 * again). Each device asks now and then, so none of them offers to make a kit the account already
 * has: making it would cancel the printed page (18 Dec 2026).
 */
export async function refreshKitDate(now = Date.now()): Promise<void> {
  const cloud = useApp.getState().cloud;
  if (!cloud || now - kitCheckedAt < KIT_CHECK_MS) return;
  const vault = await api().vault(cloud.userId);
  kitCheckedAt = now;
  const made = vault?.kit_created_at ?? undefined;
  if (sameMoment(made, cloud.kitCreatedAt)) return;
  useApp.setState((d) => {
    if (d.cloud && d.cloud.userId === cloud.userId) d.cloud.kitCreatedAt = made;
  });
}

/** Tests: the next refreshKitDate() asks the server again. */
export function forgetKitCheck() {
  kitCheckedAt = 0;
}

/**
 * Report L14: someone left or was removed, so the family is due a new key. The first remaining
 * device to see it makes one, seals it to every account key that opened the old one, and seals the
 * family's records again with it. Another device getting there first is fine: its key arrives next sync.
 */
export async function changeKeysIfDue(): Promise<void> {
  const cloud = useApp.getState().cloud;
  if (!cloud) return;
  // Only a device that has pulled the family: it seals the family's records again, so it must have them.
  const ids = Object.keys(cloud.memberships).filter((id) => appReplica.currentFamilyKey(id) && (cloud.sync[id]?.cursor ?? 0) > 0);
  const status = await api().familyKeyStatus(ids);
  for (const f of status) {
    const mine = appReplica.currentFamilyKey(f.id);
    // Not due, or this device has not got the newest key yet (the next sync brings it).
    if (!f.key_rotation_due || !mine || mine.version !== f.key_version) continue;
    try {
      const targets = await api().rotationTargets(f.id);
      if (targets.length === 0) continue;
      const key = randomKey();
      const boxes = targets.map((t) => ({ user_id: t.user_id, user_key_version: t.user_key_version, box: seal(key, fromB64(t.public_key)) }));
      const version = await api().rotateFamilyKey(f.id, f.key_version, boxes);
      useApp.setState((s) => {
        if (s.cloud) s.cloud.familyKeys[f.id] = { ...s.cloud.familyKeys[f.id], [String(version)]: toB64(key) };
      });
      resealAll(appReplica, f.id);
      await onKeyChanged?.(f.id).catch((e) => console.warn('Could not renew the invites', e));
    } catch (e) {
      // Another device changed it first (409, PT409), or the network: the next sync looks again.
      if (!(e instanceof CloudError && e.code === 'PT409')) console.warn('Could not change the family key yet', e);
    }
  }
}

/** After a family's first pull: this account's own member card says it has joined. */
function claimMyMember(familyId: string) {
  const s = useApp.getState();
  const memberId = s.cloud?.memberships[familyId]?.memberId;
  const family = s.families[familyId];
  const me = family?.members.find((m) => m.id === memberId);
  if (!s.cloud || !me || (me.status === 'active' && me.accountId === s.cloud.userId)) return;
  useApp.setState((d) => {
    const m = d.families[familyId]?.members.find((x) => x.id === memberId);
    if (!m || !d.cloud) return;
    m.status = 'active';
    m.kind = 'account';
    m.accountId = d.cloud.userId;
    m.email = d.cloud.email;
    m.inviteLink = undefined;
    d.families[familyId].activity.unshift({ id: newId(), at: Date.now(), by: m.id, kind: 'member', text: 'joined the family', byName: displayName(m) });
  });
}

async function round(): Promise<void> {
  const s0 = useApp.getState();
  if (!s0.cloud || !deviceReady()) return;
  // Without a live sign-in every call is refused; say so instead of showing the server's words.
  const { data: auth, error: authError } = await supabase().auth.getSession();
  if (!auth.session) {
    if (authError && /fetch|network/i.test(authError.message)) throw new CloudError('No internet', undefined, true);
    throw new SessionGone();
  }
  // This device's papers and keys belong to its own account: never sync them with another's sign-in.
  if (auth.session.user.id !== s0.cloud.userId) throw new OtherAccountSignedIn();
  await initCrypto();
  const touch = await api().touchDevice(s0.device.deviceId, deviceName());
  if (touch.revoked) {
    onRevoked?.();
    return;
  }
  await saveUnlockSecret().catch((e) => console.warn('Could not save the way back in for a forgotten PIN', e));
  await syncMemberships();
  await refreshKitDate().catch((e) => console.warn('Could not check the Recovery Kit', e));
  await changeKeysIfDue().catch((e) => console.warn('Could not check the family keys', e));
  const cloud = useApp.getState().cloud;
  if (!cloud) return;
  for (const familyId of Object.keys(cloud.memberships)) {
    if (!appReplica.currentFamilyKey(familyId)) {
      console.warn(`Sync: no key on this device yet for family ${familyId}; it waits`);
      continue;
    }
    const cloudOnly = !!useApp.getState().device.cloudOnly?.[familyId];
    await syncFamily(api(), appReplica, familyId, { files: cipherStore, notices, prefetch: !cloudOnly });
    claimMyMember(familyId);
    if (cloudOnly) await sweepLocalCopies(familyId);
  }
  // A claim queues one more change: send it now.
  for (const familyId of Object.keys(useApp.getState().cloud?.memberships ?? {})) {
    if (readyToSend(appReplica, familyId) > 0 && appReplica.currentFamilyKey(familyId)) {
      await syncFamily(api(), appReplica, familyId, { files: cipherStore, notices });
    }
  }
  await flushSaves();
  watchRealtime();
}

/** A "cloud only" family: once uploaded, file copies leave this device. */
export async function sweepLocalCopies(familyId: string): Promise<void> {
  const s = useApp.getState();
  const pending = new Set(s.cloud?.sync[familyId]?.pendingUploads ?? []);
  for (const doc of s.families[familyId]?.documents ?? []) {
    for (const f of doc.files) if (f.key && !pending.has(f.id)) await cipherStore.forget(f.id).catch(() => undefined);
  }
}

/**
 * Why a family this account belongs to has not opened on this device (re-test N36), or null when
 * nothing is wrong yet. Shown on the "Opening…" screen, and logged.
 */
export type ArrivalProblem = 'no-key' | 'no-card' | 'locked' | null;

export function arrivalProblem(familyId: string): ArrivalProblem {
  const s = useApp.getState();
  const sync = s.cloud?.sync[familyId];
  if (!appReplica.currentFamilyKey(familyId)) return 'no-key';
  if (sync && Object.keys(sync.locked).length) return 'locked';
  const family = s.families[familyId];
  if (family && family.members.length && !viewerIdIn(s, family)) return 'no-card';
  return null;
}

/**
 * Re-test N36: brings a family down again from the very start, keys first. Changes waiting to go
 * stay and are sent afterwards.
 */
export async function resyncFamily(familyId: string): Promise<void> {
  useApp.setState((s) => {
    const sync = s.cloud?.sync[familyId];
    if (!sync) return;
    sync.cursor = 0;
    sync.base = {};
    sync.locked = {};
  });
  await syncNow();
}

/** Runs a sync now (or right after the one in progress). Resolves when it is done. */
export function syncNow(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (running) {
    again = true;
    return running;
  }
  const wasSignedIn = useSyncStatus.getState().state !== 'signed-out';
  useSyncStatus.setState({ state: 'syncing' });
  running = (async () => {
    try {
      do {
        again = false;
        await round();
      } while (again);
      failedRounds = 0;
      holdUntil = 0;
      bookRetry(nextRetryAt());
      useSyncStatus.setState({ state: 'idle', lastSyncedAt: Date.now(), message: undefined });
    } catch (e) {
      if (e instanceof SessionGone) {
        if (useSyncStatus.getState().state !== 'signed-out' && wasSignedIn) {
          toast('Signed out on this device, perhaps after a password change. Sign in again to keep syncing; nothing here is lost.', { tone: 'warn' });
        }
        useSyncStatus.setState({ state: 'signed-out', message: undefined });
        return;
      }
      if (e instanceof OtherAccountSignedIn) {
        console.warn('Sync: the sign-in on this device is for another account; nothing was synced');
        useSyncStatus.setState({ state: 'signed-out', message: undefined });
        return;
      }
      const offline = e instanceof CloudError && e.offline;
      useSyncStatus.setState({ state: offline ? 'offline' : 'error', message: (e as Error).message });
      if (!offline) {
        failedRounds++;
        holdUntil = Date.now() + retryWaitMs(failedRounds);
        bookRetry(holdUntil);
        console.warn(`Sync failed; trying again in ${Math.round((holdUntil - Date.now()) / 1000)} s`, e);
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Asks for a sync soon, gathering quick edits into one. */
export function requestSync(delayMs = 700): void {
  if (!cloudConfigured() || !deviceReady()) return;
  if (timer) clearTimeout(timer);
  // After a failed sync, asking again (a change from the family, the app coming back) waits too.
  timer = setTimeout(() => void syncNow(), Math.max(delayMs, holdUntil - Date.now()));
}

// ---------------------------------------------------------------- realtime: the family changed

let channels: { key: string; channel: RealtimeChannel }[] = [];
let realtimeKey = '';

function watchRealtime() {
  const cloud = useApp.getState().cloud;
  const families = Object.keys(cloud?.memberships ?? {}).sort();
  const key = `${cloud?.userId}:${families.join(',')}`;
  if (!cloud || key === realtimeKey) return;
  stopRealtime();
  realtimeKey = key;
  const sb = supabase();
  for (const familyId of families) {
    const channel = sb
      .channel(`family:${familyId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `family_id=eq.${familyId}` }, () => requestSync(400))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'family_members', filter: `family_id=eq.${familyId}` }, () => requestSync(400))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'invites', filter: `family_id=eq.${familyId}` }, () => requestSync(400))
      .subscribe();
    channels.push({ key: familyId, channel });
  }
  const personal = sb
    .channel(`account:${cloud.userId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'device_requests' }, () => useDeviceRequests.getState().refresh())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'family_members', filter: `user_id=eq.${cloud.userId}` }, () => requestSync(400))
    .subscribe();
  channels.push({ key: 'account', channel: personal });
}

export function stopRealtime() {
  for (const { channel } of channels) void supabase().removeChannel(channel);
  channels = [];
  realtimeKey = '';
}

// ---------------------------------------------------------------- requests to let a device in (shown to approvers)

export const useDeviceRequests = create<{
  requests: DeviceRequest[];
  /** Requests whose sheet was closed. They stay on Home until approved or declined (re-test N41). */
  closed: string[];
  refresh(): Promise<void>;
  close(id: string): void;
  review(id: string): void;
}>((set) => ({
  requests: [],
  closed: [],
  close: (id) => set((s) => ({ closed: s.closed.includes(id) ? s.closed : [...s.closed, id] })),
  review: (id) => set((s) => ({ closed: s.closed.filter((c) => c !== id) })),
  async refresh() {
    const s = useApp.getState();
    if (!s.cloud || !deviceReady()) return set({ requests: [] });
    try {
      const all = await api().openDeviceRequests();
      // Not this device's own request.
      set({ requests: all.filter((r) => r.device_id !== s.device.deviceId) });
    } catch {
      // try again at the next sync
    }
  },
}));

// ---------------------------------------------------------------- start-up

let started = false;

/** Called once the store has loaded. Watches edits and keeps the device in sync. */
export function startCloud(): void {
  if (started || !cloudConfigured()) return;
  started = true;
  setFileRemote((familyId, fileId) => api().downloadFile(familyId, fileId));
  setFileKeepPolicy((familyId) => !useApp.getState().device.cloudOnly?.[familyId]);

  // Every local edit of a synced family is queued for the server.
  useApp.subscribe((state, prev) => {
    if (applying > 0 || !state.cloud || state.families === prev.families) return;
    let queued = false;
    for (const [familyId, family] of Object.entries(state.families)) {
      if (family.isSample || !state.cloud.memberships[familyId]) continue;
      const before = prev.families[familyId];
      if (before === family || !prev.cloud?.memberships[familyId]) continue;
      const changes = diffFamily(before, family);
      if (changes.length) {
        queueChanges(appReplica, familyId, changes);
        queued = true;
      }
    }
    if (queued) requestSync();
  });

  RNAppState.addEventListener('change', (state) => {
    if (state === 'active') requestSync(200);
    if (state === 'background') void flushSaves();
    // On a phone the sign-in is refreshed only while the app is open (Supabase's advice for React Native).
    if (Platform.OS !== 'web') {
      if (state === 'active') supabase().auth.startAutoRefresh();
      else supabase().auth.stopAutoRefresh();
    }
  });
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('online', () => requestSync(200));
    window.addEventListener('focus', () => requestSync(200));
    window.addEventListener('pagehide', () => void flushSaves());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void flushSaves();
    });
  }
  setInterval(() => requestSync(0), 60_000);
  setInterval(() => void useDeviceRequests.getState().refresh(), 30_000);
  requestSync(0);
  void useDeviceRequests.getState().refresh();
}
