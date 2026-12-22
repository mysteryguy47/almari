/**
 * Erasing a family's stored files. The server lets any member remove any of them, so this is the one
 * place in the app that erases a whole family's, and it first asks the server who is in the family.
 * What this device remembers is no answer: it may be old, and for a family still waiting for its key
 * it knows no members at all. Deleting an account in that state erased the files of everyone else in
 * the family (22 Dec 2026).
 */
import { CloudError, type CloudApi } from './api';

type DoorApi = Pick<CloudApi, 'familyMembers' | 'familyInvites' | 'revokeInvite'>;
type FilesApi = DoorApi & Pick<CloudApi, 'listFiles' | 'removeFiles'>;

/** Is this account the only one in the family, by the server's word now? */
export async function aloneIn(api: Pick<CloudApi, 'familyMembers'>, userId: string, familyId: string): Promise<boolean> {
  const rows = await api.familyMembers(familyId);
  return rows.length > 0 && rows.every((r) => r.user_id === userId);
}

/**
 * Alone in the family, and nobody can come in any more: its open invites are cancelled first. Asked
 * before the last one in a family deletes it, or keeps it on their phone only. Someone who joined
 * just then would find a family without its files, or keep papers its owner believed gone.
 * `cancelled` hears of each invite that stopped, for whoever still shows its link.
 */
export async function aloneForGood(api: DoorApi, userId: string, familyId: string, cancelled?: (inviteId: string) => void): Promise<boolean> {
  if (!(await aloneIn(api, userId, familyId))) return false;
  const open = (await api.familyInvites(familyId)).filter((i) => !i.accepted_at && !i.revoked_at);
  if (open.length === 0) return true;
  for (const invite of open) {
    await api.revokeInvite(invite.id);
    cancelled?.(invite.id);
  }
  return aloneIn(api, userId, familyId); // one of them may have been used a moment before
}

/** Erases the stored files of a family only this account is in, and leaves any other family's alone. Says whether it was alone. */
export async function eraseFilesIfAlone(api: FilesApi, userId: string, familyId: string): Promise<boolean> {
  if (!(await aloneForGood(api, userId, familyId))) return false;
  let before: string | undefined;
  // The server lists at most 1,000 at a time: again, until none is left.
  for (;;) {
    const files = await api.listFiles(familyId);
    if (files.length === 0) return true;
    // A removal the server refuses comes back without an error, and the same file is first again.
    if (files[0] === before) throw new CloudError('Some files could not be removed from the server. Try again.');
    before = files[0];
    for (let i = 0; i < files.length; i += 500) await api.removeFiles(familyId, files.slice(i, i + 500));
  }
}

/** Gives up this account's place in a family, which ends a family nobody else is in: its files go first. */
export async function giveUpPlace(api: FilesApi & Pick<CloudApi, 'leaveFamily'>, userId: string, familyId: string): Promise<void> {
  await eraseFilesIfAlone(api, userId, familyId);
  await api.leaveFamily(familyId);
}
