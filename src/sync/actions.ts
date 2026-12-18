/**
 * Things that need the server first: making a family, inviting and joining,
 * leaving and removing, devices, and the Recovery Kit. Each talks to the
 * server, then changes the store; ordinary edits sync on their own.
 */
import { displayName, findMember, firstName, tidyName } from '@/domain/access';
import { canJoinAnotherFamily, checkRemoval } from '@/domain/family-rules';
import type { Family, ID, Member } from '@/domain/types';
import { normaliseEmail } from '@/domain/validation';
import {
  decryptJson, encryptJson, fromB64, initCrypto, inviteKey, randomBytes, randomKey, seal, toB64,
} from '@/lib/crypto';
import { useApp, type Result } from '@/store/app-store';
import { newId } from '@/store/secrets';
import { toast, useUi } from '@/store/ui-store';

import { CloudError, type DeviceRequest, type DeviceRow, type FreshStart, type InviteRow } from './api';
import { appOrigin, signOutAndForget } from './account';
import { inviteContext } from './contexts';
import { queueChanges } from './engine';
import { allRecords, emptyFamily } from './model';
import { api, appReplica, deviceName, deviceReady, setKeyChangedHandler, syncMemberships, syncNow } from './runtime';
import { emptySync, type CloudState } from './types';
import { approveRequest, checkApproval, makeKit, requestApproval, startFresh, openWithKit, type ApprovalCheck } from './vault';

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: unknown): Result<never> => ({ ok: false, error: error instanceof Error ? error.message : String(error) });

function cloudOrThrow(): CloudState {
  const cloud = useApp.getState().cloud;
  if (!cloud) throw new CloudError('Sign in first');
  return cloud;
}

function myPublicKey(): Uint8Array {
  const cloud = cloudOrThrow();
  const pair = appReplica.keyPair(cloud.currentVersion);
  if (!pair) throw new CloudError('This device is not set up yet');
  return pair.publicKey;
}

function currentFamily(): { family: Family; memberId: ID } {
  const s = useApp.getState();
  const family = s.session.familyId ? s.families[s.session.familyId] : undefined;
  const memberId = family && s.cloud?.memberships[family.id]?.memberId;
  if (!family || !memberId) throw new CloudError('No family open');
  return { family, memberId };
}

// ---------------------------------------------------------------- families

export async function createFamily(name: string, you: Pick<Member, 'fullName' | 'dob' | 'gender' | 'phone'>): Promise<Result<ID>> {
  // Without an account, the family lives on this phone only.
  if (!useApp.getState().cloud) return useApp.getState().createLocalFamily(name, you);
  try {
    await initCrypto();
    const cloud = cloudOrThrow();
    if (!canJoinAnotherFamily({ familyIds: Object.keys(cloud.memberships) })) {
      return fail('You can be in up to 3 families. Leave one to start another.');
    }
    const familyId = newId();
    const memberId = newId();
    const familyKey = randomKey();
    await api().createFamily(familyId, memberId, seal(familyKey, myPublicKey()));
    const now = Date.now();
    const family: Family = {
      ...emptyFamily(familyId, name.trim(), memberId),
      members: [{
        id: memberId, kind: 'account', accountId: cloud.userId, email: cloud.email, fullName: tidyName(you.fullName),
        dob: you.dob, gender: you.gender, phone: you.phone, ids: {}, status: 'active', addedBy: memberId, createdAt: now,
      }],
      activity: [{ id: newId(), at: now, by: memberId, kind: 'member', text: `started ${name.trim()}`, byName: firstName(tidyName(you.fullName)) }],
    };
    useApp.setState((d) => {
      if (!d.cloud) return;
      d.cloud.memberships[familyId] = { memberId };
      d.cloud.familyKeys[familyId] = { '1': toB64(familyKey) };
      d.cloud.sync[familyId] = emptySync();
      d.cloud.name = you.fullName.trim();
      d.families[familyId] = family;
      d.session = { familyId };
    });
    queueChanges(appReplica, familyId, allRecords(family));
    void syncNow();
    return ok(familyId);
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- invites

interface InviteBox {
  familyKey: string;
  keyVersion: number;
  familyName: string;
  invitedBy: string;
}

/** Makes an invite for an account member's email and keeps its link on their member card. */
export async function inviteMember(memberId: ID, familyId?: ID): Promise<Result<string>> {
  try {
    await initCrypto();
    const cloud = cloudOrThrow();
    // The newest family key goes in the invite: one from before someone left would open nothing new.
    await syncMemberships().catch(() => undefined);
    const s = useApp.getState();
    const family = familyId ? s.families[familyId] : currentFamily().family;
    const me = family && s.cloud?.memberships[family.id]?.memberId;
    if (!family || !me) return fail('No family open');
    const member = findMember(family, memberId);
    if (!member?.email || member.kind !== 'account') return fail('Add their email first');
    const fk = appReplica.currentFamilyKey(family.id);
    if (!fk) return fail('This device cannot open the family key yet');
    const secret = randomBytes(32);
    const box: InviteBox = { familyKey: toB64(fk.key), keyVersion: fk.version, familyName: family.name, invitedBy: displayName(findMember(family, me)) };
    const inviteId = await api().createInvite({
      family_id: family.id, email: normaliseEmail(member.email), member_id: memberId,
      box: encryptJson(box, inviteKey(secret), inviteContext(family.id, memberId)), created_by: cloud.userId,
    });
    const link = `${appOrigin()}/join/${inviteId}#${toB64(secret)}`;
    useApp.setState((d) => {
      const m = d.families[family.id]?.members.find((x) => x.id === memberId);
      if (m) {
        m.inviteLink = link;
        m.inviteId = inviteId;
      }
    });
    return ok(link);
  } catch (e) {
    return fail(e);
  }
}

// After this device changed a family's key, the server cancelled the open invites (their links
// carried the old key): each gets a new link on the member card, to send again.
setKeyChangedHandler(async (familyId) => {
  const family = useApp.getState().families[familyId];
  const waiting = (family?.members ?? []).filter((m) => m.kind === 'account' && m.status === 'invited' && m.inviteId);
  let renewed = 0;
  for (const m of waiting) if ((await inviteMember(m.id, familyId)).ok) renewed++;
  toast(
    renewed
      ? `Someone is no longer in ${family?.name ?? 'the family'}, so its lock was changed. ${renewed === 1 ? 'An invite has a new link' : `${renewed} invites have new links`}: send ${renewed === 1 ? 'it' : 'them'} again.`
      : `Someone is no longer in ${family?.name ?? 'the family'}, so its lock was changed. Everything is sealed with the new one.`,
    { tone: 'info' },
  );
});

export async function cancelInvite(memberId: ID): Promise<Result> {
  try {
    const { family } = currentFamily();
    const member = findMember(family, memberId);
    if (member?.inviteId) await api().revokeInvite(member.inviteId);
    useApp.setState((d) => {
      const m = d.families[family.id]?.members.find((x) => x.id === memberId);
      if (m) {
        m.inviteLink = undefined;
        m.inviteId = undefined;
      }
    });
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

/**
 * Opens an invite. `joined`: this account already joined with it (re-test N38: say "You're in", not
 * "used"). `alreadyIn`: this account is in the family already and the invite is not its own. Anyone in
 * a family can read its invites, so a link meant for someone else opened, offered "Join", and then
 * told them to sign in with another email (18 Dec 2026).
 */
export async function readInvite(
  inviteId: string,
  secret: string,
): Promise<Result<{ invite: InviteRow; box: InviteBox; joined: boolean; alreadyIn: boolean }>> {
  try {
    await initCrypto();
    const invite = await api().invite(inviteId);
    const cloud = useApp.getState().cloud;
    if (!invite) {
      return fail(`This invite is for another email. Sign in with the email it was sent to${cloud ? ` (you are signed in as ${cloud.email})` : ''}.`);
    }
    if (invite.revoked_at) return fail('This invite was cancelled. Ask for a new one.');
    const inFamily = !!cloud?.memberships[invite.family_id];
    // Only the invite's own email can accept it (the server checks), so used + in the family + that email is this account.
    const joined = !!invite.accepted_at && inFamily && invite.email.toLowerCase() === cloud?.email.toLowerCase();
    if (invite.accepted_at && !inFamily) return fail('This invite has already been used.');
    let box: InviteBox;
    try {
      box = decryptJson<InviteBox>(invite.box, inviteKey(fromB64(secret)), inviteContext(invite.family_id, invite.member_id));
    } catch {
      return fail('This link is incomplete. Open the whole link from the message.');
    }
    return ok({ invite, box, joined, alreadyIn: inFamily && !joined });
  } catch (e) {
    return fail(e);
  }
}

export async function acceptInvite(inviteId: string, secret: string): Promise<Result<ID>> {
  const read = await readInvite(inviteId, secret);
  if (!read.ok) return read;
  if (read.value.alreadyIn) return fail('You are already in this family.');
  if (read.value.joined) {
    useUi.getState().setPendingInvite(undefined);
    return ok(read.value.invite.family_id);
  }
  try {
    const { invite, box } = read.value;
    const familyKey = fromB64(box.familyKey);
    await api().acceptInvite(inviteId, seal(familyKey, myPublicKey()));
    useApp.setState((d) => {
      if (!d.cloud) return;
      d.cloud.memberships[invite.family_id] = { memberId: invite.member_id };
      d.cloud.familyKeys[invite.family_id] = { [String(box.keyVersion)]: box.familyKey };
      d.cloud.sync[invite.family_id] = emptySync();
      d.families[invite.family_id] ??= emptyFamily(invite.family_id, box.familyName);
      d.session = { familyId: invite.family_id };
    });
    useUi.getState().setPendingInvite(undefined);
    await syncNow();
    return ok(invite.family_id);
  } catch (e) {
    return fail(e);
  }
}

/** An invite error that signing in with another email can fix; for the others it would not help. */
export function wrongAccount(error: string): boolean {
  return error.startsWith('This invite is for ');
}

/** Invites waiting for this account's email (opened without the link). */
export async function invitesForMe(): Promise<InviteRow[]> {
  const cloud = useApp.getState().cloud;
  if (!cloud) return [];
  const mine = new Set(Object.keys(cloud.memberships));
  return (await api().invitesFor(cloud.email)).filter((i) => !mine.has(i.family_id));
}

export async function askToJoin(inviteId: string): Promise<Result> {
  try {
    await api().requestJoin(inviteId);
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- leaving, removing

export async function leaveFamily(): Promise<Result> {
  try {
    const { family } = currentFamily();
    const sync = useApp.getState().cloud?.sync[family.id];
    const others = Object.values(sync?.members ?? {}).filter((u) => u !== useApp.getState().cloud?.userId).length;
    useApp.getState().leaveLocally();
    await syncNow(); // their personal papers and member card leave with them
    if (others === 0) {
      const files = await api().listFiles(family.id);
      for (let i = 0; i < files.length; i += 500) await api().removeFiles(family.id, files.slice(i, i + 500));
    }
    await api().leaveFamily(family.id);
    useApp.getState().forgetFamily(family.id);
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

function userOfMember(familyId: ID, memberId: ID): string | undefined {
  return useApp.getState().cloud?.sync[familyId]?.members[memberId];
}

export async function requestRemoval(memberId: ID): Promise<Result<'removed' | 'requested'>> {
  try {
    const { family, memberId: me } = currentFamily();
    const check = checkRemoval(family, me, memberId);
    if (!check.ok) return fail(check.reason);
    const userId = userOfMember(family.id, memberId);
    if (check.needsApproval && userId) await api().requestRemoval(family.id, userId);
    const member = findMember(family, memberId);
    if (!check.needsApproval && member?.inviteId) await api().revokeInvite(member.inviteId).catch(() => undefined);
    return useApp.getState().requestRemoval(memberId);
  } catch (e) {
    return fail(e);
  }
}

export async function approveRemoval(memberId: ID): Promise<Result> {
  try {
    const { family } = currentFamily();
    const userId = userOfMember(family.id, memberId);
    const member = findMember(family, memberId);
    if (userId) await api().approveRemoval(family.id, userId);
    else if (member?.inviteId) await api().revokeInvite(member.inviteId).catch(() => undefined);
    const result = useApp.getState().approveRemoval(memberId);
    void syncNow();
    return result;
  } catch (e) {
    return fail(e);
  }
}

export async function cancelRemoval(memberId: ID): Promise<Result> {
  try {
    const { family } = currentFamily();
    const userId = userOfMember(family.id, memberId);
    if (userId) await api().cancelRemoval(family.id, userId);
    useApp.getState().cancelRemoval(memberId);
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

/**
 * Deletes a family nobody can open again: only this account is in it, this device does not have its
 * key and there is no Recovery Kit (the locked family screen offers it then). Without it the only way
 * on was signing out, and signing in again led back to the same screen (19 Dec 2026).
 */
export async function deleteLockedFamily(familyId: ID): Promise<Result> {
  try {
    const cloud = cloudOrThrow();
    const rows = await api().familyMembers(familyId);
    if (rows.some((r) => r.user_id !== cloud.userId)) {
      return fail('Someone else is in this family now. When they open Almari, its key comes to this device.');
    }
    const files = await api().listFiles(familyId);
    for (let i = 0; i < files.length; i += 500) await api().removeFiles(familyId, files.slice(i, i + 500));
    await api().leaveFamily(familyId);
    useApp.getState().forgetFamily(familyId);
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- deleting the account

export async function deleteAccount(): Promise<Result> {
  try {
    const cloud = cloudOrThrow();
    for (const familyId of Object.keys(cloud.memberships)) {
      const others = Object.values(cloud.sync[familyId]?.members ?? {}).filter((u) => u !== cloud.userId).length;
      useApp.getState().switchFamily(familyId);
      useApp.getState().leaveLocally();
      if (others === 0) {
        const files = await api().listFiles(familyId);
        for (let i = 0; i < files.length; i += 500) await api().removeFiles(familyId, files.slice(i, i + 500));
      }
    }
    await syncNow();
    await api().deleteMyAccount();
    await signOutAndForget();
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- the Recovery Kit

export async function makeRecoveryKit(): Promise<Result<{ words: string[]; qr: string }>> {
  try {
    await initCrypto();
    const cloud = cloudOrThrow();
    const kit = await makeKit(api(), cloud.userId, cloud.keyring);
    useApp.setState((d) => {
      if (d.cloud) d.cloud.kitCreatedAt = kit.createdAt;
    });
    return ok({ words: kit.words, qr: kit.qr });
  } catch (e) {
    return fail(e);
  }
}

/** Opens the account with the kit. 'older': the kit predates the newest key; a family member must still approve. */
export async function restoreWithKit(entropy: Uint8Array): Promise<Result<'ready' | 'older'>> {
  try {
    await initCrypto();
    const cloud = cloudOrThrow();
    const result = await openWithKit(api(), cloud.userId, entropy, cloud.keyring);
    useApp.setState((d) => {
      if (!d.cloud) return;
      d.cloud.keyring = result.keyring;
      d.cloud.currentVersion = result.currentVersion;
      d.cloud.pendingApproval = undefined;
      // The kit just used is the account's kit: without this the device offered to make one, and
      // making it would have cancelled the printed page in the almari.
      if (result.status === 'ready') d.cloud.kitCreatedAt = result.kitCreatedAt ?? undefined;
      // Pull everything again: records locked to older keys can open now.
      for (const sync of Object.values(d.cloud.sync)) sync.cursor = 0;
    });
    if (result.status === 'ready') await syncNow();
    return ok(result.status);
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- letting this device in

export async function beginApproval(): Promise<Result> {
  try {
    await initCrypto();
    const s = useApp.getState();
    const cloud = cloudOrThrow();
    const pending = await requestApproval(api(), s.device.deviceId, deviceName(), cloud.currentVersion);
    useApp.setState((d) => {
      if (d.cloud) d.cloud.pendingApproval = pending;
    });
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

export async function pollApproval(): Promise<ApprovalCheck | null> {
  const cloud = useApp.getState().cloud;
  const asked = cloud?.pendingApproval;
  if (!cloud || !asked) return null;
  await initCrypto();
  const result = await checkApproval(api(), cloud.userId, asked, cloud.keyring);
  if (result.status === 'ready') {
    useApp.setState((d) => {
      if (!d.cloud) return;
      d.cloud.keyring = result.keyring;
      d.cloud.currentVersion = result.currentVersion;
      d.cloud.kitCreatedAt = result.kitCreatedAt ?? undefined;
      d.cloud.pendingApproval = undefined;
      for (const sync of Object.values(d.cloud.sync)) sync.cursor = 0;
    });
    // The family comes down in the background: the person is told they are in straight away, and
    // the setup screen moves on once this device knows its families (runtime's membershipsAt).
    void syncNow();
  } else if (result.status !== 'waiting') {
    useApp.setState((d) => {
      // Cancelled and asked again meanwhile: this answer is to the old request.
      if (d.cloud?.pendingApproval?.requestId === asked.requestId) d.cloud.pendingApproval = undefined;
    });
  }
  return result;
}

/** What the waiting device says when its request is answered (nothing while it still waits). */
export function approvalMessage(result: ApprovalCheck | null): { text: string; tone: 'success' | 'warn' | 'info'; useKit?: boolean } | null {
  if (!result) return null;
  if (result.status === 'declined') return { text: 'The request was declined.', tone: 'warn' };
  if (result.status === 'expired') return { text: 'The request expired. Ask again.', tone: 'info' };
  if (result.status !== 'ready') return null;
  if (!result.byFamily) return { text: 'You are in. Welcome back.', tone: 'success' };
  // Let in by the family: the new key opens the family, but Only me items made before are locked
  // with the older key, which only the Recovery Kit holds now.
  return result.kitCreatedAt
    ? { text: 'You are in. Your Only me items from before open with your Recovery Kit.', tone: 'success', useKit: true }
    : { text: 'You are in. Only me items from before stay locked: they open only with a Recovery Kit, and none was made.', tone: 'success' };
}

/** Starts fresh, or (re-test N37) says until when it waits while the account's other devices can stop it. */
export async function startFreshAccount(): Promise<Result<{ waiting?: FreshStart }>> {
  try {
    await initCrypto();
    const cloud = cloudOrThrow();
    const result = await startFresh(api(), cloud.userId, { id: useApp.getState().device.deviceId, name: deviceName() });
    if (result.status === 'waiting') return ok({ waiting: result.request });
    for (const id of Object.keys(cloud.memberships)) useApp.getState().forgetFamily(id);
    useApp.setState((d) => {
      if (!d.cloud) return;
      d.cloud.keyring = result.keyring;
      d.cloud.currentVersion = result.currentVersion;
      d.cloud.pendingApproval = undefined;
      d.cloud.kitCreatedAt = undefined;
      // Starting fresh left every family: none is known, and that is now certain.
      d.cloud.membershipsAt = Date.now();
    });
    return ok({});
  } catch (e) {
    return fail(e);
  }
}

/** Another device asked to start fresh: stopping it keeps this account's keys and families (re-test N37). */
export async function stopFreshStart(): Promise<Result<boolean>> {
  try {
    return ok(await api().stopFreshStart());
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- approving and removing others' devices

/** Who a device or request belongs to, as this family calls them. */
export function personName(userId: string): string {
  const s = useApp.getState();
  if (userId === s.cloud?.userId) return 'You';
  for (const [familyId, sync] of Object.entries(s.cloud?.sync ?? {})) {
    const memberId = Object.entries(sync.members).find(([, u]) => u === userId)?.[0];
    const family = s.families[familyId];
    if (memberId && family) return displayName(findMember(family, memberId));
  }
  return 'Someone in your family';
}

export async function approveDevice(request: DeviceRequest): Promise<Result> {
  try {
    await initCrypto();
    await syncMemberships().catch(() => undefined); // the newest family keys
    const cloud = cloudOrThrow();
    const shared = Object.entries(cloud.sync)
      .filter(([, sync]) => Object.values(sync.members).includes(request.user_id))
      .map(([familyId]) => ({ familyId, current: appReplica.currentFamilyKey(familyId) }))
      .filter((x): x is { familyId: string; current: { version: number; key: Uint8Array } } => !!x.current)
      .map((x) => ({ familyId: x.familyId, keyVersion: x.current.version, key: x.current.key }));
    await approveRequest(api(), { userId: cloud.userId, keyring: cloud.keyring }, request, shared);
    toast(request.user_id === cloud.userId ? 'Approved. Your new device is setting up.' : `Approved. ${personName(request.user_id)}’s new device is setting up.`, { tone: 'success' });
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

export async function declineDevice(request: DeviceRequest): Promise<Result> {
  try {
    await api().declineRequest(request.id);
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

export async function listDevices(): Promise<(DeviceRow & { owner: string; thisDevice: boolean })[]> {
  const s = useApp.getState();
  // No account on this device: nothing to ask the server (and no call it would refuse).
  if (!s.cloud) return [];
  const rows = await api().devices();
  return rows.map((d) => ({ ...d, owner: personName(d.user_id), thisDevice: d.id === s.device.deviceId }));
}

export async function removeDevice(deviceId: string): Promise<Result> {
  try {
    await api().revokeDevice(deviceId);
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- where the papers are kept

export type StorageChoice = 'both' | 'cloud' | 'local';

export function storageOf(familyId: ID): StorageChoice {
  const s = useApp.getState();
  if (s.families[familyId]?.storage === 'local') return 'local';
  return s.device.cloudOnly?.[familyId] ? 'cloud' : 'both';
}

/** Can this family become phone-only? Only when nobody else is signed in to it. */
export function canKeepOnPhoneOnly(familyId: ID): { ok: true } | { ok: false; reason: string } {
  const s = useApp.getState();
  const family = s.families[familyId];
  if (!family) return { ok: false, reason: 'No family open' };
  if (family.storage === 'local') return { ok: true };
  const others = Object.values(s.cloud?.sync[familyId]?.members ?? {}).filter((u) => u !== s.cloud?.userId).length;
  if (others > 0) return { ok: false, reason: `Others in ${family.name} use its cloud copy on their phones, so it cannot be kept on this phone only. Start a separate family for papers you want only here.` };
  return { ok: true };
}

/** Both (a copy here and in the cloud) or cloud only (nothing kept here). */
export async function setCloudOnly(familyId: ID, on: boolean): Promise<Result> {
  try {
    if (!useApp.getState().cloud?.memberships[familyId]) return fail('This family is not in the cloud');
    if (on) await syncNow(); // send anything waiting before the copies go
    useApp.getState().setCloudOnly(familyId, on);
    if (on) {
      const { sweepLocalCopies } = await import('./runtime');
      await sweepLocalCopies(familyId);
    } else {
      void syncNow(); // brings the files down again
    }
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

/** Moves a family off the server: everything is brought to this phone first, then deleted from the server. */
export async function keepOnThisPhoneOnly(familyId: ID): Promise<Result> {
  const allowed = canKeepOnPhoneOnly(familyId);
  if (!allowed.ok) return fail(allowed.reason);
  try {
    await initCrypto();
    const s0 = useApp.getState();
    const memberId = s0.cloud?.memberships[familyId]?.memberId;
    if (!memberId) return fail('This family is not in the cloud');
    await syncNow();
    // Every file must be on this phone before the cloud copy goes.
    const { cipherStore } = await import('@/store/files');
    for (const doc of useApp.getState().families[familyId]?.documents ?? []) {
      for (const f of doc.files) {
        if (!f.key || (await cipherStore.has(f.id))) continue;
        const bytes = await api().downloadFile(familyId, f.id);
        if (!bytes) return fail(`${doc.title} could not be brought to this phone. Nothing was changed. Try again with internet.`);
        await cipherStore.write(f.id, bytes);
      }
    }
    const files = await api().listFiles(familyId);
    for (let i = 0; i < files.length; i += 500) await api().removeFiles(familyId, files.slice(i, i + 500));
    await api().leaveFamily(familyId); // the last member leaving deletes the family and all its records
    useApp.setState((d) => {
      const family = d.families[familyId];
      if (!family) return;
      family.storage = 'local';
      family.localViewerId = memberId;
      if (d.cloud) {
        delete d.cloud.memberships[familyId];
        delete d.cloud.familyKeys[familyId];
        delete d.cloud.sync[familyId];
      }
      if (d.device.cloudOnly) delete d.device.cloudOnly[familyId];
    });
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

/** Puts a phone-only family in the cloud: encrypted on this phone, then uploaded. */
export async function moveToCloud(familyId: ID): Promise<Result> {
  try {
    await initCrypto();
    const s0 = useApp.getState();
    const family = s0.families[familyId];
    const cloud = s0.cloud;
    if (!family || family.storage !== 'local' || !family.localViewerId) return fail('This family is already in the cloud');
    if (!cloud || !deviceReady()) return fail('Create an account or sign in first');
    if (!canJoinAnotherFamily({ familyIds: Object.keys(cloud.memberships) })) return fail('You can be in up to 3 families in the cloud. Leave one first.');
    const memberId = family.localViewerId;
    const familyKey = randomKey();
    await api().createFamily(familyId, memberId, seal(familyKey, myPublicKey()));
    useApp.setState((d) => {
      const f = d.families[familyId];
      if (!f || !d.cloud) return;
      d.cloud.memberships[familyId] = { memberId };
      d.cloud.familyKeys[familyId] = { '1': toB64(familyKey) };
      d.cloud.sync[familyId] = emptySync();
      delete f.storage;
      delete f.localViewerId;
      const me = f.members.find((m) => m.id === memberId);
      if (me) {
        me.kind = 'account';
        me.accountId = d.cloud.userId;
        me.email = d.cloud.email;
        me.status = 'active';
      }
    });
    queueChanges(appReplica, familyId, allRecords(useApp.getState().families[familyId]));
    await syncNow();
    return ok(undefined);
  } catch (e) {
    return fail(e);
  }
}

