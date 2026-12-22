/**
 * What someone else in the family did that this person must hear about on Home. Both used to be
 * found only by looking (22 Dec 2026): the app said "everyone is told" when the setting for personal
 * papers changed, and nobody was; and the second member who must approve a removal was never shown it.
 */
import { displayName, findMember } from './access';
import { canApproveRemoval } from './family-rules';
import type { ActivityEntry, Family, ID, PersonalSharing } from './types';

/** The line Activity gets when "Who sees personal papers" changes. Every version of Almari wrote these words. */
export const SHARING_ACTIVITY: Record<PersonalSharing, string> = {
  private: 'made personal documents private: each person now sees only their own',
  family: 'shared personal documents with the whole family',
};

/** On a device that never noted the setting, a change by someone else is still told for this long. */
const TOLD_FOR_MS = 30 * 86_400_000;

export interface SharingNews {
  value: PersonalSharing;
  /** Who changed it; unknown while their Activity line has not arrived. */
  by?: string;
  at?: number;
}

function who(family: Family, entry: ActivityEntry): string | undefined {
  const member = findMember(family, entry.by);
  return member ? displayName(member) : entry.byName;
}

/** When this person joined, as far as Activity goes back. */
function joinedAt(family: Family, viewerId: ID): number {
  const entry = family.activity.find((a) => a.by === viewerId && a.kind === 'member' && a.text === 'joined the family');
  return entry?.at ?? findMember(family, viewerId)?.createdAt ?? 0;
}

/**
 * The setting for personal papers, against what this person last knew it to be on this device
 * (`known`): the news to tell, 'learn' to note it quietly, or null when nothing changed.
 *
 * Told until they say so, because a change to "Everyone sees everything" opens their own papers to
 * the family. Quietly noted when they changed it themselves, on another device. The change and its
 * Activity line arrive as two records, so a missing line never hides the news, only the name.
 */
export function sharingNews(family: Family, viewerId: ID, known: PersonalSharing | undefined, now: number = Date.now()): SharingNews | 'learn' | null {
  const value = family.personalSharing;
  if (known === value) return null;
  const latest = family.activity.find((a) => a.kind === 'privacy');
  const entry = latest?.text === SHARING_ACTIVITY[value] ? latest : undefined;
  if (entry?.by === viewerId) return 'learn';
  if (known === undefined && (!entry || entry.at < joinedAt(family, viewerId) || now - entry.at > TOLD_FOR_MS)) return 'learn';
  return { value, by: entry ? who(family, entry) : undefined, at: entry?.at };
}

export interface RemovalNews {
  memberId: ID;
  member: string;
  by: string;
}

/** Requests to remove someone that wait for this person's word: neither the asker nor the one it is about. */
export function removalsToApprove(family: Family, viewerId: ID): RemovalNews[] {
  return family.removalRequests
    .filter((r) => findMember(family, r.memberId) && canApproveRemoval(family, viewerId, r.memberId))
    .map((r) => ({ memberId: r.memberId, member: displayName(findMember(family, r.memberId)), by: displayName(findMember(family, r.requestedBy)) }));
}
