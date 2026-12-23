/**
 * Links that open the app on a phone.
 *
 * - An invite link (https://almari.blackmonkey.in/join/<id>#<secret>, once
 *   Android App Links are verified): the router drops what follows the #, so
 *   the secret is kept for the join screen here.
 * - Google's return to almari://auth/callback while the sign-in call is still
 *   waiting for it: that call finishes the sign-in itself, and opening the
 *   callback screen too would use the same one-time code twice.
 * - A link that was followed before: Android starts Almari with it again each
 *   time it has taken Almari down, long after the invite was accepted. Only an
 *   invite that still waits for an answer is opened once more.
 */
import { linkFollowed } from '@/lib/opening-link';
import { pendingInviteRestored, useUi } from '@/store/ui-store';
import { googleSignInPending } from '@/sync/oauth-flag';

const INVITE = /\/join\/([A-Za-z0-9-]+)#([A-Za-z0-9_-]{40,})/;

/** An invite opened earlier: its page again as long as nobody has answered it, or else Home. */
async function inviteAgain(id: string): Promise<string> {
  await pendingInviteRestored;
  return useUi.getState().pendingInvite?.id === id ? `/join/${id}` : '/';
}

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): Promise<string> | string | null {
  try {
    const before = linkFollowed();
    if (googleSignInPending() && /auth\/callback/.test(path)) return initial ? '/' : null;
    const invite = INVITE.exec(path);
    if (initial && before) return invite ? inviteAgain(invite[1]) : '/';
    if (invite) {
      useUi.getState().setPendingInvite({ id: invite[1], secret: invite[2] });
      return `/join/${invite[1]}`;
    }
    return path;
  } catch {
    return path;
  }
}
