/**
 * The server, as the app uses it: thin, typed wrappers over Supabase, with
 * errors turned into plain sentences. Nothing here knows about the store.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

import { fetchFile } from './fetch';

export const FILES_BUCKET = 'family-files';

/** Only shown for what needs the server there and then. Edits just wait: the sync line says how many (CloudStatus). */
export const NO_INTERNET = 'No internet. Connect to the internet, then try again.';

export class CloudError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly offline = false,
  ) {
    super(message);
    this.name = 'CloudError';
  }
}

/** Why a device is no longer one of its account's. */
export type GoneReason = 'removed' | 'deleted';

export interface PullRow {
  id: string;
  kind: string;
  visible: boolean;
  key_ref: string | null;
  key_box: string | null;
  data_box: string | null;
  purged: boolean;
  seq: number;
  updated_at?: string;
  updated_by?: string | null;
}

export interface PushRow {
  id: string;
  kind?: string;
  visible_to?: string | null;
  key_ref?: string;
  key_box?: string;
  data_box?: string;
  base_seq?: number | null;
  purge?: boolean;
  /** When it went into Recently deleted, so the server can expire it (report M8). */
  deleted_at?: string | null;
  /** A deleted paper's file ids, removed from storage when it expires. */
  file_ids?: string[];
}

export interface PushResult {
  id: string;
  status: 'ok' | 'conflict' | 'forbidden' | 'gone';
  seq?: number;
  current?: PullRow;
}

export interface DeviceRequest {
  id: string;
  user_id: string;
  device_id: string;
  device_name: string;
  public_key: string;
  next_version: number;
  created_at: string;
  expires_at: string;
  status: 'pending' | 'approved' | 'declined' | 'done';
  mode: 'own' | 'family' | null;
  keyring_box: string | null;
}

export interface AccountNotice {
  id: number;
  kind: 'pin-reset' | 'fresh-start';
  device_id: string | null;
  device_name: string | null;
  at: string;
}

export interface FreshStart {
  device_id: string;
  device_name: string;
  asked_at: string;
  ready_at: string;
  /** By the server's clock. */
  ready: boolean;
}

export interface DeviceRow {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  last_seen_at: string;
  revoked_at: string | null;
}

export interface InviteRow {
  id: string;
  family_id: string;
  email: string;
  member_id: string;
  box: string;
  created_at: string;
  expires_at: string;
  requested_by: string | null;
  accepted_at: string | null;
  revoked_at: string | null;
}

function isOffline(error: unknown): boolean {
  const text = String((error as { message?: string })?.message ?? error);
  return /Failed to fetch|NetworkError|Network request failed|fetch failed|ECONNREFUSED|Load failed/i.test(text);
}

function fail(error: { message?: string; code?: string } | null | undefined): never {
  if (isOffline(error)) throw new CloudError(NO_INTERNET, 'offline', true);
  throw new CloudError(error?.message ?? 'Something went wrong on the server', error?.code);
}

async function call<T>(work: PromiseLike<{ data: T | null; error: { message?: string; code?: string } | null }>): Promise<T> {
  let result;
  try {
    result = await work;
  } catch (e) {
    fail(e as { message?: string });
  }
  if (result.error) fail(result.error);
  return result.data as T;
}

/**
 * A list. The server always sends one, if only an empty one: none at all is an answer that went
 * missing on the way (fetch.ts), and must never be taken for "you are in no family".
 */
async function list<T>(work: Parameters<typeof call<T[]>>[0]): Promise<T[]> {
  const rows = await call(work);
  if (!Array.isArray(rows)) throw new CloudError(NO_INTERNET, 'offline', true);
  return rows;
}

/** The server has no such function (it predates this app version). */
export function isMissingFunction(e: unknown): boolean {
  return e instanceof CloudError && (e.code === 'PGRST202' || e.code === '42883');
}

export class CloudApi {
  constructor(readonly client: SupabaseClient) {}

  // ---------------------------------------------------------------- records
  push(familyId: string, rows: PushRow[]): Promise<PushResult[]> {
    return call(this.client.rpc('push_records', { p_family_id: familyId, p_rows: rows }));
  }

  async pull(familyId: string, since: number, limit = 500): Promise<PullRow[]> {
    return list<PullRow>(this.client.rpc('pull_records', { p_family_id: familyId, p_since: since, p_limit: limit }));
  }

  // ---------------------------------------------------------------- families
  async myFamilies(userId: string): Promise<{ family_id: string; member_id: string }[]> {
    return list(this.client.from('family_members').select('family_id, member_id').eq('user_id', userId));
  }

  async familyMembers(familyId: string): Promise<{ user_id: string; member_id: string }[]> {
    return list(this.client.from('family_members').select('user_id, member_id').eq('family_id', familyId));
  }

  async publicKeys(userIds: string[]): Promise<{ user_id: string; version: number; public_key: string }[]> {
    if (userIds.length === 0) return [];
    return list(this.client.from('user_keys').select('user_id, version, public_key').in('user_id', userIds));
  }

  async myFamilyKeys(userId: string): Promise<{ family_id: string; key_version: number; user_key_version: number; box: string }[]> {
    return list(this.client.from('family_keys').select('family_id, key_version, user_key_version, box').eq('user_id', userId));
  }

  createFamily(familyId: string, memberId: string, keyBox: string): Promise<void> {
    return call(this.client.rpc('create_family', { p_family_id: familyId, p_member_id: memberId, p_key_box: keyBox }));
  }

  leaveFamily(familyId: string): Promise<boolean> {
    return call(this.client.rpc('leave_family', { p_family_id: familyId }));
  }

  requestRemoval(familyId: string, userId: string): Promise<void> {
    return call(this.client.rpc('request_removal', { p_family_id: familyId, p_user_id: userId }));
  }

  approveRemoval(familyId: string, userId: string): Promise<void> {
    return call(this.client.rpc('approve_removal', { p_family_id: familyId, p_user_id: userId }));
  }

  cancelRemoval(familyId: string, userId: string): Promise<void> {
    return call(this.client.rpc('cancel_removal', { p_family_id: familyId, p_user_id: userId }));
  }

  // ---------------------------------------------------------------- invites
  async createInvite(row: { family_id: string; email: string; member_id: string; box: string; created_by: string }): Promise<string> {
    const data = await call<{ id: string }>(this.client.from('invites').insert(row).select('id').single());
    return data.id;
  }

  async invite(inviteId: string): Promise<InviteRow | null> {
    return (await list<InviteRow>(this.client.from('invites').select('*').eq('id', inviteId)))[0] ?? null;
  }

  async invitesFor(email: string): Promise<InviteRow[]> {
    return list<InviteRow>(
      this.client.from('invites').select('*').eq('email', email).is('accepted_at', null).is('revoked_at', null).gt('expires_at', new Date().toISOString()),
    );
  }

  async familyInvites(familyId: string): Promise<InviteRow[]> {
    return list<InviteRow>(this.client.from('invites').select('*').eq('family_id', familyId));
  }

  revokeInvite(inviteId: string): Promise<void> {
    return call(this.client.rpc('revoke_invite', { p_invite_id: inviteId }));
  }

  acceptInvite(inviteId: string, keyBox: string): Promise<{ family_id: string; member_id: string }> {
    return call(this.client.rpc('accept_invite', { p_invite_id: inviteId, p_key_box: keyBox }));
  }

  requestJoin(inviteId: string): Promise<void> {
    return call(this.client.rpc('request_join', { p_invite_id: inviteId }));
  }

  async pendingJoins(familyId: string): Promise<{ invite_id: string; email: string; member_id: string; user_id: string; user_key_version: number; public_key: string }[]> {
    return list(this.client.rpc('pending_joins', { p_family_id: familyId }));
  }

  /** keyVersion: the family key version sealed in keyBox; the server refuses an out-of-date one. */
  async completeJoin(inviteId: string, keyBox: string, keyVersion?: number): Promise<void> {
    if (keyVersion !== undefined) {
      try {
        return await call(this.client.rpc('complete_join', { p_invite_id: inviteId, p_key_box: keyBox, p_key_version: keyVersion }));
      } catch (e) {
        if (!isMissingFunction(e)) throw e; // a server from before key changes: the older call
      }
    }
    return call(this.client.rpc('complete_join', { p_invite_id: inviteId, p_key_box: keyBox }));
  }

  // ---------------------------------------------------------------- changing the family key (report L14)
  /** Each family's key version, and whether it is due a new key because someone left. Empty on an older server. */
  async familyKeyStatus(familyIds: string[]): Promise<{ id: string; key_version: number; key_rotation_due: boolean }[]> {
    if (familyIds.length === 0) return [];
    try {
      return await list(this.client.from('families').select('id, key_version, key_rotation_due').in('id', familyIds));
    } catch (e) {
      if (e instanceof CloudError && e.code === '42703') return []; // no such column yet
      throw e;
    }
  }

  async rotationTargets(familyId: string): Promise<{ user_id: string; user_key_version: number; public_key: string }[]> {
    return list(this.client.rpc('rotation_targets', { p_family_id: familyId }));
  }

  rotateFamilyKey(familyId: string, fromVersion: number, boxes: { user_id: string; user_key_version: number; box: string }[]): Promise<number> {
    return call(this.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: fromVersion, p_boxes: boxes }));
  }

  // ---------------------------------------------------------------- the account's keys
  async vault(userId: string): Promise<{ current_version: number; keyring_box: string; recovery_box: string | null; kit_created_at: string | null } | null> {
    const rows = await list<{ current_version: number; keyring_box: string; recovery_box: string | null; kit_created_at: string | null }>(
      this.client.from('user_vaults').select('current_version, keyring_box, recovery_box, kit_created_at').eq('user_id', userId),
    );
    return rows[0] ?? null;
  }

  initVault(publicKey: string, keyringBox: string): Promise<void> {
    return call(this.client.rpc('init_vault', { p_public_key: publicKey, p_keyring_box: keyringBox }));
  }

  async updateVault(userId: string, patch: { keyring_box?: string; recovery_box?: string | null; kit_created_at?: string | null }): Promise<void> {
    await call(this.client.from('user_vaults').update(patch).eq('user_id', userId));
  }

  resetVault(publicKey: string, keyringBox: string): Promise<number> {
    return call(this.client.rpc('reset_vault', { p_public_key: publicKey, p_keyring_box: keyringBox }));
  }

  // ---------------------------------------------------------------- devices
  touchDevice(deviceId: string, name: string): Promise<{ revoked: boolean }> {
    return call(this.client.rpc('touch_device', { p_device_id: deviceId, p_name: name }));
  }

  /**
   * Whether this device was removed from its account, or the account was deleted. The one thing it can
   * ask without a sign-in, which a password change elsewhere ends (22 Dec 2026).
   */
  deviceGone(deviceId: string): Promise<GoneReason | null> {
    return call(this.client.rpc('device_gone', { p_device_id: deviceId }));
  }

  async devices(): Promise<DeviceRow[]> {
    return list<DeviceRow>(this.client.from('devices').select('*').order('last_seen_at', { ascending: false }));
  }

  revokeDevice(deviceId: string): Promise<void> {
    return call(this.client.rpc('revoke_device', { p_device_id: deviceId }));
  }

  /** Web reminders (report H5): this browser's push address, for one of this account's devices. */
  savePushDevice(deviceId: string, endpoint: string, p256dh: string, auth: string): Promise<void> {
    return call(this.client.rpc('save_push_device', { p_device_id: deviceId, p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth }));
  }

  /** Replaces this browser's coming reminder times: times only, never what they are about. */
  setPushTimes(deviceId: string, times: string[]): Promise<void> {
    return call(this.client.rpc('set_push_times', { p_device_id: deviceId, p_times: times }));
  }

  forgetPushDevice(deviceId: string): Promise<void> {
    return call(this.client.rpc('forget_push_device', { p_device_id: deviceId }));
  }

  /** Report H1: the secret that lets this account, signed in again, open this browser's saved data. */
  setDeviceUnlock(deviceId: string, secret: string): Promise<void> {
    return call(this.client.rpc('set_device_unlock', { p_device_id: deviceId, p_secret: secret }));
  }

  getDeviceUnlock(deviceId: string): Promise<string> {
    return call(this.client.rpc('get_device_unlock', { p_device_id: deviceId }));
  }

  createDeviceRequest(deviceId: string, name: string, publicKey: string): Promise<string> {
    return call(this.client.rpc('create_device_request', { p_device_id: deviceId, p_device_name: name, p_public_key: publicKey }));
  }

  async deviceRequest(id: string): Promise<DeviceRequest | null> {
    return (await list<DeviceRequest>(this.client.from('device_requests').select('*').eq('id', id)))[0] ?? null;
  }

  async openDeviceRequests(): Promise<DeviceRequest[]> {
    return list<DeviceRequest>(
      this.client.from('device_requests').select('*').eq('status', 'pending').gt('expires_at', new Date().toISOString()).order('created_at'),
    );
  }

  approveOwn(requestId: string, keyringBox: string): Promise<void> {
    return call(this.client.rpc('approve_device_request_own', { p_request_id: requestId, p_keyring_box: keyringBox }));
  }

  approveFamily(requestId: string, boxes: { family_id: string; key_version: number; box: string }[]): Promise<void> {
    return call(this.client.rpc('approve_device_request_family', { p_request_id: requestId, p_boxes: boxes }));
  }

  declineRequest(requestId: string): Promise<void> {
    return call(this.client.rpc('decline_device_request', { p_request_id: requestId }));
  }

  finishOwnApproval(requestId: string): Promise<void> {
    return call(this.client.rpc('finish_own_approval', { p_request_id: requestId }));
  }

  finishFamilyRecovery(requestId: string, keyringBox: string): Promise<number> {
    return call(this.client.rpc('finish_family_recovery', { p_request_id: requestId, p_keyring_box: keyringBox }));
  }

  // ---------------------------------------------------------------- account
  deleteMyAccount(): Promise<void> {
    return call(this.client.rpc('delete_my_account'));
  }

  /** Re-test N15: an Android PIN reset by signing in again, told to the account's other devices. */
  notePinReset(deviceId: string): Promise<void> {
    return call(this.client.rpc('note_pin_reset', { p_device_id: deviceId }));
  }

  /** PIN resets and Start fresh requests on this account, newest first (the last 30 days). */
  async accountNotices(since?: number): Promise<AccountNotice[]> {
    return list<AccountNotice>(this.client.rpc('my_account_notices', { p_since: since ? new Date(since).toISOString() : null }));
  }

  /** Re-test N37: Start fresh waits seven days while the account's other devices can stop it. */
  askFreshStart(deviceId: string, deviceName: string): Promise<FreshStart> {
    return call(this.client.rpc('ask_fresh_start', { p_device_id: deviceId, p_device_name: deviceName }));
  }

  freshStartStatus(): Promise<FreshStart | null> {
    return call(this.client.rpc('fresh_start_status'));
  }

  stopFreshStart(): Promise<boolean> {
    return call(this.client.rpc('stop_fresh_start'));
  }

  // ---------------------------------------------------------------- files (always encrypted bytes)
  async uploadFile(familyId: string, fileId: string, bytes: Uint8Array): Promise<void> {
    // Android's Blob cannot be made from bytes; an ArrayBuffer uploads the same.
    const body = Platform.OS === 'web' ? new Blob([bytes as BlobPart], { type: 'application/octet-stream' }) : (bytes.slice().buffer as ArrayBuffer);
    await call(this.client.storage.from(FILES_BUCKET).upload(`${familyId}/${fileId}`, body, { contentType: 'application/octet-stream', upsert: true }));
  }

  async downloadFile(familyId: string, fileId: string): Promise<Uint8Array | null> {
    if (Platform.OS !== 'web') return this.downloadNative(familyId, fileId);
    let result;
    try {
      result = await this.client.storage.from(FILES_BUCKET).download(`${familyId}/${fileId}`);
    } catch (e) {
      fail(e as { message?: string });
    }
    if (result.error) {
      const status = (result.error as { statusCode?: string | number }).statusCode;
      if (String(status) === '404' || /not found/i.test(result.error.message)) return null;
      fail(result.error);
    }
    return new Uint8Array(await result.data.arrayBuffer());
  }

  /** Android: a short-lived signed link, read straight into bytes (its Blob has no arrayBuffer()). */
  private async downloadNative(familyId: string, fileId: string): Promise<Uint8Array | null> {
    let signed;
    try {
      signed = await this.client.storage.from(FILES_BUCKET).createSignedUrl(`${familyId}/${fileId}`, 120);
    } catch (e) {
      fail(e as { message?: string });
    }
    if (signed.error || !signed.data?.signedUrl) {
      if (/not found/i.test(signed.error?.message ?? '')) return null;
      fail(signed.error);
    }
    let file;
    try {
      file = await fetchFile(signed.data.signedUrl);
    } catch (e) {
      fail(e as { message?: string });
    }
    if (file.status === 404 || file.status === 400) return null;
    if (file.status !== 200) fail({ message: `Download failed (${file.status})` });
    return file.bytes;
  }

  async removeFiles(familyId: string, fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return;
    await call(this.client.storage.from(FILES_BUCKET).remove(fileIds.map((id) => `${familyId}/${id}`)));
  }

  /** Files of papers the server expired, waiting for a device to remove them. Empty on an older server. */
  async expiredFiles(familyId: string): Promise<string[]> {
    try {
      const rows = await list<{ file_id: string }>(this.client.from('expired_files').select('file_id').eq('family_id', familyId).limit(200));
      return rows.map((r) => r.file_id);
    } catch (e) {
      if (e instanceof CloudError && (e.code === '42P01' || e.code === 'PGRST205')) return [];
      throw e;
    }
  }

  clearExpiredFiles(familyId: string, fileIds: string[]): Promise<void> {
    return call(this.client.rpc('clear_expired_files', { p_family_id: familyId, p_file_ids: fileIds }));
  }

  async listFiles(familyId: string): Promise<string[]> {
    const rows = await list<{ name: string }>(this.client.storage.from(FILES_BUCKET).list(familyId, { limit: 1000 }));
    return rows.map((r) => r.name);
  }
}
