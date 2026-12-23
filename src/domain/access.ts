/**
 * Who can see what. One rule for documents, logins, bank accounts, cards and
 * notes, so privacy can never drift between them.
 *
 * 1. Deleted items are hidden (they live in Recently deleted).
 * 2. "Only me" items are visible only to the member who saved them.
 * 3. Common items (no owner) are visible to everyone.
 * 4. What belongs to someone who is not in Almari themselves (a child, an elder), or not yet
 *    (invited, not joined), is visible to the whole family, who keep it for them.
 * 5. Otherwise, personal items follow the family setting: shared with everyone,
 *    or visible only to their owner.
 */
import { graphemes, hasLetter } from './graphemes';
import type { Family, ID, Member, Ownable } from './types';

export function findMember(family: Family, id: ID | undefined): Member | undefined {
  return id ? family.members.find((m) => m.id === id) : undefined;
}

/**
 * Someone invited who has not joined is no different from a profile: nobody but the family can open
 * their papers. They used to be hidden at once in a family that keeps personal papers private, so from
 * the moment Dadi's profile was claimed until she joined, nobody at all could see them (23 Dec 2026).
 */
const keptByFamily = (owner: Member) => owner.kind === 'profile' || owner.status === 'invited';

export function canSee(family: Family, viewerId: ID, item: Ownable): boolean {
  if (item.deletedAt) return false;
  if (item.onlyMe) return item.createdBy === viewerId;
  if (!item.ownerId) return true;
  if (item.ownerId === viewerId) return true;
  const owner = findMember(family, item.ownerId);
  if (!owner) return true; // orphaned items stay visible rather than vanish
  if (keptByFamily(owner)) return true;
  return family.personalSharing === 'family';
}

/**
 * Seen by everyone in the family, and still so when someone invited joins: not "Only me", and not a
 * personal item that the family setting keeps to its owner. Anything else must not be named where the
 * whole family reads, such as Activity or the profile: what is written there stays.
 */
export function seenByWholeFamily(family: Family, item: Pick<Ownable, 'ownerId' | 'onlyMe'>): boolean {
  if (item.onlyMe) return false;
  if (!item.ownerId) return true;
  const owner = findMember(family, item.ownerId);
  if (!owner || owner.kind === 'profile') return true;
  return family.personalSharing === 'family';
}

export function visibleTo<T extends Ownable>(family: Family, viewerId: ID, items: readonly T[]): T[] {
  return items.filter((item) => canSee(family, viewerId, item));
}

/** Who may edit or delete: anyone who can see it (there is no admin). */
export const canEdit = canSee;

/** Who finds it in Recently deleted and can bring it back: whoever could see it before it was deleted. */
export function canRestore(family: Family, viewerId: ID, item: Ownable): boolean {
  return canSee(family, viewerId, { ...item, deletedAt: undefined });
}

/** Seen by someone who neither saved nor owns it, so by the whole family (deleted or not). */
export function seenByOthers(family: Family, item: Ownable): boolean {
  return canRestore(family, '', item);
}

/**
 * The member whose own items the viewer cannot see: another adult who has joined, in a family that
 * keeps personal papers private. What is saved for them is theirs alone from then on, and what they
 * already have is not known here, so it must not be called missing (23 Dec 2026).
 */
export function keepsToThemselves(family: Family, viewerId: ID, memberId: ID | undefined): Member | undefined {
  const member = findMember(family, memberId);
  const theirs = { ownerId: memberId, onlyMe: false } as Ownable;
  return member && !canSee(family, viewerId, theirs) ? member : undefined;
}

/** Someone invited, in a family that keeps personal papers private: the family keeps their papers until they join, then only they see them. */
export function theirsOnceJoined(family: Family, memberId: ID | undefined): Member | undefined {
  const member = findMember(family, memberId);
  return member?.status === 'invited' && family.personalSharing === 'private' ? member : undefined;
}

/** Account members who have joined and are alive: the people who open the app. */
export function activeAccountMembers(family: Family): Member[] {
  return family.members.filter((m) => m.kind === 'account' && m.status === 'active');
}

/** Members shown in the family row, memorial members last. */
export function familyRow(family: Family): Member[] {
  const order = (m: Member) => (m.status === 'memorial' ? 2 : m.isPet ? 1 : 0);
  return [...family.members].sort((a, b) => order(a) - order(b));
}

/** Display name for a member as the viewer calls them. */
export function displayName(member: Member | undefined): string {
  if (!member) return 'Someone';
  return member.relation?.trim() || firstName(member.fullName);
}

/**
 * A name typed all in small letters gets its capitals ("meera iyer" becomes "Meera Iyer",
 * re-test N23). A name with any capital typed is kept as it is: the person chose it ("McDonald",
 * "d'Souza"), and can always change it. Names in Indian scripts have no capitals: kept as they are.
 */
export function tidyName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!/\p{Ll}/u.test(trimmed) || /\p{Lu}/u.test(trimmed)) return trimmed;
  return trimmed
    .replace(/(^|[\s\-.(])(\p{Ll})/gu, (_, before: string, letter: string) => before + letter.toLocaleUpperCase('en-IN'))
    // After an apostrophe only inside a name ("o'brien"), never a possessive ("papa's").
    .replace(/(\p{L}['’])(\p{Ll})(?=\p{L})/gu, (_, before: string, letter: string) => before + letter.toLocaleUpperCase('en-IN'));
}

export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? fullName;
}

export function initials(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  // Words without letters ("Bruno 🐕") are left out; a name of only emoji shows its first.
  const parts = words.filter(hasLetter);
  if (parts.length === 0) return words.length ? graphemes(words[0])[0] : '?';
  const first = (word: string) => graphemes(word)[0] ?? '';
  if (parts.length === 1) return graphemes(parts[0]).slice(0, 2).join('').toUpperCase();
  return (first(parts[0]) + first(parts[parts.length - 1])).toUpperCase();
}

/**
 * A family as a list shows it. Its name is inside its locked papers, so a family this device has
 * no key for yet has none: it showed as a blank row with "0 members" (18 Dec 2026).
 */
export function familyListRow(family: Family): { title: string; subtitle: string } {
  const where = family.storage === 'local' ? ' · on this phone only' : '';
  if (!family.name && family.members.length === 0) return { title: 'Not opened on this device', subtitle: `Its key is not here yet${where}` };
  const n = family.members.length;
  return { title: family.name || 'Your family', subtitle: `${n} ${n === 1 ? 'member' : 'members'}${where}` };
}
