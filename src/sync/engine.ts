/**
 * The sync engine: moves a family's changes between this device and the
 * server, locked on the way out and opened on the way in.
 *
 * It works on a Replica (the device's copy: the family, its sync state and
 * the keys), so the same code runs in the app and in tests that play two
 * family members against the local server.
 */
import { RECENTLY_DELETED_DAYS } from '@/domain/family-rules';
import type { DocItem, Family, FileRef } from '@/domain/types';
import {
  CryptoError, decryptBytes, decryptJson, encryptBytes, encryptJson, fromB64, openSealed, randomKey, seal, toB64,
  type KeyPair,
} from '@/lib/crypto';

import { CloudError, type CloudApi, type PullRow, type PushRow } from './api';
import { ikContext, recordContext } from './contexts';
import { deepEqual, mergeRecords } from './merge';
import { applyRecord, desiredVisibility, NEWER_KINDS, readRecord, type Change, type RecordKind } from './model';
import type { BaseEntry, FamilySync, OutboxEntry } from './types';

export interface Replica {
  readonly userId: string;
  family(familyId: string): Family | undefined;
  /** Applies what came from the server, without queueing it to go back. */
  applyRemote(familyId: string, fn: (draft: Family) => void): void;
  sync(familyId: string): FamilySync | undefined;
  updateSync(familyId: string, fn: (draft: FamilySync) => void): void;
  keyPair(version: number): KeyPair | undefined;
  familyKey(familyId: string, keyVersion: number): Uint8Array | undefined;
  currentFamilyKey(familyId: string): { version: number; key: Uint8Array } | undefined;
}

/** Where this device keeps encrypted file bytes. */
export interface CipherStore {
  read(fileId: string): Promise<Uint8Array | null>;
  write(fileId: string, bytes: Uint8Array): Promise<void>;
  has(fileId: string): Promise<boolean>;
  forget(fileId: string): Promise<void>;
}

export interface SyncNotices {
  /** Two people changed the same item at once, or an edit brought back a deleted item. */
  merged?(familyId: string, kind: RecordKind, title: string, restored: boolean): void;
}

export { fileContext, ikContext, recordContext } from './contexts';

let clock = 0;
/** Strictly increasing time stamps, so a newer edit is always told from one being sent. */
export function tick(): number {
  clock = Math.max(Date.now(), clock + 1);
  return clock;
}

function filesOf(data: unknown): FileRef[] {
  const files = (data as Partial<DocItem> | null)?.files;
  return Array.isArray(files) ? files : [];
}

/** Files this device takes out of a paper with this data: of what it knew of it, and of an edit still waiting. */
function takenOut(data: unknown, base: BaseEntry | undefined, pending?: OutboxEntry): string[] {
  const keep = new Set(filesOf(data).map((f) => f.id));
  const before = [...filesOf(base?.data), ...filesOf(pending?.data)].map((f) => f.id);
  return [...new Set([...before, ...(pending?.files ?? [])])].filter((id) => !keep.has(id));
}

/**
 * A change waiting to go; a purge has no data. It carries the ids of the files it takes out: they
 * must leave the server too, even if what this device knew of the paper does not last until then, or
 * the server's answer to this very change is lost.
 */
function change(kind: RecordKind, data: unknown, base: BaseEntry | undefined, pending?: OutboxEntry): OutboxEntry {
  const files = takenOut(data, base, pending);
  return { kind, data, at: tick(), ...(files.length ? { files } : {}), ...(data !== null && pending?.fresh ? { fresh: true } : {}) };
}

/** A file another document of the family still uses (its pages moved there when duplicates were merged). */
function usedElsewhere(family: Family | undefined, fileId: string, docId: string): boolean {
  return !!family?.documents.some((d) => d.id !== docId && d.files.some((f) => f.id === fileId));
}

/**
 * Record kinds this server turned away because its database predates them.
 * Those changes wait on this device (nothing is lost) and go once the server
 * is updated; everything else keeps syncing meanwhile. Retried each app start.
 */
const refusedKinds = new Set<RecordKind>();

export function kindsRefusedByServer(): RecordKind[] {
  return [...refusedKinds];
}

/** For tests: forget which kinds the server refused. */
export function resetRefusedKinds(): void {
  refusedKinds.clear();
}

/**
 * Items the server answered in a way this version does not understand (report L15) wait before
 * going again: 2 s, then 4, 8… up to 5 minutes (re-test N45: they went again at once, 8 times in
 * 20 s). Kept in memory, by family and item: after a restart they are tried once more at once.
 */
const RETRY_FIRST_MS = 2_000;
export const RETRY_MAX_MS = 5 * 60_000;
const retries = new Map<string, { tries: number; until: number }>();

/** How long to wait after this many failures in a row: 2 s, 4 s, 8 s… never more than 5 minutes. */
export function retryWaitMs(tries: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** Math.max(0, tries - 1), RETRY_MAX_MS);
}

const retryKey = (familyId: string, id: string) => `${familyId}:${id}`;

function waiting(familyId: string, id: string, now: number): boolean {
  return (retries.get(retryKey(familyId, id))?.until ?? 0) > now;
}

/**
 * When the soonest item still waiting after an unexpected answer may go again. Only waits in the
 * future: an item whose wait is over goes with the next sync anyway, and booking one for it could
 * loop when it cannot go yet (its family's key has not arrived).
 */
export function nextRetryAt(now = Date.now()): number | undefined {
  let soonest: number | undefined;
  for (const { until } of retries.values()) if (until > now && (soonest === undefined || until < soonest)) soonest = until;
  return soonest;
}

/** Changes in the outbox that can go now: not waiting after an unexpected answer, nor of a kind the server refused. */
export function readyToSend(replica: Replica, familyId: string, now = Date.now()): number {
  const outbox = replica.sync(familyId)?.outbox ?? {};
  return Object.keys(outbox).filter((id) => !refusedKinds.has(outbox[id].kind) && !waiting(familyId, id, now)).length;
}

/** How much is still to leave the server for this family: papers, cards and files removed here. */
export function removalsLeft(replica: Replica, familyId: string): number {
  const sync = replica.sync(familyId);
  if (!sync) return 0;
  return Object.values(sync.outbox).filter((e) => e.data === null && !refusedKinds.has(e.kind)).length + (sync.pendingRemovals?.length ?? 0);
}

/** For tests: forget the waits. */
export function resetRetries(): void {
  retries.clear();
}

function isKindRefusal(e: unknown): boolean {
  const text = `${(e as { message?: string })?.message ?? ''} ${(e as { details?: string })?.details ?? ''} ${(e as { code?: string })?.code ?? ''}`;
  return /records_kind_check/.test(text) || (/23514/.test(text) && /kind/.test(text));
}

function titleOf(kind: RecordKind, data: unknown): string {
  const d = (data ?? {}) as Record<string, unknown>;
  return String(d.title ?? d.fullName ?? d.bank ?? d.name ?? kind);
}

// ---------------------------------------------------------------- local changes in

/** Queues changes made on this device. Called by the app for every edit of a synced family. */
export function queueChanges(replica: Replica, familyId: string, changes: Change[]): void {
  if (changes.length === 0) return;
  replica.updateSync(familyId, (s) => {
    for (const c of changes) {
      if (c.kind === 'activity' && (s.base[c.id] || s.outbox[c.id])) continue; // entries never change
      // A purge goes even for something just made: the server may have it, and only its answer was lost.
      s.outbox[c.id] = change(c.kind, c.data, s.base[c.id], s.outbox[c.id]);
      if (c.kind === 'document' && c.data) {
        const known = new Set(filesOf(s.base[c.id]?.data).map((f) => f.id));
        for (const f of filesOf(c.data)) {
          if (f.key && !known.has(f.id) && !s.pendingUploads.includes(f.id)) s.pendingUploads.push(f.id);
        }
      }
    }
  });
}

// ---------------------------------------------------------------- locking and opening

type Encoded = { row: PushRow; ik?: string; visibleTo: string | null } | 'drop' | 'wait';

function encode(replica: Replica, familyId: string, id: string, entry: OutboxEntry, base: BaseEntry | undefined): Encoded {
  if (entry.data === null) {
    if (base?.data === null) return 'drop'; // gone there already
    // The version this device knew may be forgotten by now (a cloud-only family after a restart, a
    // family brought down afresh). The server then answers with the one it has, and the purge goes
    // again; it used to be dropped here, and the paper came back (22 Dec 2026).
    return { row: { id, purge: true, base_seq: base?.seq ?? null }, visibleTo: null };
  }
  // Somebody else's private record is not ours to write.
  if (base && base.visibleTo && base.visibleTo !== replica.userId) return 'drop';
  const family = replica.family(familyId);
  const sync = replica.sync(familyId);
  if (!family || !sync) return 'wait';
  const visibleTo = desiredVisibility(family, entry.kind, entry.data, (memberId) => sync.members[memberId]);
  const ik = base?.ik && !entry.fresh ? fromB64(base.ik) : randomKey();
  let keyBox: string;
  let keyRef: string;
  if (visibleTo === null) {
    const fk = replica.currentFamilyKey(familyId);
    if (!fk) return 'wait';
    keyBox = encryptBytes(ik, fk.key, ikContext(familyId, id));
    keyRef = `f:${fk.version}`;
  } else {
    const pk = sync.publicKeys[visibleTo];
    if (!pk) return 'wait';
    keyBox = seal(ik, fromB64(pk.key));
    keyRef = `u:${visibleTo}:${pk.version}`;
  }
  const deletedAt = (entry.data as { deletedAt?: unknown }).deletedAt;
  const deleted = typeof deletedAt === 'number' && Number.isFinite(deletedAt) ? new Date(deletedAt).toISOString() : null;
  return {
    row: {
      id, kind: entry.kind, visible_to: visibleTo, key_ref: keyRef, key_box: keyBox,
      data_box: encryptJson(entry.data, ik, recordContext(familyId, id, entry.kind)), base_seq: base?.seq ?? null,
      deleted_at: deleted,
      ...(deleted && entry.kind === 'document' ? { file_ids: filesOf(entry.data).map((f) => f.id).slice(0, 100) } : {}),
    },
    ik: toB64(ik),
    visibleTo,
  };
}

type Opened = { data: unknown; ik: string; visibleTo: string | null; keyVersion?: number } | 'locked';

export function openRow(replica: Replica, familyId: string, row: PullRow): Opened {
  if (!row.key_ref || !row.key_box || !row.data_box) return 'locked';
  try {
    let ik: Uint8Array;
    let visibleTo: string | null = null;
    let keyVersion: number | undefined;
    if (row.key_ref.startsWith('f:')) {
      keyVersion = Number(row.key_ref.slice(2));
      const fk = replica.familyKey(familyId, keyVersion);
      if (!fk) return 'locked';
      ik = decryptBytes(row.key_box, fk, ikContext(familyId, row.id));
    } else if (row.key_ref.startsWith('u:')) {
      const [, userId, version] = row.key_ref.split(':');
      if (userId !== replica.userId) return 'locked';
      const pair = replica.keyPair(Number(version));
      if (!pair) return 'locked';
      ik = openSealed(row.key_box, pair);
      visibleTo = userId;
    } else {
      return 'locked';
    }
    const data = decryptJson(row.data_box, ik, recordContext(familyId, row.id, row.kind));
    return { data, ik: toB64(ik), visibleTo, keyVersion };
  } catch (e) {
    if (e instanceof CryptoError || e instanceof SyntaxError) return 'locked';
    throw e;
  }
}

// ---------------------------------------------------------------- server changes in

function receive(replica: Replica, familyId: string, row: PullRow, notices: SyncNotices, files?: CipherStore): void {
  const sync = replica.sync(familyId);
  if (!sync) return;
  const base = sync.base[row.id];
  if (base && row.seq <= base.seq) return; // our own write coming back
  const kind = row.kind as RecordKind;
  const pending = sync.outbox[row.id];

  if (row.purged || !row.visible) {
    const gone = readRecord(replica.family(familyId) as Family, kind, row.id);
    replica.applyRemote(familyId, (d) => applyRecord(d, kind, row.id, null));
    replica.updateSync(familyId, (s) => {
      if (row.purged) s.base[row.id] = { seq: row.seq, kind, data: null, visibleTo: null };
      else delete s.base[row.id];
      delete s.outbox[row.id];
      delete s.locked[row.id];
    });
    if (files) {
      const family = replica.family(familyId);
      for (const f of filesOf(gone)) if (!usedElsewhere(family, f.id, row.id)) void files.forget(f.id).catch(() => undefined);
    }
    return;
  }

  const opened = openRow(replica, familyId, row);
  if (pending?.data === null) {
    // A purge waiting to go: it still goes, now against the newer version, opened here or not.
    replica.updateSync(familyId, (s) => {
      s.base[row.id] = opened === 'locked' ? { seq: row.seq, kind, data: undefined, visibleTo: null } : { seq: row.seq, kind, data: opened.data, ik: opened.ik, visibleTo: opened.visibleTo };
      delete s.locked[row.id];
    });
    return;
  }
  if (opened === 'locked') {
    replica.updateSync(familyId, (s) => {
      s.locked[row.id] = kind;
    });
    return;
  }
  const remote: BaseEntry = { seq: row.seq, kind, data: opened.data, ik: opened.ik, visibleTo: opened.visibleTo };
  // Sealed with a family key from before someone left (a device that had not heard yet): seal it again.
  const current = replica.currentFamilyKey(familyId)?.version;
  const stale = opened.keyVersion !== undefined && current !== undefined && opened.keyVersion < current;

  if (!pending || kind === 'activity') {
    replica.applyRemote(familyId, (d) => applyRecord(d, kind, row.id, opened.data));
    replica.updateSync(familyId, (s) => {
      s.base[row.id] = remote;
      delete s.locked[row.id];
      if (kind === 'activity') delete s.outbox[row.id];
      if (stale) s.outbox[row.id] = { kind, data: opened.data, at: tick(), fresh: true };
    });
    return;
  }

  const m = mergeRecords(base?.data, pending.data, opened.data);
  const same = deepEqual(m.merged, opened.data);
  replica.applyRemote(familyId, (d) => applyRecord(d, kind, row.id, m.merged));
  replica.updateSync(familyId, (s) => {
    s.base[row.id] = remote;
    delete s.locked[row.id];
    const fresh = stale || s.outbox[row.id]?.fresh;
    // What this device took out, never what someone else did: they may have moved it to a paper only they see.
    const kept = new Set(filesOf(m.merged).map((f) => f.id));
    const files = (pending.files ?? []).filter((id) => !kept.has(id));
    if (same && !fresh) {
      delete s.outbox[row.id];
      noteRemovals(s, files);
    } else s.outbox[row.id] = { kind, data: m.merged, at: tick(), ...(files.length ? { files } : {}), ...(fresh ? { fresh: true } : {}) };
  });
  if (m.overwritten.length || m.restored) notices.merged?.(familyId, kind, titleOf(kind, m.merged), m.restored);
}

// ---------------------------------------------------------------- the steps

export async function refreshMembers(api: CloudApi, replica: Replica, familyId: string): Promise<void> {
  const rows = await api.familyMembers(familyId);
  const keys = await api.publicKeys(rows.map((r) => r.user_id));
  const newest: FamilySync['publicKeys'] = {};
  for (const k of keys) {
    if (!newest[k.user_id] || k.version > newest[k.user_id].version) newest[k.user_id] = { version: k.version, key: k.public_key };
  }
  replica.updateSync(familyId, (s) => {
    s.members = Object.fromEntries(rows.map((r) => [r.member_id, r.user_id]));
    s.publicKeys = newest;
  });
}

export async function uploadFiles(api: CloudApi, replica: Replica, familyId: string, files: CipherStore): Promise<void> {
  for (const fileId of [...(replica.sync(familyId)?.pendingUploads ?? [])]) {
    const bytes = await files.read(fileId);
    if (bytes) await api.uploadFile(familyId, fileId, bytes);
    replica.updateSync(familyId, (s) => {
      s.pendingUploads = s.pendingUploads.filter((id) => id !== fileId);
    });
  }
}

export async function push(api: CloudApi, replica: Replica, familyId: string, notices: SyncNotices = {}, files?: CipherStore): Promise<void> {
  // Items the server answered in a way this version does not understand: kept, and sent again next sync.
  const held = new Set<string>();
  const start = replica.sync(familyId);
  // Waits for items no longer waiting to go (sent by another path, deleted, the family left) are dropped.
  for (const key of [...retries.keys()]) {
    if (key.startsWith(`${familyId}:`) && !start?.outbox[key.slice(familyId.length + 1)]) retries.delete(key);
  }
  for (let round = 0; round < 50; round++) {
    const sync = replica.sync(familyId);
    if (!sync) return;
    // Kinds the server refused wait; they must not take the batch's places from the rest. So do
    // items waiting after an unexpected answer.
    const now = Date.now();
    const ids = Object.keys(sync.outbox).filter((id) => !refusedKinds.has(sync.outbox[id].kind) && !held.has(id) && !waiting(familyId, id, now)).slice(0, 100);
    if (ids.length === 0) return;
    const sent = new Map<string, { at: number; entry: OutboxEntry; ik?: string; visibleTo: string | null }>();
    const rows: PushRow[] = [];
    for (const id of ids) {
      const entry = sync.outbox[id];
      const result = encode(replica, familyId, id, entry, sync.base[id]);
      if (result === 'drop') {
        replica.updateSync(familyId, (s) => {
          if (s.outbox[id]?.at === entry.at) delete s.outbox[id];
        });
        continue;
      }
      if (result === 'wait') continue;
      rows.push(result.row);
      sent.set(id, { at: entry.at, entry, ik: result.ik, visibleTo: result.visibleTo });
    }
    if (rows.length === 0) return;

    let results: Awaited<ReturnType<CloudApi['push']>>;
    try {
      results = await api.push(familyId, rows);
    } catch (e) {
      // An older server refuses a whole batch over one newer kind: hold those back and send the rest.
      const newer = [...sent.values()].map((x) => x.entry.kind).filter((k) => NEWER_KINDS.has(k) && !refusedKinds.has(k));
      if (newer.length && isKindRefusal(e)) {
        newer.forEach((k) => refusedKinds.add(k));
        continue;
      }
      throw e;
    }
    let conflicts = 0;
    for (const res of results) {
      const item = sent.get(res.id);
      if (!item) continue;
      const before = replica.sync(familyId)?.base[res.id];
      // An answer this version understands ends any wait; the others are in the last branch below.
      const understood = (res.status === 'ok' && typeof res.seq === 'number') || (res.status === 'conflict' && !!res.current) || res.status === 'forbidden' || res.status === 'gone';
      if (understood) retries.delete(retryKey(familyId, res.id));
      if (res.status === 'ok' && typeof res.seq === 'number' && item.visibleTo && item.visibleTo !== replica.userId) {
        // Sealed for someone else (the family made personal papers private): it leaves this device now.
        replica.applyRemote(familyId, (d) => applyRecord(d, item.entry.kind, res.id, null));
        replica.updateSync(familyId, (s) => {
          delete s.base[res.id];
          if (s.outbox[res.id]?.at === item.at) delete s.outbox[res.id];
        });
        if (files) for (const f of filesOf(item.entry.data)) await files.forget(f.id).catch(() => undefined);
      } else if (res.status === 'ok' && typeof res.seq === 'number') {
        const seq = res.seq;
        replica.updateSync(familyId, (s) => {
          s.base[res.id] = { seq, kind: item.entry.kind, data: item.entry.data, ik: item.ik, visibleTo: item.visibleTo };
          if (s.outbox[res.id]?.at === item.at) delete s.outbox[res.id];
          noteRemovals(s, takenOut(item.entry.data, before, item.entry));
        });
      } else if (res.status === 'conflict' && res.current) {
        conflicts++;
        // Purged already: by this device, whose answer was lost, or by someone else.
        if (item.entry.data === null && res.current.purged) replica.updateSync(familyId, (s) => noteRemovals(s, takenOut(null, before, item.entry)));
        receive(replica, familyId, { ...res.current, visible: true }, notices, files);
      } else if (res.status === 'forbidden' || res.status === 'gone') {
        // It is no longer ours to have.
        replica.applyRemote(familyId, (d) => applyRecord(d, item.entry.kind, res.id, null));
        replica.updateSync(familyId, (s) => {
          delete s.outbox[res.id];
          delete s.base[res.id];
          if (res.status === 'gone' && item.entry.data === null) noteRemovals(s, takenOut(null, before, item.entry));
        });
      } else {
        // Anything else (a newer server's answer, or one missing its parts) must never cost the item:
        // it stays here and in the outbox, and goes again with the next sync (report L15).
        const tries = (retries.get(retryKey(familyId, res.id))?.tries ?? 0) + 1;
        const wait = retryWaitMs(tries);
        retries.set(retryKey(familyId, res.id), { tries, until: Date.now() + wait });
        console.warn(`Sync: kept ${item.entry.kind} ${res.id} after an unexpected answer from the server: ${JSON.stringify(res.status)}; trying again in ${Math.round(wait / 1000)} s`);
        held.add(res.id);
      }
    }
    // Go round again only for merged conflicts or items edited again while they were being sent.
    // Anything else left is waiting for a key and goes with a later sync.
    const left = Object.keys(replica.sync(familyId)?.outbox ?? {}).filter((id) => !held.has(id));
    const attempted = new Set(ids);
    if (conflicts === 0 && !left.some((id) => sent.has(id) || !attempted.has(id))) return;
  }
}

/** Files this device took out of a paper, once the server has that change: to be erased there (removeOldFiles). */
function noteRemovals(sync: FamilySync, files: string[]): void {
  if (files.length) sync.pendingRemovals = [...new Set([...(sync.pendingRemovals ?? []), ...files])];
}

/**
 * Files no longer in any paper leave the server too, and this device. What the server could not do
 * yet waits for the next sync: it was tried once and forgotten, and a dropped connection left the
 * file of a paper deleted for good on the server (22 Dec 2026).
 */
export async function removeOldFiles(api: CloudApi, replica: Replica, familyId: string, files?: CipherStore): Promise<void> {
  const waiting = replica.sync(familyId)?.pendingRemovals ?? [];
  if (waiting.length === 0) return;
  // In a paper again by now (undone, or its pages moved when duplicates were merged): it stays.
  const inUse = new Set(replica.family(familyId)?.documents.flatMap((d) => d.files.map((f) => f.id)));
  const old = waiting.filter((id) => !inUse.has(id));
  for (let i = 0; i < old.length; i += 500) await api.removeFiles(familyId, old.slice(i, i + 500));
  if (files) for (const id of old) await files.forget(id).catch(() => undefined);
  replica.updateSync(familyId, (s) => {
    s.pendingRemovals = (s.pendingRemovals ?? []).filter((id) => !waiting.includes(id));
  });
}

export async function pull(api: CloudApi, replica: Replica, familyId: string, notices: SyncNotices = {}, files?: CipherStore): Promise<number> {
  let received = 0;
  for (;;) {
    const cursor = replica.sync(familyId)?.cursor ?? 0;
    const rows = await api.pull(familyId, cursor, 500);
    for (const row of rows) receive(replica, familyId, row, notices, files);
    received += rows.length;
    if (rows.length) {
      const last = rows[rows.length - 1].seq;
      replica.updateSync(familyId, (s) => {
        s.cursor = Math.max(s.cursor, last);
      });
    }
    if (rows.length < 500) return received;
  }
}

/**
 * Re-seals records whose "who can read it" is out of date: after the family
 * setting changed, someone joined, or an item was made Only me. Queues them;
 * the next push does the work.
 */
export function reconcile(replica: Replica, familyId: string): number {
  const family = replica.family(familyId);
  const sync = replica.sync(familyId);
  if (!family || !sync) return 0;
  const userOf = (memberId: string) => sync.members[memberId];
  const queue: Change[] = [];
  for (const [id, base] of Object.entries(sync.base)) {
    if (base.data === null || sync.outbox[id]) continue;
    if (base.visibleTo && base.visibleTo !== replica.userId) continue;
    const current = readRecord(family, base.kind, id) ?? base.data;
    if (desiredVisibility(family, base.kind, current, userOf) !== base.visibleTo) queue.push({ id, kind: base.kind, data: current });
  }
  if (queue.length) {
    replica.updateSync(familyId, (s) => {
      for (const c of queue) s.outbox[c.id] = { kind: c.kind, data: c.data, at: tick() };
    });
  }
  return queue.length;
}

/**
 * After the family key changed (someone left): every record the family reads is sealed again with
 * the new key and a new record key, so the old keys open nothing written from now on. Queues them;
 * the next push does the work. Records only one account reads use that account's key: unchanged.
 */
export function resealAll(replica: Replica, familyId: string): number {
  const family = replica.family(familyId);
  const sync = replica.sync(familyId);
  if (!family || !sync) return 0;
  let queued = 0;
  replica.updateSync(familyId, (s) => {
    for (const [id, base] of Object.entries(s.base)) {
      if (base.data === null || base.visibleTo !== null) continue;
      const waiting = s.outbox[id];
      if (waiting?.data === null) continue; // a purge: nothing to seal
      s.outbox[id] = waiting ? { ...waiting, fresh: true } : { kind: base.kind, data: readRecord(family, base.kind, id) ?? base.data, at: tick(), fresh: true };
      queued++;
    }
  });
  return queued;
}

/**
 * Report M8: what has been in Recently deleted for 30 days goes for good, from the server too.
 * Also catches what older versions removed only on the device: the server copy still says deleted.
 */
export function purgeExpired(replica: Replica, familyId: string, now = Date.now()): number {
  const sync = replica.sync(familyId);
  if (!sync) return 0;
  const cutoff = now - RECENTLY_DELETED_DAYS * 86_400_000;
  const expired = Object.entries(sync.base).filter(([id, b]) => {
    const at = (b.data as { deletedAt?: unknown } | null)?.deletedAt;
    if (typeof at !== 'number' || at >= cutoff) return false;
    const waiting = sync.outbox[id];
    // A restore (or any edit) waiting to go wins; so does a purge already queued.
    return !waiting || (waiting.data !== null && typeof (waiting.data as { deletedAt?: unknown }).deletedAt === 'number' && (waiting.data as { deletedAt: number }).deletedAt < cutoff);
  });
  if (expired.length === 0) return 0;
  replica.applyRemote(familyId, (d) => {
    for (const [id, b] of expired) applyRecord(d, b.kind, id, null);
  });
  replica.updateSync(familyId, (s) => {
    for (const [id, b] of expired) s.outbox[id] = change(b.kind, null, b, s.outbox[id]);
  });
  return expired.length;
}

/** Removes from storage the files of papers the server expired (report M8). */
export async function removeExpiredFiles(api: CloudApi, familyId: string, files?: CipherStore): Promise<number> {
  const ids = await api.expiredFiles(familyId);
  if (ids.length === 0) return 0;
  await api.removeFiles(familyId, ids);
  if (files) for (const id of ids) await files.forget(id).catch(() => undefined);
  await api.clearExpiredFiles(familyId, ids);
  return ids.length;
}

/** Lets in people who asked to join with their invited email but without the link. */
export async function completeJoins(api: CloudApi, replica: Replica, familyId: string): Promise<number> {
  const waiting = await api.pendingJoins(familyId);
  const fk = replica.currentFamilyKey(familyId);
  if (!fk || waiting.length === 0) return 0;
  for (const w of waiting) await api.completeJoin(w.invite_id, seal(fk.key, fromB64(w.public_key)), fk.version);
  return waiting.length;
}

/** Downloads files this device does not have yet, so they open without internet. */
export async function prefetchFiles(api: CloudApi, replica: Replica, familyId: string, files: CipherStore, limit = 50): Promise<number> {
  const family = replica.family(familyId);
  if (!family) return 0;
  let fetched = 0;
  for (const doc of family.documents) {
    for (const f of doc.files) {
      if (!f.key || fetched >= limit) continue;
      if (await files.has(f.id)) continue;
      const bytes = await api.downloadFile(familyId, f.id).catch(() => null);
      if (bytes) {
        await files.write(f.id, bytes);
        fetched++;
      }
    }
  }
  return fetched;
}

/** One full round for a family: who is in it, files up, changes up, changes down, privacy re-seals, joins. */
export async function syncFamily(
  api: CloudApi,
  replica: Replica,
  familyId: string,
  opts: { files?: CipherStore; notices?: SyncNotices; prefetch?: boolean } = {},
): Promise<void> {
  const notices = opts.notices ?? {};
  await refreshMembers(api, replica, familyId);
  if (opts.files) await uploadFiles(api, replica, familyId, opts.files);
  await push(api, replica, familyId, notices, opts.files);
  await pull(api, replica, familyId, notices, opts.files);
  purgeExpired(replica, familyId);
  if (reconcile(replica, familyId) > 0 || readyToSend(replica, familyId) > 0) {
    await push(api, replica, familyId, notices, opts.files);
    await pull(api, replica, familyId, notices, opts.files);
  }
  await removeOldFiles(api, replica, familyId, opts.files).catch((e) => {
    if (e instanceof CloudError && e.offline) throw e;
    console.warn('Could not erase old files yet; the next sync tries again', e);
  });
  if ((await completeJoins(api, replica, familyId)) > 0) await refreshMembers(api, replica, familyId);
  await removeExpiredFiles(api, familyId, opts.files).catch((e) => console.warn('Could not remove expired files yet', e));
  if (opts.files && opts.prefetch) await prefetchFiles(api, replica, familyId, opts.files);
  replica.updateSync(familyId, (s) => {
    s.lastSyncedAt = Date.now();
    s.lastError = undefined;
  });
}
