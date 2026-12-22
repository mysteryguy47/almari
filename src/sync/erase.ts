/**
 * Erasing a family's stored files. The server lets any member remove any of them, so this is the one
 * place in the app that erases a whole family's, and it first asks the server who is in the family.
 * What this device remembers is no answer: it may be old, and for a family still waiting for its key
 * it knows no members at all. Deleting an account in that state erased the files of everyone else in
 * the family (22 Dec 2026).
 */
import { CloudError, type CloudApi } from './api';

type FilesApi = Pick<CloudApi, 'familyMembers' | 'listFiles' | 'removeFiles'>;

/** Is this account the only one in the family, by the server's word now? */
export async function aloneIn(api: Pick<CloudApi, 'familyMembers'>, userId: string, familyId: string): Promise<boolean> {
  const rows = await api.familyMembers(familyId);
  return rows.length > 0 && rows.every((r) => r.user_id === userId);
}

/** Erases the stored files of a family only this account is in, and leaves any other family's alone. Says whether it was alone. */
export async function eraseFilesIfAlone(api: FilesApi, userId: string, familyId: string): Promise<boolean> {
  if (!(await aloneIn(api, userId, familyId))) return false;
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

/**
 * Tells the server about families this person is already out of on this device: the files first if
 * nobody else is in one, then their place, which ends a family with nobody left. `listed` is where
 * the server still has them; a family missing there was told before and only the answer was lost.
 * Says which ones the server knows about now. The others wait for the next sync, and stop nothing.
 */
export async function tellServer(api: FilesApi & Pick<CloudApi, 'leaveFamily'>, userId: string, leaving: string[], listed: string[]): Promise<string[]> {
  const told: string[] = [];
  for (const id of leaving) {
    try {
      if (listed.includes(id)) {
        await eraseFilesIfAlone(api, userId, id);
        await api.leaveFamily(id);
      }
      told.push(id);
    } catch (e) {
      console.warn('Could not tell the server about a family that was left; the next sync tries again', e);
    }
  }
  return told;
}
