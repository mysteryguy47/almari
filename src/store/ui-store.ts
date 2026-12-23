/**
 * Short-lived UI state that is never saved: whether the app is locked, the
 * grace window after a fingerprint or PIN check, toasts, and the Add sheet.
 */
import { create } from 'zustand';

import type { Gender } from '@/domain/types';
import type { Moment } from '@/lib/moment';
import { loadSealed, saveSealed } from '@/lib/sealed-storage';
import { moment } from '@/lib/steady-clock';

/**
 * An invite link opened before signing in. Kept in this browser for a day, so
 * it survives the sign-up email (which opens a new tab) and the Google
 * redirect. It is useless without signing in as the invited email, and is kept
 * sealed with the device key, never readable in the browser's storage (re-test N32).
 */
export interface PendingInvite {
  id: string;
  secret: string;
}

const INVITE_KEY = 'almari:pending-invite';
const INVITE_TTL_MS = 86_400_000;

function savePendingInvite(invite: PendingInvite | undefined) {
  void saveSealed('local', INVITE_KEY, invite ? JSON.stringify({ id: invite.id, secret: invite.secret, at: Date.now() }) : undefined);
}

async function restorePendingInvite(): Promise<void> {
  const text = await loadSealed('local', INVITE_KEY);
  if (!text) return;
  try {
    const saved = JSON.parse(text) as Partial<PendingInvite> & { at?: number };
    if (typeof saved.id !== 'string' || typeof saved.secret !== 'string' || typeof saved.at !== 'number' || Date.now() - saved.at > INVITE_TTL_MS) {
      return savePendingInvite(undefined);
    }
    // An invite opened in this page meanwhile wins.
    if (!useUi.getState().pendingInvite) useUi.setState({ pendingInvite: { id: saved.id, secret: saved.secret } });
  } catch {
    savePendingInvite(undefined);
  }
}

/**
 * First-run answers, kept through a reload (phones reload background tabs often, re-test N18):
 * sealed in this tab's session storage, never in the page address. `confirmed` once "Continue"
 * was tapped on step 1; before that they are only what was typed.
 */
const SETUP_KEY = 'almari:setup';

export interface SetupDraft {
  about: SetupAbout;
  confirmed: boolean;
}

export function saveSetupDraft(draft: SetupDraft | undefined): Promise<void> {
  return saveSealed('session', SETUP_KEY, draft ? JSON.stringify(draft) : undefined);
}

export async function loadSetupDraft(): Promise<SetupDraft | undefined> {
  const text = await loadSealed('session', SETUP_KEY);
  if (!text) return undefined;
  try {
    const saved = JSON.parse(text) as { about?: Partial<SetupAbout>; confirmed?: unknown };
    const a = saved.about;
    if (!a || typeof a.fullName !== 'string') return undefined;
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    return {
      about: { fullName: a.fullName, dob: str(a.dob), gender: str(a.gender) as Gender | undefined, phone: str(a.phone) },
      confirmed: saved.confirmed === true,
    };
  } catch {
    return undefined;
  }
}

/** After a fingerprint or PIN, how long it is not asked for again before showing a secret. */
export const REAUTH_GRACE_MS = 2 * 60 * 1000;
/** Away for longer than this, Almari locks. */
export const LOCK_AFTER_AWAY_MS = 60 * 1000;

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'warn';
  action?: { label: string; onPress: () => void };
}

interface UiState {
  locked: boolean;
  /** When the person last proved who they are (fingerprint or PIN), on a clock they cannot change (steady-clock.ts). */
  provedAt?: Moment;
  toast?: Toast;
  addOpen: boolean;
  /** A pending "prove it's you" request (fingerprint or PIN), answered by ReauthHost. */
  reauth?: { reason: string; resolve: (ok: boolean) => void };
  lock(): void;
  unlock(): void;
  showToast(text: string, opts?: Partial<Omit<Toast, 'id' | 'text'>>): void;
  hideToast(id: number): void;
  setAddOpen(open: boolean): void;
  requestReauth(reason: string): Promise<boolean>;
  finishReauth(ok: boolean): void;
  pendingInvite?: PendingInvite;
  setPendingInvite(invite: PendingInvite | undefined): void;
  /**
   * The email typed on one sign-in screen, handed to the next (Forgot
   * password?) in memory, so it never goes into the page address, the
   * browser history or a server log.
   */
  authEmail?: string;
  setAuthEmail(email: string | undefined): void;
  /**
   * First-run answers ("About you") on their way to the family step. Kept in
   * memory, not the page address: a name, birth date and mobile in the URL end
   * up in the browser history and in server logs.
   */
  setupAbout?: SetupAbout;
  setSetupAbout(about: SetupAbout | undefined): void;
}

export interface SetupAbout {
  fullName: string;
  dob?: string;
  gender?: Gender;
  phone?: string;
}

let toastId = 0;

export const useUi = create<UiState>()((set) => ({
  locked: true,
  addOpen: false,
  pendingInvite: undefined,
  setPendingInvite: (invite) => {
    savePendingInvite(invite);
    set({ pendingInvite: invite });
  },
  setAuthEmail: (email) => set({ authEmail: email }),
  setSetupAbout: (about) => {
    void saveSetupDraft(about ? { about, confirmed: true } : undefined);
    set({ setupAbout: about });
  },
  lock: () =>
    set((s) => {
      // "Is it you?" was open: that is a no. Whoever unlocks Almari asks for the secret again.
      s.reauth?.resolve(false);
      // A message still up ("Deleted. Undo") would stay in front of the PIN screen.
      return { locked: true, provedAt: undefined, reauth: undefined, toast: undefined };
    }),
  unlock: () => set({ locked: false, provedAt: moment() }),
  showToast: (text, opts) => set({ toast: { id: ++toastId, text, tone: opts?.tone ?? 'info', action: opts?.action } }),
  hideToast: (id) => set((s) => (s.toast?.id === id ? { toast: undefined } : s)),
  setAddOpen: (open) => set({ addOpen: open }),
  requestReauth: (reason) =>
    new Promise<boolean>((resolve) => {
      useUi.getState().reauth?.resolve(false);
      set({ reauth: { reason, resolve } });
    }),
  finishReauth: (ok) =>
    set((s) => {
      s.reauth?.resolve(ok);
      return { reauth: undefined, provedAt: ok ? moment() : s.provedAt };
    }),
}));

export const toast = (text: string, opts?: Partial<Omit<Toast, 'id' | 'text'>>) => useUi.getState().showToast(text, opts);

/** The invite kept from before a reload or from another tab, once read back (it is sealed, so this takes a moment). */
export const pendingInviteRestored: Promise<void> = restorePendingInvite().catch(() => undefined);
