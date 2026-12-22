/**
 * The data model. Pure types: no React, no platform code.
 *
 * Dates are stored as ISO strings ("2026-11-10") or, for an approximate birth
 * date, a year only ("1952"). Timestamps (createdAt and similar) are epoch ms.
 */

export type ID = string;
export type Gender = 'female' | 'male' | 'other';
export type ThemePref = 'system' | 'light' | 'dark';
/** "Bada text": bigger text, darker secondary text and larger tap targets, on this device. */
export type TextSizePref = 'normal' | 'large';

/** The ID numbers a profile keeps. Each fills itself in when that document is added. */
export type IdKind = 'aadhaar' | 'pan' | 'voter' | 'dl' | 'passport';

export const ID_KINDS: readonly IdKind[] = ['aadhaar', 'pan', 'voter', 'dl', 'passport'];

export const ID_LABELS: Record<IdKind, string> = {
  aadhaar: 'Aadhaar',
  pan: 'PAN',
  voter: 'Voter ID',
  dl: 'Driving licence',
  passport: 'Passport',
};

/** The signed-in person, as the app sees them. The account itself lives in Supabase Auth. */
export interface Account {
  id: ID;
  email: string; // always lower-case
  name: string;
  /** Can sign in with Google. */
  google: boolean;
  /** Can sign in with a password. */
  hasPassword: boolean;
  familyIds: ID[];
}

/** When two people changed the same field at once, the value that lost is kept here. */
export interface EditHistory {
  at: number;
  field: string;
  value: unknown;
}

export type MemberKind = 'account' | 'profile';
export type MemberStatus = 'active' | 'invited' | 'memorial';

export interface EmergencyInfo {
  allergies?: string;
  conditions?: string;
  medicines?: string;
  doctor?: string;
  contacts?: string;
}

export interface Member {
  id: ID;
  kind: MemberKind;
  /** Set once an account member has signed in and joined. */
  accountId?: ID;
  email?: string;
  fullName: string;
  /** What the family calls them: "Papa", "Dadi". Optional. */
  relation?: string;
  gender?: Gender;
  /** "1958-03-21" or a year only ("1944") when the exact date is unknown. */
  dob?: string;
  phone?: string;
  bloodGroup?: string;
  ids: Partial<Record<IdKind, string>>;
  emergency?: EmergencyInfo;
  status: MemberStatus;
  isPet?: boolean;
  /** For an invited member: the link to join (it holds the invite's secret, so it lives only inside the family's locked records). */
  inviteLink?: string;
  /** The server's id for the invite. */
  inviteId?: string;
  addedBy?: ID;
  createdAt: number;
  history?: EditHistory[];
}

export type Scope = 'personal' | 'common';

/** Fields every private-able item shares, so one visibility rule covers them all. */
export interface Ownable {
  id: ID;
  /** The member it belongs to. Undefined for common (whole-family) items. */
  ownerId?: ID;
  /** "Only me": visible only to the member who saved it. */
  onlyMe: boolean;
  createdBy: ID;
  createdAt: number;
  updatedAt: number;
  /** Soft delete: kept for 30 days in Recently deleted. */
  deletedAt?: number;
  deletedBy?: ID;
  history?: EditHistory[];
}

export type FileKind = 'image' | 'pdf' | 'doc' | 'sample';

export interface FileRef {
  id: ID;
  name: string;
  mime: string;
  size: number;
  kind: FileKind;
  /** The file's own key (base64). The file is stored and uploaded encrypted with it. */
  key?: string;
  /** The family whose folder holds it on the server. */
  familyId?: ID;
  /** Which version of the document this page belongs to (see DocVersion). Absent: the first version. */
  versionId?: ID;
}

/**
 * Another copy of the same paper, kept on the same document: a masked
 * Aadhaar, the PVC card, the e-Aadhaar PDF, a self-attested photocopy.
 * Its pages are the document's files carrying this version's id. The
 * first version (files without a version id) has the id MAIN_VERSION.
 */
export interface DocVersion {
  id: ID;
  label: string;
  addedAt: number;
  addedBy: ID;
}

export const MAIN_VERSION = 'main';

export interface DocItem extends Ownable {
  templateId: string;
  title: string;
  description?: string;
  scope: Scope;
  number?: string;
  issueDate?: string;
  expiryDate?: string;
  /** Where the paper original is kept: "Steel almari, top shelf". */
  original?: string;
  /** For accounts, deposits, policies and investments: who is the nominee. */
  nominee?: string;
  files: FileRef[];
  /** Members who muted reminders for this document. */
  mutedBy: ID[];
  /** Every version, in order, when there is more than one (or the first was renamed). */
  versions?: DocVersion[];
  /** The family vehicle this paper belongs to (RC, insurance, service record). */
  vehicleId?: ID;
  /** The bank account this paper belongs to (cancelled cheque, passbook, statement). */
  accountId?: ID;
}

/** One labelled password: "Login password", "Profile password", "MPIN". */
export interface SecretEntry {
  id: ID;
  label: string;
  value: string;
}

/**
 * A username with one or more passwords. Banks give several: SBI net banking
 * has one user ID with a login, a profile and a transaction password.
 */
export interface Credential {
  id: ID;
  /** "Net banking", "Mobile app (YONO)". */
  label: string;
  username?: string;
  secrets: SecretEntry[];
}

export interface LoginItem extends Ownable {
  title: string;
  username?: string;
  password?: string;
  /** More passwords for the same login: a transaction PIN, a profile password. */
  extraSecrets?: SecretEntry[];
  website?: string;
  notes?: string;
  kind: 'login' | 'wifi';
}

export type BankAccountType = 'savings' | 'current' | 'salary' | 'nre' | 'nro' | 'other';

export interface BankAccount extends Ownable {
  bank: string;
  holder?: string;
  type: BankAccountType;
  accountNumber: string;
  ifsc?: string;
  branch?: string;
  customerId?: string;
  /** Net banking, the bank's app, a corporate login: each with its own user ID and passwords. */
  credentials?: Credential[];
  /** Before credentials (Nov 2026): one net-banking ID and password. Read through bankCredentials(). */
  netbankingId?: string;
  netbankingPassword?: string;
  registeredMobile?: string;
  nominee?: string;
  upiIds?: string;
  notes?: string;
}

export type CardType = 'debit' | 'credit' | 'prepaid' | 'forex';
export type CardNetwork = 'visa' | 'mastercard' | 'rupay' | 'amex' | 'diners' | 'jcb' | 'other';

export interface CardItem extends Ownable {
  type: CardType;
  bank: string;
  /** "Shopping card", "Travel card". */
  nickname?: string;
  nameOnCard?: string;
  number: string;
  network: CardNetwork;
  /** "MM/YY" */
  expiry?: string;
  cvv?: string;
  pin?: string;
  /** Debit cards may point at one of the owner's accounts. */
  linkedAccountId?: ID;
  /** Credit cards only. */
  creditLimit?: number;
  statementDay?: number;
  dueDay?: number;
  mutedBy: ID[];
}

export type VehicleKind = 'car' | 'bike' | 'scooter' | 'tractor' | 'commercial' | 'other';

/** A family vehicle: its RC, insurance, PUC, bills and service records sit under it. Common to the family. */
export interface Vehicle extends Ownable {
  /** "Swift Dzire", "Activa". */
  name: string;
  kind: VehicleKind;
  /** The number plate, without spaces: "DL3CAB1234". */
  number?: string;
  /** The member the RC is in the name of (shown only; it does not limit who sees it). */
  registeredTo?: ID;
  /** Runs on a battery: no PUC to keep. */
  electric?: boolean;
  notes?: string;
}

export interface SecureNote extends Ownable {
  title: string;
  body: string;
}

export type Repeat = 'none' | 'monthly' | 'half-yearly' | 'yearly';

export interface Task {
  id: ID;
  title: string;
  note?: string;
  /** Empty = anyone in the family. */
  assignees: ID[];
  /** ISO date-time, local: "2026-11-14T18:00". */
  dueAt?: string;
  repeat: Repeat;
  linkedDocId?: ID;
  done: boolean;
  doneAt?: number;
  doneBy?: ID;
  createdBy: ID;
  createdAt: number;
  /** Older versions: when "Send a polite reminder" was tapped. It reached nobody (22 Dec 2026), so it is no longer written. */
  lastNudgedAt?: number;
  /** A repeating task, once done: the task made for its next time round (so it is made once). */
  nextTaskId?: ID;
  /**
   * The day of the month a repeat keeps to, carried from one time round to
   * the next, so a task on the 31st stays on the 31st after a short month.
   * Missing: the due date's own day.
   */
  repeatDay?: number;
  deletedAt?: number;
  deletedBy?: ID;
  history?: EditHistory[];
}

export interface Contact {
  id: ID;
  name: string;
  role: string;
  phone: string;
  notes?: string;
  createdBy: ID;
  createdAt: number;
  history?: EditHistory[];
}

export type ActivityKind =
  | 'added'
  | 'changed'
  | 'deleted'
  | 'restored'
  | 'shared'
  | 'privacy'
  | 'member'
  | 'task';

export interface ActivityEntry {
  id: ID;
  at: number;
  by: ID; // member id
  kind: ActivityKind;
  text: string;
  /** Their name when it happened, shown once they have left the family (19 Dec 2026). Older entries have none. */
  byName?: string;
}

export interface ReminderPrefs {
  /** Mute reminders about other people's and common documents. */
  familyMuted: boolean;
  /** Category ids muted for other people's and common documents. */
  mutedCategories: string[];
}

export type PersonalSharing = 'family' | 'private';

export interface RemovalRequest {
  memberId: ID;
  requestedBy: ID;
  at: number;
}

export interface Family {
  id: ID;
  name: string;
  createdAt: number;
  createdBy: ID; // account id
  personalSharing: PersonalSharing;
  members: Member[];
  documents: DocItem[];
  logins: LoginItem[];
  bankAccounts: BankAccount[];
  cards: CardItem[];
  notes: SecureNote[];
  /** Absent in families saved before vehicles existed (Nov 2026). */
  vehicles?: Vehicle[];
  tasks: Task[];
  contacts: Contact[];
  activity: ActivityEntry[];
  reminderPrefs: Record<ID, ReminderPrefs>;
  removalRequests: RemovalRequest[];
  /** Life-stage suggestions someone dismissed ("memberId:rule:year"). */
  dismissedNudges?: string[];
  /** The year on the nameplate ("Est. 1952"), when the family set it. Otherwise the eldest member's birth year. */
  establishedYear?: number;
  /** True for the built-in sample family. */
  isSample?: boolean;
  /** "local": kept on this phone only, never on Almari's server. Absent: kept in the cloud (and usually on the phone too). */
  storage?: 'local';
  /** For a phone-only family: which member the person on this phone is. */
  localViewerId?: ID;
}
