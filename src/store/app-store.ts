/**
 * The app's state: families, this device's settings and the signed-in
 * account's cloud state, saved on the device after every change (encrypted at
 * rest on the web). Every rule lives in src/domain; this file only applies
 * those rules and records what happened.
 *
 * Edits here are local. src/sync watches the families that belong to the
 * signed-in account and carries every change to the server, locked.
 * Sign-in, invites, leaving and removals talk to the server first, in
 * src/sync/actions.ts, then change the state here.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';

import { displayName, findMember, firstName, seenByWholeFamily, tidyName } from '@/domain/access';
import { SHARING_ACTIVITY } from '@/domain/family-news';
import {
  attemptsLeft, canApproveRemoval, canCancelRemoval, checkRemoval, MAX_ATTEMPTS, MAX_MEMBERS, normaliseIdNumber, pinWaitLeft, pinWaitRemaining, RECENTLY_DELETED_DAYS, startPinWait, type PinWait,
} from '@/domain/family-rules';
import { steadyNow, type ClockReading } from '@/lib/steady-clock';
import { buildSampleFamily, SAMPLE_FAMILY_ID, SAMPLE_VIEWER_ID } from '@/domain/sample';
import { getTemplate } from '@/domain/templates';
import type {
  ActivityKind, BankAccount, CardItem, Contact, DocItem, Family, FileRef, ID, IdKind, LoginItem, Member, Ownable,
  PersonalSharing, ReminderPrefs, SecureNote, Task, TextSizePref, ThemePref, Vehicle,
} from '@/domain/types';
import { MAIN_VERSION } from '@/domain/types';
import { docVersions, freshLabel, versionFiles } from '@/domain/versions';
import { normalisePlate } from '@/domain/vehicles';
import { normaliseEmail } from '@/domain/validation';
import type { CloudState } from '@/sync/types';

import { backupFileKey, initCrypto, normaliseKitWords, toB64 } from '@/lib/crypto';

import { removeFile } from './files';
import { kv } from './kv';
import * as vault from './vault';
import { startTab } from '@/lib/one-tab';

import { batchedStorage } from './persist-storage';
import { hashSecret, newId, newSalt } from './secrets';
import { pendingInviteRestored } from './ui-store';
import { formatDate, nextRepeatDue } from '@/domain/dates';

/** A label mid-sentence: "Self-attested copy" → "self-attested copy", but "PVC card" and "Attested by CA" keep their capitals. */
export function inSentence(label: string): string {
  return /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
}

/** "a self-attested copy", "an old copy". */
function withArticle(words: string): string {
  return `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`;
}

export { RECENTLY_DELETED_DAYS };

/**
 * device.pinHash on the web once the PIN locks the saved data (report H1, vault.web.ts):
 * there is no hash to keep, only the fact that a PIN is set.
 */
export const VAULT_PIN = 'vault';

export interface Device {
  theme: ThemePref;
  /** "Bada text" on this device; unset is normal. */
  textSize?: TextSizePref;
  /** A salted hash of the PIN (Android), or VAULT_PIN on the web. */
  pinHash?: string;
  pinSalt?: string;
  pinFailures: number;
  biometrics: boolean;
  /**
   * Fingerprint unlock (re-test N12): a hash of the secret kept behind a Keystore key that only a
   * strong fingerprint opens, and that Android destroys when a fingerprint is added.
   */
  biometricCheck?: string;
  /** Has seen the note about using test papers while Almari is in beta. */
  seenPrototypeNote: boolean;
  /** This device's id on the server (Settings → Devices). */
  deviceId: string;
  /** After five wrong PINs in a row, how long no PIN is tried, on a steady clock (re-test N10). */
  pinWait?: PinWait;
  /** Older versions: the wait's end on the ordinary clock, which moving the date forward ended. Read once. */
  pinWaitUntil?: number;
  /**
   * Families without an account: a hash of the 12 recovery words that let the
   * owner set a new PIN. The words themselves are never kept.
   */
  recoveryHash?: string;
  recoverySalt?: string;
  /**
   * The key that locks backup files of the phone-only families (base64), made
   * from the recovery words when they are made, so a backup needs no typing.
   * Restoring on another device needs the words.
   */
  backupKey?: string;
  /** When a backup file was last saved. */
  lastBackupAt?: number;
  /**
   * "Forgot your PIN?" on a device with an account: the person must sign in
   * again as this same account before a new PIN can be set. Kept on the
   * device because a Google sign-in on the web leaves the page and comes back.
   */
  pinReset?: { userId: string; at: number; verified?: boolean };
  /** Older versions only: replaced by pinWaitUntil (read once, when the app updates). */
  lockedOut?: boolean;
  /** Using Almari on this phone only, without an account. */
  noAccount?: boolean;
  /** Families this device keeps no copy of ("cloud only"). They load from the server each time. */
  cloudOnly?: Record<ID, true>;
  /**
   * First-run setup after the family is made: the step still to answer, so
   * reopening the app goes back to it rather than straight to the PIN.
   */
  setupStep?: 'members' | 'privacy';
  /** Account notices (PIN resets, Start fresh) shown on Home up to this time (epoch ms, server clock). */
  noticesSeenAt?: number;
  /** "Who sees personal papers" as this person last knew it, per family: a change by someone else is told on Home. */
  sharingKnown?: Record<ID, PersonalSharing>;
  /** Home reminders put off with "Later": each stays hidden until its time (epoch ms). */
  remindLater?: Partial<Record<HomeReminder, number>>;
}

/** The safety reminders Home can show (SafetyCards). */
/** Where the app's saved state lives (one entry in the device's storage). */
export const STATE_KEY = 'almari-state';

export type HomeReminder = 'locked' | 'words' | 'kit' | 'backup' | 'alerts';

export interface Session {
  familyId?: ID;
  /** Sample family only: whose eyes we are looking through. */
  viewAs?: ID;
}

export interface PersistedState {
  version: 2;
  families: Record<ID, Family>;
  session: Session;
  device: Device;
  /** The signed-in account. Undefined when signed out. */
  cloud?: CloudState;
}

export type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string };
/**
 * Milliseconds until the next PIN try on this device (re-test N10): measured on the steady clock,
 * or for a wait saved by an older version, from its end time on the ordinary clock.
 */
export function pinWaitNow(device: Pick<Device, 'pinFailures' | 'pinWait' | 'pinWaitUntil'>, reading: ClockReading = steadyNow()): number {
  if (device.pinWait) return pinWaitRemaining(device.pinFailures, device.pinWait, reading);
  return pinWaitLeft(device.pinFailures, device.pinWaitUntil, Date.now());
}

const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

export type PinResult =
  | { status: 'ok' }
  | { status: 'wrong'; attemptsLeft: number }
  /** Too many wrong PINs: no try is checked for `left` ms. */
  | { status: 'wait'; left: number };

export type Collection = 'documents' | 'logins' | 'bankAccounts' | 'cards' | 'notes' | 'vehicles';

export type DocInput = Omit<DocItem, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'mutedBy'> & { id?: ID };
export type LoginInput = Omit<LoginItem, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: ID };
export type BankInput = Omit<BankAccount, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: ID };
export type CardInput = Omit<CardItem, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'mutedBy'> & { id?: ID };
export type NoteInput = Omit<SecureNote, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: ID };
export type VehicleInput = Omit<Vehicle, 'id' | 'createdAt' | 'updatedAt' | 'createdBy' | 'onlyMe' | 'ownerId'> & { id?: ID };
export type TaskInput = Omit<Task, 'id' | 'createdAt' | 'createdBy' | 'done'> & { id?: ID };
export type ContactInput = Omit<Contact, 'id' | 'createdAt' | 'createdBy'> & { id?: ID };
export type MemberInput = Omit<Member, 'id' | 'createdAt' | 'status' | 'addedBy'> & { id?: ID };

export interface AppState extends PersistedState {
  hydrated: boolean;

  /** Forgets everything this device holds for the account (sign-out, a removed device). Keeps the theme. */
  clearLocal(): void;
  /**
   * The account was deleted: its families leave this device. One kept on this phone only stays, unless
   * its person was told here that it goes too (cloud.deleting). With none staying, everything goes.
   */
  forgetAccount(): void;

  // ---- families
  /** Starts using Almari on this phone only, without an account. */
  useWithoutAccount(): void;
  /** A new family kept on this phone only. */
  createLocalFamily(name: string, you: Pick<Member, 'fullName' | 'dob' | 'gender' | 'phone'>): Result<ID>;
  /** Cloud only on this device (true), or keep a copy here too (false). */
  setCloudOnly(familyId: ID, on: boolean): void;
  /** Puts a family the account just created or joined on this device. */
  addFamily(family: Family, open: boolean): void;
  /** Takes a family off this device (left it, removed, or deleted). */
  forgetFamily(familyId: ID): void;
  /** This person is leaving one of the account's families: remembered until the server has heard (runtime, finishLeaving). */
  startLeaving(familyId: ID): void;
  /** Opens a family this person stays in, instead of the one they are leaving. */
  openAnother(): void;
  /** One of the account's families is kept on this phone only from now on, by the person whose device this is. */
  keepOnPhone(familyId: ID): void;
  switchFamily(familyId: ID): void;
  renameFamily(name: string): void;
  /** The nameplate's year; undefined takes the year off the nameplate. */
  setEstablishedYear(year: number | undefined): void;
  setPersonalSharing(value: PersonalSharing): void;
  /** This person knows how the family shares personal papers now: the card on Home goes. */
  noteSharing(familyId: ID): void;
  /** Before leaving: the viewer's personal items and member card leave the family with them. */
  leaveLocally(): void;

  // ---- members
  saveMember(input: MemberInput): Result<ID>;
  setMemorial(memberId: ID, memorial: boolean): void;
  /** `accountGone`: the server no longer has this member in the family, so nobody needs to approve. */
  requestRemoval(memberId: ID, accountGone?: boolean): Result<'removed' | 'requested'>;
  approveRemoval(memberId: ID): Result;
  cancelRemoval(memberId: ID): void;
  /** A member who left or was removed elsewhere: their member card goes too. */
  dropMember(memberId: ID, by?: ID): void;

  // ---- items
  saveDocument(input: DocInput): ID;
  saveLogin(input: LoginInput): ID;
  saveBankAccount(input: BankInput): ID;
  saveCard(input: CardInput): ID;
  saveNote(input: NoteInput): ID;
  saveVehicle(input: VehicleInput): ID;
  /** Files vehicle papers under a vehicle (papers saved before vehicles existed). */
  fileUnderVehicle(docIds: ID[], vehicleId: ID): void;
  /** Another version of a document (masked, PVC card, attested copy): its pages, under a label. Returns the version id. */
  addDocVersion(docId: ID, label: string, files: FileRef[]): ID | undefined;
  /** More pages for a version already there (the masked back after the masked front). */
  addVersionPages(docId: ID, versionId: ID, files: FileRef[]): void;
  renameDocVersion(docId: ID, versionId: ID, label: string): void;
  /** Removes one version and its pages. Removing the first promotes the next one. */
  removeDocVersion(docId: ID, versionId: ID): void;
  /** Folds duplicates of a one-per-person paper into `keepId`, each as a version. */
  mergeDocuments(keepId: ID, otherIds: ID[]): void;
  deleteItem(collection: Collection, id: ID): void;
  restoreItem(collection: Collection, id: ID): void;
  purgeDeleted(now?: number): void;
  /** Takes the numbers of "Only me" ID papers off the family-visible profile (report M7). */
  unsharePrivateNumbers(): void;
  toggleMute(collection: 'documents' | 'cards', id: ID): void;
  setReminderPrefs(patch: Partial<ReminderPrefs>): void;
  dismissNudge(key: string): void;

  // ---- tasks and numbers
  saveTask(input: TaskInput): Result<ID>;
  setTaskDone(id: ID, done: boolean): void;
  deleteTask(id: ID): void;
  restoreTask(id: ID): void;
  saveContact(input: ContactInput): ID;
  deleteContact(id: ID): void;

  // ---- this device
  setTheme(theme: ThemePref): void;
  setTextSize(size: TextSizePref): void;
  setPin(pin: string): Promise<void>;
  verifyPin(pin: string, reading?: ClockReading): Promise<PinResult>;
  /** The fingerprint opened the app: the wrong-PIN count starts again. */
  noteUnlocked(): void;
  /** Families without an account: keeps a hash of new recovery words (words separated by spaces). */
  setRecoveryWords(words: string): Promise<void>;
  markBackedUp(at: number): void;
  setSetupStep(step: Device['setupStep']): void;
  /** Families from a backup file, added to this device (ones already here are skipped). */
  restoreLocalFamilies(families: Family[]): Result<ID[]>;
  checkRecoveryWords(words: string): Promise<boolean>;
  /** "Forgot your PIN?": the account that must sign in again; verified once it has. */
  startPinReset(userId: string): void;
  markPinResetVerified(): void;
  cancelPinReset(): void;
  /** On needs the check from enrolFingerprint (lib/fingerprint). */
  setBiometrics(on: boolean, check?: string): void;
  markPrototypeNoteSeen(): void;

  // ---- sample family
  startSample(): void;
  setViewAs(memberId: ID): void;
  exitSample(): void;
}

// ------------------------------------------------------------------ helpers

function familyOf(s: PersistedState): Family | undefined {
  return s.session.familyId ? s.families[s.session.familyId] : undefined;
}

/** The member the person on this device is, in the current family. */
export function viewerIdOf(s: PersistedState): ID | undefined {
  return viewerIdIn(s, familyOf(s));
}

/** The member the person on this device is, in any family on it (reminders cover every family, not just the open one). */
export function viewerIdIn(s: PersistedState, family: Family | undefined): ID | undefined {
  if (!family) return undefined;
  if (family.isSample) return s.session.viewAs ?? SAMPLE_VIEWER_ID;
  if (family.storage === 'local') return family.localViewerId;
  const memberId = s.cloud?.memberships[family.id]?.memberId;
  if (!memberId || !family.members.some((m) => m.id === memberId)) return undefined;
  return memberId;
}

/** A member's name as the family shows it, while they are in it. */
function nameIfIn(family: Family, memberId: ID): string | undefined {
  const member = findMember(family, memberId);
  return member ? displayName(member) : undefined;
}

function log(family: Family, by: ID, kind: ActivityKind, text: string, byName = nameIfIn(family, by)) {
  family.activity.unshift({ id: newId(), at: Date.now(), by, kind, text, byName });
  if (family.activity.length > 300) family.activity.length = 300;
}

/**
 * Activity is read by the whole family, so it names an item only when the whole family can see it.
 * An "Only me" item, or a personal one that the family setting keeps to its owner, is named by its
 * kind alone: its title, or its bank, would tell the others what it is.
 */
function shownName(family: Family, item: Ownable | undefined, named: string, privately: string): string {
  return !item || seenByWholeFamily(family, item) ? named : privately;
}

const PRIVATE_NAME: Record<Collection, string> = {
  documents: 'a private paper', logins: 'a private login', bankAccounts: 'a private bank account', cards: 'a private card', notes: 'a private note', vehicles: 'a private vehicle',
};

/**
 * The profile is read by the whole family. A paper the whole family cannot see ("Only me", or a
 * personal paper the family keeps to its owner) must not leave its number there: take it back.
 */
function takeBackPrivateNumbers(family: Family) {
  for (const doc of family.documents) {
    const kind = getTemplate(doc.templateId).profileId;
    if (doc.deletedAt || !kind || !doc.number || !doc.ownerId || seenByWholeFamily(family, doc)) continue;
    const owner = findMember(family, doc.ownerId);
    if (owner && owner.ids[kind] === doc.number) delete owner.ids[kind];
  }
}

function collectionLabel(collection: Collection): string {
  return { documents: 'document', logins: 'login', bankAccounts: 'bank account', cards: 'card', notes: 'note', vehicles: 'vehicle' }[collection];
}

function itemTitle(family: Family, collection: Collection, id: ID): string {
  const item = ((family[collection] ?? []) as { id: ID; title?: string; bank?: string; nickname?: string; name?: string }[]).find((i) => i.id === id);
  if (!item) return collectionLabel(collection);
  if (!seenByWholeFamily(family, item as unknown as Ownable)) return PRIVATE_NAME[collection];
  if (collection === 'bankAccounts') return `${item.bank} account`;
  if (collection === 'cards') return `${item.bank} ${item.nickname ?? 'card'}`;
  if (collection === 'vehicles') return item.name ?? 'a vehicle';
  return item.title ?? collectionLabel(collection);
}

function upsert<T extends { id: ID; createdAt: number; updatedAt: number; createdBy: ID }>(
  list: T[],
  input: Partial<T> & { id?: ID },
  by: ID,
  extra: Partial<T> = {},
): { id: ID; created: boolean } {
  const now = Date.now();
  if (input.id) {
    const index = list.findIndex((i) => i.id === input.id);
    if (index >= 0) {
      list[index] = { ...list[index], ...input, updatedAt: now };
      return { id: input.id, created: false };
    }
  }
  const id = input.id ?? newId();
  list.push({ ...extra, ...input, id, createdAt: now, updatedAt: now, createdBy: by } as T);
  return { id, created: true };
}

/** This account's place in a family leaves this device: its membership, place in the sync and keys. */
function dropPlace(cloud: CloudState, familyId: ID) {
  delete cloud.memberships[familyId];
  delete cloud.sync[familyId];
  delete cloud.familyKeys[familyId];
  if (cloud.starting) cloud.starting = cloud.starting.filter((id) => id !== familyId);
}

/** The family to show when the open one goes: one this person stays in comes before one they are leaving. */
function anotherFamily(s: PersistedState): ID | undefined {
  const cloud = Object.keys(s.cloud?.memberships ?? {}).filter((id) => s.families[id]);
  return cloud.find((id) => !s.cloud?.leaving?.includes(id))
    ?? Object.values(s.families).find((f) => f.storage === 'local' && !f.isSample)?.id
    ?? cloud[0];
}

/** Removes a member's own items from a family (on leaving or removal); files are deleted too. */
function dropPersonalItems(family: Family, memberId: ID) {
  for (const doc of family.documents) {
    if (doc.ownerId === memberId || (doc.onlyMe && doc.createdBy === memberId)) {
      doc.files.forEach((f) => void removeFile(f).catch(() => undefined));
    }
  }
  const keep = <T extends { ownerId?: ID; onlyMe: boolean; createdBy: ID }>(items: T[]) =>
    items.filter((i) => i.ownerId !== memberId && !(i.onlyMe && i.createdBy === memberId));
  family.documents = keep(family.documents);
  family.logins = keep(family.logins);
  family.bankAccounts = keep(family.bankAccounts);
  family.cards = keep(family.cards);
  family.notes = keep(family.notes);
}

/**
 * Removing a profile member (a child, an elder, a pet: someone who does not
 * open the app) puts the papers and numbers kept for them in Recently
 * deleted, files and all, for 30 days, as the remove sheet says. Before, they
 * were wiped at once along with their files.
 */
function binPersonalItems(family: Family, memberId: ID, by: ID) {
  const now = Date.now();
  const collections = [family.documents, family.logins, family.bankAccounts, family.cards, family.notes] as { ownerId?: ID; deletedAt?: number; deletedBy?: ID }[][];
  for (const items of collections) {
    for (const item of items) {
      if (item.ownerId === memberId && !item.deletedAt) {
        item.deletedAt = now;
        item.deletedBy = by;
      }
    }
  }
}

/** How long "Forgot your PIN?" waits for the same account to sign in again. */
export const PIN_RESET_MS = 30 * 60_000;

/** The PIN reset in progress on this device, if it is still fresh. */
export function activePinReset(device: Device, now = Date.now()): Device['pinReset'] {
  const reset = device.pinReset;
  return reset && now - reset.at >= 0 && now - reset.at < PIN_RESET_MS ? reset : undefined;
}

/** Recovery words as typed: any case, extra spaces or line breaks. */
export function normaliseRecoveryWords(words: string): string {
  return normaliseKitWords(words).join(' ');
}

function freshDevice(theme: ThemePref = 'system', textSize?: TextSizePref): Device {
  return { theme, ...(textSize ? { textSize } : {}), pinFailures: 0, biometrics: false, seenPrototypeNote: false, deviceId: newId() };
}

const INITIAL: PersistedState = {
  version: 2,
  families: {},
  session: {},
  device: freshDevice(),
};

// ------------------------------------------------------------------ the store

export const useApp = create<AppState>()(
  persist(
    immer((set, get) => {
      /** Runs a change on the current family as the current viewer. */
      const onFamily = (fn: (family: Family, viewer: ID, s: PersistedState) => void) =>
        set((s) => {
          const family = familyOf(s);
          const viewer = viewerIdOf(s);
          if (family && viewer) fn(family, viewer, s);
        });

      const nameOf = (family: Family, id: ID) => displayName(findMember(family, id));

      return {
        ...INITIAL,
        hydrated: false,

        clearLocal() {
          set((s) => {
            for (const family of Object.values(s.families)) {
              for (const doc of family.documents) doc.files.forEach((f) => void removeFile(f).catch(() => undefined));
            }
            s.families = {};
            s.session = {};
            s.cloud = undefined;
            s.device = freshDevice(s.device.theme, s.device.textSize);
          });
        },

        forgetAccount() {
          const { cloud, families } = get();
          const stays = (f: Family) => f.storage === 'local' && !f.isSample && !cloud?.deleting?.includes(f.id);
          const [staying, going] = [Object.values(families).filter(stays), Object.values(families).filter((f) => !stays(f))];
          if (!staying.length) return get().clearLocal();
          for (const f of going) get().forgetFamily(f.id);
          set((s) => {
            s.cloud = undefined;
            // As if it had never had an account: a new number too, since the server still knows the old one.
            s.device.noAccount = true;
            s.device.deviceId = newId();
          });
        },

        // ---------------------------------------------------------- families
        useWithoutAccount() {
          set((s) => {
            s.device.noAccount = true;
          });
        },

        createLocalFamily(name, you) {
          const familyCount = Object.values(get().families).filter((f) => !f.isSample).length;
          if (familyCount >= 3) return fail('You can be in up to 3 families. Leave one to start another.');
          const familyId = newId();
          const memberId = newId();
          set((s) => {
            const now = Date.now();
            s.families[familyId] = {
              id: familyId, name: name.trim(), createdAt: now, createdBy: memberId, personalSharing: 'family', storage: 'local', localViewerId: memberId,
              members: [{ id: memberId, kind: 'account', fullName: tidyName(you.fullName), dob: you.dob, gender: you.gender, phone: you.phone, ids: {}, status: 'active', addedBy: memberId, createdAt: now }],
              documents: [], logins: [], bankAccounts: [], cards: [], notes: [], vehicles: [], tasks: [], contacts: [],
              activity: [{ id: newId(), at: now, by: memberId, kind: 'member', text: `started ${name.trim()}`, byName: firstName(tidyName(you.fullName)) }],
              reminderPrefs: {}, removalRequests: [], dismissedNudges: [],
            };
            s.session = { familyId };
          });
          return ok(familyId);
        },

        setCloudOnly(familyId, on) {
          set((s) => {
            const map = { ...(s.device.cloudOnly ?? {}) };
            if (on) map[familyId] = true;
            else delete map[familyId];
            s.device.cloudOnly = map;
          });
        },

        addFamily(family, open) {
          set((s) => {
            s.families[family.id] = family;
            if (open || !s.session.familyId || !s.families[s.session.familyId] || s.families[s.session.familyId]?.isSample) {
              s.session = { familyId: family.id };
            }
          });
        },

        forgetFamily(familyId) {
          set((s) => {
            const family = s.families[familyId];
            // Its membership, place in the sync and keys go even when no copy of it is on this device,
            // so a later re-join starts from the beginning (re-test N36).
            for (const doc of family?.documents ?? []) doc.files.forEach((f) => void removeFile(f).catch(() => undefined));
            delete s.families[familyId];
            if (s.device.sharingKnown) delete s.device.sharingKnown[familyId];
            if (s.cloud) dropPlace(s.cloud, familyId);
            if (s.session.familyId === familyId) {
              const next = anotherFamily(s);
              s.session = next ? { familyId: next } : {};
            }
          });
        },

        switchFamily(familyId) {
          set((s) => {
            const family = s.families[familyId];
            // One of the account's families, or one kept on this phone only (re-test N7).
            if (family && !family.isSample && (s.cloud?.memberships[familyId] || family.storage === 'local')) s.session = { familyId };
          });
        },

        renameFamily(name) {
          onFamily((family, viewer) => {
            const old = family.name;
            family.name = name.trim();
            log(family, viewer, 'changed', `renamed the family from ${old} to ${family.name}`);
          });
        },

        setEstablishedYear(year) {
          onFamily((family, viewer) => {
            if (family.establishedYear === year) return;
            if (year) family.establishedYear = year;
            else delete family.establishedYear;
            log(family, viewer, 'changed', year ? `set the family's year to ${year}` : "took the year off the family nameplate");
          });
        },

        setPersonalSharing(value) {
          onFamily((family, viewer, s) => {
            s.device.sharingKnown = { ...s.device.sharingKnown, [family.id]: value };
            if (family.personalSharing === value) return;
            family.personalSharing = value;
            // Personal papers now stay with their owners, so do their numbers.
            if (value === 'private') takeBackPrivateNumbers(family);
            log(family, viewer, 'privacy', SHARING_ACTIVITY[value]);
          });
        },

        startLeaving(familyId) {
          set((s) => {
            if (s.cloud) s.cloud.leaving = [...(s.cloud.leaving ?? []).filter((id) => id !== familyId), familyId];
          });
        },

        openAnother() {
          set((s) => {
            const next = anotherFamily(s);
            if (next) s.session = { familyId: next };
          });
        },

        keepOnPhone(familyId) {
          set((s) => {
            const family = s.families[familyId];
            const memberId = s.cloud?.memberships[familyId]?.memberId;
            if (!s.cloud || !family || !memberId) return;
            family.storage = 'local';
            family.localViewerId = memberId;
            // The invites are the cloud copy's: a link still shown would open nothing (22 Dec 2026).
            for (const m of family.members) {
              m.inviteLink = undefined;
              m.inviteId = undefined;
            }
            dropPlace(s.cloud, familyId);
            if (s.device.cloudOnly) delete s.device.cloudOnly[familyId];
          });
        },

        noteSharing(familyId) {
          set((s) => {
            const family = s.families[familyId];
            if (family) s.device.sharingKnown = { ...s.device.sharingKnown, [familyId]: family.personalSharing };
          });
        },

        leaveLocally() {
          onFamily((family, viewer) => {
            if (family.isSample) return;
            const me = findMember(family, viewer);
            dropPersonalItems(family, viewer);
            family.members = family.members.filter((m) => m.id !== viewer);
            family.removalRequests = family.removalRequests.filter((r) => r.memberId !== viewer && r.requestedBy !== viewer);
            log(family, viewer, 'member', 'left the family', me ? displayName(me) : undefined);
          });
        },

        // ---------------------------------------------------------- members
        saveMember(raw) {
          const input = { ...raw, fullName: tidyName(raw.fullName), relation: raw.relation ? tidyName(raw.relation) || undefined : raw.relation };
          const s0 = get();
          const family = familyOf(s0);
          const viewer = viewerIdOf(s0);
          if (!family || !viewer) return fail('No family open');
          const email = input.email ? normaliseEmail(input.email) : undefined;
          if (email && family.members.some((m) => m.email === email && m.id !== input.id)) {
            return fail('Someone in the family already uses this email');
          }
          if (!input.id && family.members.length >= MAX_MEMBERS) return fail(`A family can have up to ${MAX_MEMBERS} members`);
          const id = input.id ?? newId();
          onFamily((f, by) => {
            const existing = f.members.find((m) => m.id === id);
            const ids: Partial<Record<IdKind, string>> = {};
            for (const [kind, value] of Object.entries(input.ids ?? {}) as [IdKind, string | undefined][]) {
              if (value?.trim()) ids[kind] = normaliseIdNumber(kind, value);
            }
            if (existing) {
              const wasProfile = existing.kind === 'profile';
              Object.assign(existing, { ...input, email, ids });
              if (wasProfile && existing.kind === 'account' && !existing.accountId) existing.status = 'invited';
              // One stored value: the profile number and its shared document can never disagree.
              for (const doc of f.documents) {
                const kind = getTemplate(doc.templateId).profileId;
                if (kind && doc.ownerId === id && ids[kind] && !doc.onlyMe) doc.number = ids[kind];
              }
              // Claimed in a family that keeps personal papers private: their numbers go with their papers.
              takeBackPrivateNumbers(f);
              log(f, by, 'changed', `updated ${existing.fullName}'s profile`);
            } else {
              f.members.push({
                ...input, id, email, ids, createdAt: Date.now(), addedBy: by,
                status: input.kind === 'account' ? 'invited' : 'active',
              });
              log(f, by, 'member', input.kind === 'account' ? `invited ${input.fullName} (${email})` : `added ${input.fullName}`);
            }
          });
          return ok(id);
        },

        setMemorial(memberId, memorial) {
          onFamily((family, viewer) => {
            const member = findMember(family, memberId);
            if (!member || member.kind === 'account') return;
            member.status = memorial ? 'memorial' : 'active';
            log(family, viewer, 'member', memorial ? `marked ${member.fullName} as in loving memory` : `restored ${member.fullName}'s profile`);
          });
        },

        requestRemoval(memberId, accountGone = false) {
          const s0 = get();
          const family = familyOf(s0);
          const viewer = viewerIdOf(s0);
          if (!family || !viewer) return fail('No family open');
          const check = checkRemoval(family, viewer, memberId, accountGone);
          if (!check.ok) return fail(check.reason);
          if (!check.needsApproval) {
            onFamily((f, by) => {
              const member = findMember(f, memberId);
              // The family kept these papers for them: they wait in Recently deleted. Someone who can open Almari takes their own along (approveRemoval).
              binPersonalItems(f, memberId, by);
              f.members = f.members.filter((m) => m.id !== memberId);
              f.removalRequests = f.removalRequests.filter((r) => r.memberId !== memberId);
              log(f, by, 'member', `removed ${member?.fullName ?? 'a member'}`);
            });
            return ok('removed' as const);
          }
          onFamily((f, by) => {
            if (!f.removalRequests.some((r) => r.memberId === memberId)) {
              f.removalRequests.push({ memberId, requestedBy: by, at: Date.now() });
              log(f, by, 'member', `asked to remove ${nameOf(f, memberId)}; a second member must approve`);
            }
          });
          return ok('requested' as const);
        },

        approveRemoval(memberId) {
          const s0 = get();
          const family = familyOf(s0);
          const viewer = viewerIdOf(s0);
          if (!family || !viewer) return fail('No family open');
          if (!canApproveRemoval(family, viewer, memberId)) return fail('Another member, not the one who asked, must approve');
          set((s) => {
            const f = familyOf(s) as Family;
            const member = findMember(f, memberId);
            dropPersonalItems(f, memberId);
            f.members = f.members.filter((m) => m.id !== memberId);
            f.removalRequests = f.removalRequests.filter((r) => r.memberId !== memberId);
            log(f, viewer, 'member', `approved removing ${member?.fullName ?? 'a member'}`);
          });
          return ok(undefined);
        },

        cancelRemoval(memberId) {
          onFamily((family, viewer) => {
            if (!canCancelRemoval(family, viewer, memberId)) return;
            family.removalRequests = family.removalRequests.filter((r) => r.memberId !== memberId);
            log(family, viewer, 'member', `cancelled the request to remove ${nameOf(family, memberId)}`);
          });
        },

        dropMember(memberId, by) {
          onFamily((family, viewer) => {
            const member = findMember(family, memberId);
            if (!member) return;
            dropPersonalItems(family, memberId);
            family.members = family.members.filter((m) => m.id !== memberId);
            family.removalRequests = family.removalRequests.filter((r) => r.memberId !== memberId);
            if (by) log(family, by, 'member', 'left the family', displayName(member));
          });
        },

        // ---------------------------------------------------------- items
        saveDocument(input) {
          let id = input.id ?? '';
          onFamily((family, viewer) => {
            const template = getTemplate(input.templateId);
            const kind = template.profileId;
            const number = kind && input.number ? normaliseIdNumber(kind, input.number) : input.number?.trim() || undefined;
            const before = input.id ? family.documents.find((d) => d.id === input.id) : undefined;
            const wasShared = before && seenByWholeFamily(family, before) ? before.number : undefined;
            const result = upsert(family.documents, { ...input, number }, viewer, { mutedBy: [] } as Partial<DocItem>);
            id = result.id;
            const owner = kind && input.ownerId ? findMember(family, input.ownerId) : undefined;
            const saved = family.documents.find((d) => d.id === result.id);
            if (kind && owner && saved) {
              // The profile is read by the whole family: the number of a paper only some can see ("Only me",
              // or personal papers the family keeps to their owner) stays off it, and a paper that stops
              // being seen by everyone takes back the number it had put there.
              const shared = seenByWholeFamily(family, saved);
              if (shared && number) owner.ids[kind] = number;
              else if (!shared && wasShared && owner.ids[kind] === wasShared) delete owner.ids[kind];
            }
            // Saved under the wrong person and then moved: its number leaves the first one's profile too.
            // It stayed there (23 Dec 2026), and was filled into their own paper when that was added.
            const first = before?.ownerId !== input.ownerId ? findMember(family, before?.ownerId) : undefined;
            if (kind && wasShared && first?.ids[kind] === wasShared) {
              const another = family.documents.some((d) => !d.deletedAt && d.ownerId === first.id && d.number === wasShared && getTemplate(d.templateId).profileId === kind);
              if (!another) delete first.ids[kind];
            }
            log(family, viewer, result.created ? 'added' : 'changed', `${result.created ? 'added' : 'updated'} ${shownName(family, saved, input.title, 'a private paper')}`);
          });
          return id;
        },

        saveLogin(input) {
          let id = input.id ?? '';
          onFamily((family, viewer) => {
            const r = upsert(family.logins, input, viewer);
            id = r.id;
            const saved = family.logins.find((l) => l.id === r.id);
            log(family, viewer, r.created ? 'added' : 'changed', `${r.created ? 'added' : 'updated'} ${shownName(family, saved, `the login ${input.title}`, 'a private login')}`);
          });
          return id;
        },

        saveBankAccount(input) {
          let id = input.id ?? '';
          onFamily((family, viewer) => {
            const r = upsert(family.bankAccounts, input, viewer);
            id = r.id;
            const saved = family.bankAccounts.find((b) => b.id === r.id);
            log(family, viewer, r.created ? 'added' : 'changed', `${r.created ? 'added' : 'updated'} ${shownName(family, saved, `a ${input.bank} account`, 'a private bank account')}`);
          });
          return id;
        },

        saveCard(input) {
          let id = input.id ?? '';
          onFamily((family, viewer) => {
            const clean = input.type === 'credit' ? input : { ...input, creditLimit: undefined, statementDay: undefined, dueDay: undefined };
            const r = upsert(family.cards, clean, viewer, { mutedBy: [] } as Partial<CardItem>);
            id = r.id;
            const saved = family.cards.find((c) => c.id === r.id);
            log(family, viewer, r.created ? 'added' : 'changed', `${r.created ? 'added' : 'updated'} ${shownName(family, saved, `a ${input.bank} card`, 'a private card')}`);
          });
          return id;
        },

        saveNote(input) {
          let id = input.id ?? '';
          onFamily((family, viewer) => {
            const r = upsert(family.notes, input, viewer);
            id = r.id;
            const saved = family.notes.find((n) => n.id === r.id);
            log(family, viewer, r.created ? 'added' : 'changed', `${r.created ? 'added' : 'updated'} ${shownName(family, saved, `the note ${input.title}`, 'a private note')}`);
          });
          return id;
        },

        saveVehicle(input) {
          let id = input.id ?? '';
          onFamily((family, viewer) => {
            family.vehicles ??= [];
            // A vehicle belongs to the whole family: never Only me, never one member's.
            const r = upsert(family.vehicles, { ...input, onlyMe: false, ownerId: undefined }, viewer);
            id = r.id;
            // An RC already saved with this number plate belongs to it.
            const plate = input.number ? normalisePlate(input.number) : '';
            if (plate.length >= 6) {
              for (const d of family.documents) {
                if (!d.deletedAt && !d.vehicleId && getTemplate(d.templateId).perVehicle && d.number && normalisePlate(d.number) === plate) {
                  d.vehicleId = r.id;
                  d.updatedAt = Date.now();
                }
              }
            }
            log(family, viewer, r.created ? 'added' : 'changed', `${r.created ? 'added the vehicle' : 'updated the vehicle'} ${input.name}`);
          });
          return id;
        },

        fileUnderVehicle(docIds, vehicleId) {
          onFamily((family, viewer) => {
            const vehicle = family.vehicles?.find((v) => v.id === vehicleId && !v.deletedAt);
            if (!vehicle) return;
            let moved = 0;
            for (const d of family.documents) {
              if (!docIds.includes(d.id) || d.vehicleId === vehicleId) continue;
              d.vehicleId = vehicleId;
              d.updatedAt = Date.now();
              moved++;
            }
            if (moved) log(family, viewer, 'changed', `filed ${moved === 1 ? 'a paper' : `${moved} papers`} under ${vehicle.name}`);
          });
        },

        addDocVersion(docId, label, files) {
          let versionId: ID | undefined;
          onFamily((family, viewer) => {
            const doc = family.documents.find((d) => d.id === docId);
            if (!doc || doc.deletedAt || !files.length) return;
            const name = freshLabel(doc, label);
            versionId = newId();
            const now = Date.now();
            doc.versions = [...docVersions(doc), { id: versionId, label: name, addedAt: now, addedBy: viewer }];
            doc.files = [...doc.files, ...files.map((f) => ({ ...f, versionId }))];
            doc.updatedAt = now;
            log(family, viewer, 'changed', seenByWholeFamily(family, doc) ? `added ${withArticle(inSentence(name))} version of ${doc.title}` : 'added a version of a private paper');
          });
          return versionId;
        },

        addVersionPages(docId, versionId, files) {
          onFamily((family, viewer) => {
            const doc = family.documents.find((d) => d.id === docId);
            const version = doc ? docVersions(doc).find((v) => v.id === versionId) : undefined;
            if (!doc || !version || !files.length) return;
            doc.files = [...doc.files, ...files.map((f) => ({ ...f, versionId: versionId === MAIN_VERSION ? undefined : versionId }))];
            doc.updatedAt = Date.now();
            const pages = files.length === 1 ? 'a page' : `${files.length} pages`;
            log(family, viewer, 'changed', seenByWholeFamily(family, doc) ? `added ${pages} to the ${inSentence(version.label)} version of ${doc.title}` : `added ${pages} to a private paper`);
          });
        },

        renameDocVersion(docId, versionId, label) {
          onFamily((family, viewer) => {
            const doc = family.documents.find((d) => d.id === docId);
            const clean = label.trim().slice(0, 40);
            if (!doc || !clean) return;
            const list = docVersions(doc);
            const target = list.find((v) => v.id === versionId);
            if (!target || target.label === clean) return;
            const others = { ...doc, versions: list.filter((v) => v.id !== versionId) };
            const name = freshLabel(others, clean);
            doc.versions = list.map((v) => (v.id === versionId ? { ...v, label: name } : v));
            doc.updatedAt = Date.now();
            log(family, viewer, 'changed', seenByWholeFamily(family, doc) ? `renamed a version of ${doc.title} to ${name}` : 'renamed a version of a private paper');
          });
        },

        removeDocVersion(docId, versionId) {
          onFamily((family, viewer) => {
            const doc = family.documents.find((d) => d.id === docId);
            if (!doc) return;
            const list = docVersions(doc);
            const target = list.find((v) => v.id === versionId);
            if (!target || list.length < 2) return; // the last version goes with the document itself
            const gone = versionFiles(doc, versionId);
            gone.forEach((f) => void removeFile(f).catch(() => undefined));
            let files = doc.files.filter((f) => (f.versionId ?? MAIN_VERSION) !== versionId);
            let versions = list.filter((v) => v.id !== versionId);
            if (versionId === MAIN_VERSION) {
              // The next version becomes the first: its pages lose their version id.
              const next = versions[0];
              files = files.map((f) => (f.versionId === next.id ? { ...f, versionId: undefined } : f));
              versions = [{ ...next, id: MAIN_VERSION }, ...versions.slice(1)];
            }
            doc.files = files;
            doc.versions = versions.length > 1 || versions[0].label !== 'Original' ? versions : undefined;
            doc.updatedAt = Date.now();
            log(family, viewer, 'changed', seenByWholeFamily(family, doc) ? `removed the ${inSentence(target.label)} version of ${doc.title}` : 'removed a version of a private paper');
          });
        },

        mergeDocuments(keepId, otherIds) {
          onFamily((family, viewer) => {
            const keep = family.documents.find((d) => d.id === keepId);
            if (!keep || keep.deletedAt) return;
            for (const otherId of otherIds) {
              const other = family.documents.find((d) => d.id === otherId && d.id !== keepId);
              if (!other || other.templateId !== keep.templateId) continue;
              // Each of the other's versions comes across under its own label (or "Another copy").
              let versions = docVersions(keep);
              let files = [...keep.files];
              for (const v of docVersions(other)) {
                const pages = versionFiles(other, v.id);
                if (!pages.length) continue;
                const id = newId();
                const label = freshLabel({ ...keep, versions }, v.id === MAIN_VERSION && v.label === 'Original' ? 'Another copy' : v.label);
                versions = [...versions, { id, label, addedAt: other.createdAt, addedBy: other.createdBy }];
                files = [...files, ...pages.map((f) => ({ ...f, versionId: id }))];
              }
              keep.versions = versions;
              keep.files = files;
              keep.number ??= other.number;
              keep.issueDate ??= other.issueDate;
              keep.expiryDate ??= other.expiryDate;
              keep.original ??= other.original;
              keep.nominee ??= other.nominee;
              keep.description ??= other.description;
              keep.updatedAt = Date.now();
              // The other one is gone, not in Recently deleted: its pages now live here.
              family.documents = family.documents.filter((d) => d.id !== other.id);
              for (const t of family.tasks) if (t.linkedDocId === other.id) t.linkedDocId = keep.id;
              log(family, viewer, 'changed', `merged ${shownName(family, other, other.title, 'a private paper')} into ${shownName(family, keep, keep.title, 'a private paper')}`);
            }
          });
        },

        deleteItem(collection, id) {
          onFamily((family, viewer) => {
            const item = ((family[collection] ?? []) as { id: ID; deletedAt?: number; deletedBy?: ID }[]).find((i) => i.id === id);
            if (!item || item.deletedAt) return;
            item.deletedAt = Date.now();
            item.deletedBy = viewer;
            log(family, viewer, 'deleted', `deleted ${itemTitle(family, collection, id)}`);
          });
        },

        restoreItem(collection, id) {
          onFamily((family, viewer) => {
            const item = ((family[collection] ?? []) as { id: ID; deletedAt?: number; deletedBy?: ID; ownerId?: ID }[]).find((i) => i.id === id);
            if (!item || !item.deletedAt) return;
            item.deletedAt = undefined;
            item.deletedBy = undefined;
            // Back after its person was removed from the family: it becomes a family paper.
            if (item.ownerId && !findMember(family, item.ownerId)) item.ownerId = undefined;
            log(family, viewer, 'restored', `restored ${itemTitle(family, collection, id)}`);
          });
        },

        unsharePrivateNumbers() {
          // Before this version an ID paper the whole family cannot see ("Only me", or personal papers in
          // a family that keeps them private) could copy its number to the family-visible profile. Only
          // the papers' holders have them, so this runs on their devices and the fix syncs to the rest.
          set((s) => {
            for (const family of Object.values(s.families)) takeBackPrivateNumbers(family);
          });
        },

        purgeDeleted(now = Date.now()) {
          const cutoff = now - RECENTLY_DELETED_DAYS * 86_400_000;
          set((s) => {
            for (const family of Object.values(s.families)) {
              for (const doc of family.documents) {
                if (doc.deletedAt && doc.deletedAt < cutoff) {
                  doc.files.forEach((f) => void removeFile(f).catch(() => undefined));
                }
              }
              const alive = <T extends { deletedAt?: number }>(items: T[]) => items.filter((i) => !i.deletedAt || i.deletedAt >= cutoff);
              family.documents = alive(family.documents);
              family.logins = alive(family.logins);
              family.bankAccounts = alive(family.bankAccounts);
              family.cards = alive(family.cards);
              family.notes = alive(family.notes);
              if (family.vehicles?.some((v) => v.deletedAt && v.deletedAt < cutoff)) family.vehicles = alive(family.vehicles);
              family.tasks = alive(family.tasks);
            }
          });
        },

        toggleMute(collection, id) {
          onFamily((family, viewer) => {
            const item = (family[collection] as (DocItem | CardItem)[]).find((i) => i.id === id);
            if (!item) return;
            item.mutedBy = item.mutedBy.includes(viewer) ? item.mutedBy.filter((m) => m !== viewer) : [...item.mutedBy, viewer];
          });
        },

        setReminderPrefs(patch) {
          onFamily((family, viewer) => {
            const current = family.reminderPrefs[viewer] ?? { familyMuted: false, mutedCategories: [] };
            family.reminderPrefs[viewer] = { ...current, ...patch };
          });
        },

        dismissNudge(key) {
          onFamily((family) => {
            const list = family.dismissedNudges ?? [];
            if (!list.includes(key)) family.dismissedNudges = [...list, key];
          });
        },

        // ---------------------------------------------------------- tasks and numbers
        saveTask(input) {
          const family = familyOf(get());
          if (!family) return fail('No family open');
          let id = input.id ?? '';
          onFamily((f, viewer) => {
            const existing = input.id ? f.tasks.find((t) => t.id === input.id) : undefined;
            if (existing) {
              const moved = input.dueAt?.slice(0, 10) !== existing.dueAt?.slice(0, 10);
              Object.assign(existing, input);
              // A new due date is a new day for the repeat to keep to.
              if (moved) existing.repeatDay = undefined;
              log(f, viewer, 'task', `updated the task ${input.title}`);
              return;
            }
            id = newId();
            f.tasks.push({ ...input, id, done: false, createdAt: Date.now(), createdBy: viewer });
            const who = input.assignees.length ? input.assignees.map((a) => nameOf(f, a)).join(', ') : 'anyone';
            log(f, viewer, 'task', `assigned ${who}: ${input.title}`);
          });
          return ok(id);
        },

        setTaskDone(id, done) {
          onFamily((family, viewer) => {
            const task = family.tasks.find((t) => t.id === id);
            if (!task) return;
            task.done = done;
            task.doneAt = done ? Date.now() : undefined;
            task.doneBy = done ? viewer : undefined;
            log(family, viewer, 'task', `${done ? 'finished' : 'reopened'} ${task.title}`);
            // Reopened (Undo, or ticked by mistake): the next time round it made goes again,
            // unless someone has already done, edited or nudged it.
            if (!done && task.nextTaskId) {
              const next = family.tasks.find((t) => t.id === task.nextTaskId);
              const untouched = next && !next.done && !next.deletedAt && !next.lastNudgedAt && !next.history?.length
                && next.title === task.title && next.note === task.note && next.repeat === task.repeat && next.linkedDocId === task.linkedDocId
                && next.assignees.join() === task.assignees.join()
                && next.dueAt === nextRepeatDue(task.dueAt, task.repeat, new Date(next.createdAt), task.repeatDay);
              if (untouched) family.tasks = family.tasks.filter((t) => t.id !== next.id);
              if (untouched || !next) task.nextTaskId = undefined;
            }
            // A repeating task comes round again: the next one is made once, even if this is ticked twice.
            const nextDue = done && !family.tasks.some((t) => t.id === task.nextTaskId && !t.deletedAt) ? nextRepeatDue(task.dueAt, task.repeat, new Date(), task.repeatDay) : undefined;
            if (nextDue) {
              const nextId = newId();
              family.tasks.push({
                id: nextId, title: task.title, note: task.note, assignees: [...task.assignees], dueAt: nextDue, repeat: task.repeat,
                repeatDay: task.repeatDay ?? Number(task.dueAt!.slice(8, 10)),
                linkedDocId: task.linkedDocId, done: false, createdAt: Date.now(), createdBy: viewer,
              });
              task.nextTaskId = nextId;
              log(family, viewer, 'task', `set the next ${task.title} for ${formatDate(nextDue)}`);
            }
          });
        },

        deleteTask(id) {
          onFamily((family, viewer) => {
            const task = family.tasks.find((t) => t.id === id);
            if (!task) return;
            task.deletedAt = Date.now();
            task.deletedBy = viewer;
            log(family, viewer, 'deleted', `deleted the task ${task.title}`);
          });
        },

        restoreTask(id) {
          onFamily((family, viewer) => {
            const task = family.tasks.find((t) => t.id === id);
            if (!task || !task.deletedAt) return;
            task.deletedAt = undefined;
            task.deletedBy = undefined;
            log(family, viewer, 'restored', `restored the task ${task.title}`);
          });
        },

        saveContact(raw) {
          const input = { ...raw, name: tidyName(raw.name) };
          let id = input.id ?? '';
          onFamily((family, viewer) => {
            const existing = input.id ? family.contacts.find((c) => c.id === input.id) : undefined;
            if (existing) {
              Object.assign(existing, input);
              return;
            }
            id = newId();
            family.contacts.push({ ...input, id, createdAt: Date.now(), createdBy: viewer });
            log(family, viewer, 'added', `added ${input.name} to Kaam ke numbers`);
          });
          return id;
        },

        deleteContact(id) {
          onFamily((family, viewer) => {
            const contact = family.contacts.find((c) => c.id === id);
            if (!contact) return;
            family.contacts = family.contacts.filter((c) => c.id !== id);
            log(family, viewer, 'deleted', `removed ${contact.name} from Kaam ke numbers`);
          });
        },

        // ---------------------------------------------------------- this device
        setTheme(theme) {
          set((s) => {
            s.device.theme = theme;
          });
        },

        setTextSize(size) {
          set((s) => {
            if (size === 'large') s.device.textSize = 'large';
            else delete s.device.textSize;
          });
        },

        async setPin(pin) {
          // On the web the PIN locks the vault key itself: no hash is kept.
          if (vault.VAULT_LOCK) await vault.setPin(pin);
          const salt = vault.VAULT_LOCK ? undefined : newSalt();
          const hash = salt ? await hashSecret(pin, salt) : VAULT_PIN;
          set((s) => {
            s.device.pinHash = hash;
            s.device.pinSalt = salt;
            s.device.pinFailures = 0;
            s.device.pinWait = undefined;
            s.device.pinWaitUntil = undefined;
            s.device.pinReset = undefined;
            s.device.setupStep = undefined;
          });
        },

        async verifyPin(pin, reading = steadyNow()) {
          const { device } = get();
          if (device.pinHash === VAULT_PIN) {
            // The web: the PIN opens the vault key's box; wrong tries are counted beside it.
            const result = await vault.checkPin(pin, reading);
            const after = vault.info();
            set((s) => {
              s.device.pinFailures = after.failures;
              s.device.pinWait = after.wait;
              s.device.pinWaitUntil = undefined;
            });
            return result;
          }
          if (!device.pinHash || !device.pinSalt) return { status: 'ok' };
          // While waiting, a PIN is not even checked, so guesses typed meanwhile count for nothing.
          const left = pinWaitNow(device, reading);
          if (left > 0) {
            // A wait saved by an older version goes on, on the steady clock, from what is left of it.
            if (!device.pinWait) {
              set((s) => {
                s.device.pinWait = { left, at: reading.now, clock: reading.clock };
                s.device.pinWaitUntil = undefined;
              });
            }
            return { status: 'wait', left };
          }
          const hash = await hashSecret(pin, device.pinSalt);
          if (hash === device.pinHash) {
            set((s) => {
              s.device.pinFailures = 0;
              s.device.pinWait = undefined;
              s.device.pinWaitUntil = undefined;
              s.device.pinReset = undefined; // the PIN is known after all: a clock set back must not bring an old reset to life
            });
            // A web device from before the vault lock (report H1): the right PIN now locks the
            // saved data too, and the hash is no longer kept.
            if (vault.VAULT_LOCK) {
              await vault.setPin(pin);
              set((s) => {
                s.device.pinHash = VAULT_PIN;
                s.device.pinSalt = undefined;
              });
            }
            return { status: 'ok' };
          }
          const failures = device.pinFailures + 1;
          const wait = startPinWait(failures, reading);
          set((s) => {
            s.device.pinFailures = failures;
            s.device.pinWait = wait;
            s.device.pinWaitUntil = undefined;
          });
          return wait ? { status: 'wait', left: wait.left } : { status: 'wrong', attemptsLeft: attemptsLeft(failures) };
        },

        noteUnlocked() {
          const { device } = get();
          if (!device.pinFailures && !device.pinWait && !device.pinWaitUntil && !device.pinReset) return;
          set((s) => {
            s.device.pinFailures = 0;
            s.device.pinWait = undefined;
            s.device.pinWaitUntil = undefined;
            s.device.pinReset = undefined;
          });
        },

        async setRecoveryWords(words) {
          const salt = newSalt();
          const normal = normaliseRecoveryWords(words);
          const hash = await hashSecret(normal, salt);
          await initCrypto();
          const key = backupFileKey(normal.split(' '));
          // The words can also open this browser's saved data, if the PIN is forgotten.
          if (vault.VAULT_LOCK) await vault.setWordsKey(key);
          set((s) => {
            s.device.recoveryHash = hash;
            s.device.recoverySalt = salt;
            // New words lock new backups; files saved with the old words still open with the old words.
            s.device.backupKey = key ? toB64(key) : undefined;
          });
        },

        markBackedUp(at) {
          set((s) => {
            s.device.lastBackupAt = at;
          });
        },

        setSetupStep(step) {
          set((s) => {
            s.device.setupStep = step;
          });
        },

        restoreLocalFamilies(families) {
          const have = get().families;
          const fresh = families.filter((f) => f.storage === 'local' && !f.isSample && !have[f.id]);
          const room = 3 - Object.values(have).filter((f) => !f.isSample).length;
          if (!fresh.length) return fail('These families are already on this device.');
          if (fresh.length > room) return fail('You can be in up to 3 families. Leave one to restore these.');
          set((s) => {
            s.device.noAccount = s.cloud ? s.device.noAccount : true;
            for (const f of fresh) s.families[f.id] = f;
            s.session = { familyId: fresh[0].id };
          });
          return ok(fresh.map((f) => f.id));
        },

        async checkRecoveryWords(words) {
          const { recoveryHash, recoverySalt } = get().device;
          if (!recoveryHash || !recoverySalt) return false;
          return (await hashSecret(normaliseRecoveryWords(words), recoverySalt)) === recoveryHash;
        },

        startPinReset(userId) {
          set((s) => {
            s.device.pinReset = { userId, at: Date.now() };
          });
        },

        markPinResetVerified() {
          set((s) => {
            if (s.device.pinReset) s.device.pinReset.verified = true;
          });
        },

        cancelPinReset() {
          set((s) => {
            s.device.pinReset = undefined;
          });
        },

        setBiometrics(on, check) {
          set((s) => {
            s.device.biometrics = on && !!check;
            s.device.biometricCheck = on ? check : undefined;
          });
        },

        markPrototypeNoteSeen() {
          set((s) => {
            s.device.seenPrototypeNote = true;
          });
        },

        // ---------------------------------------------------------- sample family
        startSample() {
          set((s) => {
            s.families[SAMPLE_FAMILY_ID] = buildSampleFamily(new Date());
            s.session = { familyId: SAMPLE_FAMILY_ID, viewAs: SAMPLE_VIEWER_ID };
          });
        },

        setViewAs(memberId) {
          set((s) => {
            const family = familyOf(s);
            const member = family && findMember(family, memberId);
            if (family?.isSample && member?.kind === 'account') s.session.viewAs = memberId;
          });
        },

        exitSample() {
          set((s) => {
            delete s.families[SAMPLE_FAMILY_ID];
            const next = Object.keys(s.cloud?.memberships ?? {}).find((id) => s.families[id]);
            s.session = next ? { familyId: next } : {};
          });
        },
      };
    }),
    {
      name: STATE_KEY,
      version: 2,
      // Loaded by startTab below: on the web, only once this tab is the one that saves.
      skipHydration: true,
      storage: batchedStorage<PersistedState>(kv),
      // A "cloud only" family is not written to this device: only an empty shell, and its sync
      // state starts again from zero, so it loads from the server next time. Unsent changes stay
      // until they are sent.
      partialize: (s): PersistedState => {
        const cloudOnly = Object.keys(s.device.cloudOnly ?? {}).filter((id) => s.families[id] && s.cloud?.memberships[id]);
        if (!cloudOnly.length) return { version: s.version, families: s.families, session: s.session, device: s.device, cloud: s.cloud };
        const families = { ...s.families };
        const sync = { ...(s.cloud?.sync ?? {}) };
        for (const id of cloudOnly) {
          const f = s.families[id];
          families[id] = { ...f, members: [], documents: [], logins: [], bankAccounts: [], cards: [], notes: [], vehicles: [], tasks: [], contacts: [], activity: [], reminderPrefs: {}, removalRequests: [] };
          if (sync[id]) sync[id] = { ...sync[id], cursor: 0, base: {}, locked: {} };
        }
        return { version: s.version, families, session: s.session, device: s.device, cloud: s.cloud ? { ...s.cloud, sync } : undefined };
      },
      // Version 1 was the prototype: simulated accounts and test papers on this device only.
      // Real accounts start clean; only the theme carries over.
      migrate: (persisted, version) => {
        const old = (persisted ?? {}) as Partial<PersistedState> & { device?: Partial<Device> };
        if (version < 2) return { ...INITIAL, device: freshDevice(old.device?.theme ?? 'system') } as unknown as AppState;
        return persisted as AppState;
      },
      onRehydrateStorage: () => (state, error) => {
        if (error) console.warn('Could not read saved data', error);
        if (state?.device.lockedOut) {
          // Before this version, five wrong PINs sent the person to sign in again. Now the PIN pad
          // asks them to wait instead, and the next wrong PIN starts a 5-minute wait.
          useApp.setState((d) => {
            d.device.lockedOut = undefined;
            d.device.pinFailures = Math.max(d.device.pinFailures, MAX_ATTEMPTS);
            d.device.pinWait = undefined;
            d.device.pinWaitUntil = undefined;
          });
        }
        if (state?.device.biometrics && !state.device.biometricCheck) {
          // Fingerprint unlock from before re-test N12 was not tied to a key: off until turned on again.
          useApp.setState((d) => {
            d.device.biometrics = false;
          });
        }
        // The 30-day clean-up (purgeDeleted) runs from the root layout once the cloud is watching,
        // so it reaches the server too (report M8).
        useApp.setState({ hydrated: true });
      },
    },
  ),
);

// Load the saved data. On the web this waits until no other tab has Almari open (see one-tab.web),
// and for an invite kept from before a reload, so where to go next already knows of it (re-test N32).
void startTab(async () => {
  await pendingInviteRestored;
  await useApp.persist.rehydrate();
});
