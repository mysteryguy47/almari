/**
 * Family-level rules: how many families a person can join, the no-boss
 * safeguards for removing someone, sign-in lockouts, readiness, and the
 * small helpers that keep a profile's ID numbers and its documents in step.
 */
import { activeAccountMembers, canSee, findMember, keepsToThemselves, seenByOthers } from './access';
import { ageFrom, parseDob } from './dates';
import { graphemes, hasLetter } from './graphemes';
import { getTemplate, TEMPLATES } from './templates';
import { compactUpper, digitsOnly, formatAadhaar } from './validation';
import { ID_KINDS, type Account, type Family, type ID, type IdKind, type Member } from './types';

// ---------------------------------------------------------------- families per person

export const MAX_FAMILIES_PER_PERSON = 3;
export const MAX_MEMBERS = 20;

export function canJoinAnotherFamily(account: Pick<Account, 'familyIds'>): boolean {
  return account.familyIds.length < MAX_FAMILIES_PER_PERSON;
}

/** An initial, not a name: "R", "R.", "K.S.", "KS" (a father's or village initial, common in the south). */
const isInitial = (word: string) => /^(?:\p{L}\.?)$|^(?:\p{L}\.){1,3}\p{L}?$|^\p{Lu}{2}$/u.test(word);

/**
 * The last real name in a full name, for naming the family: initials ("Lakshmi R")
 * and words without letters ("Bruno 🐕") are passed over.
 */
export function surnameOf(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(hasLetter);
  const names = words.filter((w) => !isInitial(w));
  const last = names[names.length - 1] ?? words[words.length - 1] ?? '';
  const [head, ...rest] = graphemes(last);
  return head ? head.toUpperCase() + rest.join('') : '';
}

/** The word for "family" in each Indian script, so a surname written in it is not given an English "'s". */
const FAMILY_WORD: [RegExp, string][] = [
  [/[\u0900-\u097F]/, 'परिवार'],
  [/[\u0980-\u09FF]/, 'পরিবার'],
  [/[\u0A00-\u0A7F]/, 'ਪਰਿਵਾਰ'],
  [/[\u0A80-\u0AFF]/, 'પરિવાર'],
  [/[\u0B00-\u0B7F]/, 'ପରିବାର'],
  [/[\u0B80-\u0BFF]/, 'குடும்பம்'],
  [/[\u0C00-\u0C7F]/, 'కుటుంబం'],
  [/[\u0C80-\u0CFF]/, 'ಕುಟುಂಬ'],
  [/[\u0D00-\u0D7F]/, 'കുടുംബം'],
];

/** "Khurana's", "Khurana Parivaar", "Khurana Family"; "अय्यर परिवार", "अय्यर Family". */
export function familyNameSuggestions(fullName: string): string[] {
  const surname = surnameOf(fullName);
  if (!surname) return [];
  const own = FAMILY_WORD.find(([script]) => script.test(surname))?.[1];
  if (own) return [`${surname} ${own}`, `${surname} Family`];
  if (!/\p{Script=Latin}/u.test(surname)) return [`${surname} Family`];
  const possessive = surname.endsWith('s') ? `${surname}'` : `${surname}'s`;
  return [possessive, `${surname} Parivaar`, `${surname} Family`];
}

/**
 * The nameplate's "Est." year, only when the family chose one. It never falls back to
 * someone's birth year: the nameplate is on the home screen, in view of anyone holding the phone.
 */
export function establishedYear(family: Family): number | undefined {
  return family.establishedYear || undefined;
}

/** The earliest birth year among the family's people (not pets): offered as a suggestion only. */
export function eldestBirthYear(family: Family): number | undefined {
  const years = family.members
    .filter((m) => !m.isPet)
    .map((m) => parseDob(m.dob)?.year)
    .filter((y): y is number => typeof y === 'number');
  return years.length ? Math.min(...years) : undefined;
}

// ---------------------------------------------------------------- removing someone, with no admin

export type RemovalCheck =
  | { ok: true; needsApproval: boolean }
  | { ok: false; reason: string };

/**
 * Removing an account member needs a second member to approve. In a family
 * of two active members nobody can remove the other; either can leave.
 * Profile-only members can be removed by anyone (with the usual 30-day undo). So can someone invited
 * who never joined (in a small family they stayed for good, 22 Dec 2026), and someone the server no
 * longer has in the family (`accountGone`): neither can open the family, leave it, or object. Nobody
 * else is signed in to a family kept on this phone only.
 */
export function checkRemoval(family: Family, requesterId: ID, memberId: ID, accountGone = false): RemovalCheck {
  if (requesterId === memberId) return { ok: false, reason: 'To remove yourself, choose Leave this family' };
  const target = findMember(family, memberId);
  if (!target) return { ok: false, reason: 'This member is no longer in the family' };
  if (target.kind === 'profile' || target.status === 'invited' || accountGone || family.storage === 'local') return { ok: true, needsApproval: false };
  if (activeAccountMembers(family).length <= 2) {
    return { ok: false, reason: 'In a family of two, either of you can leave, but neither can remove the other' };
  }
  return { ok: true, needsApproval: true };
}

/**
 * A member card the server no longer has anyone for: the account was deleted from a device this
 * family had not opened on, or by us when asked by email, or the person left or was removed and
 * their card has not followed yet. In a family of two such a card could never be removed (22 Dec
 * 2026). `members` is the server's list, by member id.
 */
export function isAccountGone(member: Pick<Member, 'id' | 'kind' | 'status'> | undefined, members: Record<ID, string> | undefined): boolean {
  if (member?.kind !== 'account' || member.status !== 'active') return false;
  return !!members && Object.keys(members).length > 0 && !members[member.id];
}

/** A pending removal may be approved by anyone except the requester and the person being removed. */
export function canApproveRemoval(family: Family, approverId: ID, memberId: ID): boolean {
  const request = family.removalRequests.find((r) => r.memberId === memberId);
  if (!request) return false;
  if (approverId === request.requestedBy || approverId === memberId) return false;
  return activeAccountMembers(family).some((m) => m.id === approverId);
}

/**
 * A pending removal may be cancelled by anyone in the family except the person it is about: they
 * could otherwise undo every request to remove them (19 Dec 2026). The server checks the same.
 */
export function canCancelRemoval(family: Family, viewerId: ID, memberId: ID): boolean {
  if (viewerId === memberId || !family.removalRequests.some((r) => r.memberId === memberId)) return false;
  return activeAccountMembers(family).some((m) => m.id === viewerId);
}

// ---------------------------------------------------------------- wrong PINs and passwords

/** Wrong app PINs allowed before the PIN pad starts to wait. */
export const MAX_ATTEMPTS = 5;

export function attemptsLeft(failures: number): number {
  return Math.max(0, MAX_ATTEMPTS - failures);
}

// The most used 4-digit PINs that no rule below catches (from published PIN studies).
const COMMON_PINS = new Set(['1004', '2000', '2001', '6969', '1010', '1230', '0007', '5683', '1984', '1994', '2580', '0852', '1478', '3698', '1590', '2468', '1357', '1379', '9731', '0101', '0202', '1101', '1001', '0110', '7410', '0147', '3690', '0963', '1470', '0741', '9630', '0369', '1236', '7896', '1793', '1397']);

/** A run up or down the digits, wrapping round: 1234, 7890, 4321, 0987. */
function isRun(pin: string): boolean {
  const steps = [1, 2, 3].map((i) => (Number(pin[i]) - Number(pin[i - 1]) + 10) % 10);
  return steps.every((s) => s === 1) || steps.every((s) => s === 9);
}

/**
 * Whether a new app PIN is too easy to guess: a common PIN, one digit or a
 * pattern (1111, 1212, 1122, 1221, 1234, 9876, keypad lines), a year someone
 * might try (1940 to 2039), or built from a family member's birth date or the
 * end of their mobile number. Returns the reason, or undefined when it is fine.
 */
export function weakPinReason(pin: string, people: { dob?: string; phone?: string }[] = []): string | undefined {
  if (!/^\d{4}$/.test(pin)) return 'Use 4 digits';
  const [a, b, c, d] = pin;
  if (a === b && b === c && c === d) return 'Too easy to guess. Try a less obvious PIN.';
  if (isRun(pin) || COMMON_PINS.has(pin)) return 'Too easy to guess. Try a less obvious PIN.';
  if ((a === c && b === d) || (a === b && c === d) || (a === d && b === c)) return 'Too easy to guess. Try a less obvious PIN.';
  const year = Number(pin);
  if (year >= 1940 && year <= 2039) return 'This looks like a year, which is easy to guess. Try another PIN.';
  for (const person of people) {
    const [y, m, day] = (person.dob ?? '').split('-');
    const fromDate = [y, m && day ? `${day}${m}` : '', m && day ? `${m}${day}` : '', m && y ? `${m}${y.slice(2)}` : '', day && y ? `${day}${y.slice(2)}` : ''];
    if (fromDate.some((p) => p && p.length === 4 && p === pin)) return 'This comes from a birth date in the family, which is easy to guess. Try another PIN.';
    const digits = (person.phone ?? '').replace(/\D/g, '');
    if (digits.length >= 8 && digits.endsWith(pin)) return 'This is the end of a mobile number in the family. Try another PIN.';
  }
  return undefined;
}

/**
 * How long the PIN pad waits after this many wrong PINs in a row: nothing for
 * the first four, then 30 seconds, then 5 minutes, then an hour for every
 * wrong PIN after that. Guessing 10,000 PINs this way takes over a year, and
 * nobody is ever locked out for good, so a grandchild playing with the phone
 * only causes a wait. The count is kept until the right PIN (or a reset), so
 * restarting the app or a lock-out never starts it again.
 */
export function pinWaitMs(failures: number): number {
  if (failures < MAX_ATTEMPTS) return 0;
  if (failures === MAX_ATTEMPTS) return 30_000;
  if (failures === MAX_ATTEMPTS + 1) return 5 * 60_000;
  return 60 * 60_000;
}

/** After a wrong app PIN: the new count, and when the next try is allowed (0: at once). Nothing is wiped. */
export function afterWrongPin(failures: number, now: number): { failures: number; waitUntil: number } {
  const next = failures + 1;
  const wait = pinWaitMs(next);
  return { failures: next, waitUntil: wait ? now + wait : 0 };
}

/**
 * Milliseconds until the next PIN try, from an end time on the ordinary clock. Only for a wait
 * saved by an older version; new waits are PinWait. A clock set back can make the saved time
 * look far ahead; the wait never runs longer than its own length.
 */
export function pinWaitLeft(failures: number, waitUntil: number | undefined, now: number): number {
  if (!waitUntil) return 0;
  return Math.max(0, Math.min(waitUntil - now, pinWaitMs(failures)));
}

/**
 * A PIN wait kept as the time still left at a reading of a steady clock (re-test N10): moving the
 * date and time forward used to end it at once. Only time that clock saw pass counts.
 */
export interface PinWait {
  left: number;
  at: number;
  clock: string;
}

/** The wait that starts after this many wrong PINs, or none. */
export function startPinWait(failures: number, reading: { clock: string; now: number }): PinWait | undefined {
  const ms = pinWaitMs(failures);
  return ms ? { left: ms, at: reading.now, clock: reading.clock } : undefined;
}

/**
 * Milliseconds still to wait. Read on another clock (another web page), no time has passed yet.
 * A phone's boot clock that went back has restarted: at least the time since then has passed.
 * Never longer than the wait's own length.
 */
export function pinWaitRemaining(failures: number, wait: PinWait | undefined, reading: { clock: string; now: number }): number {
  if (!wait) return 0;
  let passed = 0;
  if (wait.clock === reading.clock) passed = reading.now >= wait.at ? reading.now - wait.at : reading.clock === 'boot' ? reading.now : 0;
  return Math.max(0, Math.min(wait.left - passed, pinWaitMs(failures)));
}

/** The same wait, read again on this clock: what is left now, counted from now. */
export function carryPinWait(failures: number, wait: PinWait | undefined, reading: { clock: string; now: number }): PinWait | undefined {
  const left = pinWaitRemaining(failures, wait, reading);
  return left > 0 ? { left, at: reading.now, clock: reading.clock } : undefined;
}

// ---------------------------------------------------------------- profile numbers

export interface KnownId {
  value: string;
  /** From a paper that nobody else in the family can see. */
  onlyYou: boolean;
}

/**
 * A person's ID numbers as the viewer may know them: from the profile, which the whole family reads,
 * or else from a paper of theirs that the viewer can see. A private paper's number is never on the
 * profile, so in a family that keeps personal papers private your own page said "Not saved yet: PAN"
 * right above your PAN card, and the ID sheet left it out (23 Dec 2026).
 */
export function idNumbers(family: Family, viewerId: ID, member: Member): Partial<Record<IdKind, KnownId>> {
  const known: Partial<Record<IdKind, KnownId>> = {};
  for (const kind of ID_KINDS) {
    const value = member.ids[kind];
    if (value) known[kind] = { value, onlyYou: false };
  }
  const papers = family.documents.filter((d) => d.ownerId === member.id && d.number && canSee(family, viewerId, d));
  for (const d of papers.sort((a, b) => b.updatedAt - a.updatedAt)) {
    const kind = getTemplate(d.templateId).profileId;
    if (kind && d.number) known[kind] ??= { value: d.number, onlyYou: !seenByOthers(family, d) };
  }
  return known;
}

export function normaliseIdNumber(kind: IdKind, value: string): string {
  if (kind === 'aadhaar') return formatAadhaar(digitsOnly(value));
  return compactUpper(value);
}

// ---------------------------------------------------------------- e-Aadhaar password

/**
 * The widely published e-Aadhaar PDF password pattern: the first four letters
 * of the name in capitals, then the year of birth ("RAJE1966"). Published by
 * banks and fintechs; UIDAI's own page was not checked, so the app offers it
 * as a guess, never as fact.
 */
export function eAadhaarPasswordGuess(fullName: string, dob: string | undefined): { guess: string; certain: boolean } | null {
  const year = parseDob(dob)?.year;
  const letters = fullName.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!year || letters.length === 0) return null;
  return { guess: `${letters.slice(0, 4)}${year}`, certain: letters.length >= 4 };
}

// ---------------------------------------------------------------- readiness check

export interface Essential {
  key: string;
  label: string;
  templateId: string;
  memberId?: ID;
  done: boolean;
  /** The viewer cannot see this member's personal papers. */
  hidden?: boolean;
}

function hasDoc(family: Family, viewerId: ID, templateIds: string[], ownerId?: ID): 'yes' | 'no' | 'hidden' {
  const docs = family.documents.filter(
    (d) => !d.deletedAt && templateIds.includes(d.templateId) && (ownerId === undefined || d.ownerId === ownerId),
  );
  if (docs.some((d) => canSee(family, viewerId, d))) return 'yes';
  return keepsToThemselves(family, viewerId, ownerId) ? 'hidden' : 'no';
}

function essentialsForMember(member: Member): { templateId: string; label: string }[] {
  const list = [
    { templateId: 'aadhaar', label: 'Aadhaar' },
    { templateId: 'passport-photo', label: 'Passport-size photo' },
  ];
  const age = ageFrom(member.dob)?.years;
  const adult = age === undefined ? member.kind === 'account' : age >= 18;
  if (adult) {
    list.push({ templateId: 'pan', label: 'PAN card' });
    list.push({ templateId: 'signature', label: 'Signature' });
    list.push({ templateId: 'voter-id', label: 'Voter ID' });
  }
  return list;
}

/** "Sharma's: 9 of 14 essentials saved", with each gap per person. */
export function readiness(family: Family, viewerId: ID): { done: number; total: number; items: Essential[] } {
  const items: Essential[] = [];
  for (const member of family.members) {
    if (member.status === 'memorial' || member.isPet) continue;
    for (const e of essentialsForMember(member)) {
      const state = hasDoc(family, viewerId, [e.templateId], member.id);
      items.push({
        key: `${member.id}:${e.templateId}`, label: e.label, templateId: e.templateId, memberId: member.id,
        done: state === 'yes', hidden: state === 'hidden',
      });
    }
  }
  const healthTemplates = ['family-floater', 'health-insurance-card'];
  const healthDone = family.documents.some(
    (d) => !d.deletedAt && healthTemplates.includes(d.templateId) && canSee(family, viewerId, d),
  );
  items.push({ key: 'family:health', label: 'Health insurance', templateId: 'family-floater', done: healthDone });

  const counted = items.filter((i) => !i.hidden);
  return { done: counted.filter((i) => i.done).length, total: counted.length, items };
}

/** Templates with a profile number, for the person page's "numbers first" block. */
export const PROFILE_TEMPLATES = TEMPLATES.filter((t) => t.profileId);

/** How long a deleted item stays in Recently deleted before it is gone for good, on every device and the server. */
export const RECENTLY_DELETED_DAYS = 30;
