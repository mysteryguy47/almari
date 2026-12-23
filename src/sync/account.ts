/**
 * Signing in and out with Supabase Auth, and getting this device ready
 * afterwards. Screens call these; none of them touch Supabase directly.
 */
import type { EmailOtpType, Session, SupabaseClient, User } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import type { Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { normaliseEmail } from '@/domain/validation';
import { initCrypto } from '@/lib/crypto';
import { dropDraft } from '@/lib/paper-draft';
import { activePinReset, useApp } from '@/store/app-store';
import { flushSaves } from '@/store/persist-storage';
import { toast, useUi } from '@/store/ui-store';

import { CloudError } from './api';
import { noteKit } from './kit';
import { setGoogleSignInPending } from './oauth-flag';
import { api, deviceReady, separateClient, setGoneHandler, stopRealtime, supabase, syncNow, whileCheckingSignIn } from './runtime';
import type { CloudState } from './types';
import { checkDevice, setUpNewAccount, type DeviceState } from './vault';

const SITE_URL = (process.env.EXPO_PUBLIC_SITE_URL || 'https://almari.blackmonkey.in').replace(/\/+$/, '');

/**
 * Where links in emails and invites point. On a phone this is the web
 * address, not the app: a link has to work on whatever device it is opened on.
 */
export function appOrigin(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  return SITE_URL;
}

/** Where Google sends a phone back to: the app itself. Allowed in Supabase as almari://** */
export const NATIVE_REDIRECT = 'almari://auth/callback';

function friendly(error: { message?: string; code?: string; status?: number } | null | undefined): string {
  const code = error?.code ?? '';
  const text = error?.message ?? '';
  if (/Failed to fetch|NetworkError|Load failed|Network request failed/i.test(text)) return 'No internet. Connect and try again.';
  if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(text)) return 'Too many emails were sent just now. Wait a few minutes and try again.';
  if (code === 'over_request_rate_limit' || error?.status === 429) return 'Too many tries just now. Wait a minute and try again.';
  if (code === 'weak_password' || /password should be/i.test(text)) return 'Choose a stronger password: at least 8 characters, not a common one.';
  if (code === 'same_password') return 'That is your current password. Choose a new one.';
  if (code === 'email_address_invalid' || /invalid.*email|email.*invalid/i.test(text)) return 'This email does not look right';
  if (/Email address not authorized/i.test(text)) return 'Almari cannot send email to this address yet. Ask the Almari team to add it for the beta.';
  if (code === 'reauthentication_needed' || /reauthenticat/i.test(text)) return 'For safety, sign out and sign in again, then set the password.';
  return text || 'Something went wrong. Try again.';
}

/** Whether Almari's server answers within a few seconds. */
async function serverReachable(timeoutMs = 5000): Promise<boolean> {
  const base = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (!base) return true; // not configured: let the sign-in report that itself
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Any answer, even 401, means the server was reached.
    await fetch(`${base.replace(/\/+$/, '')}/auth/v1/health`, { signal: controller.signal, headers: { apikey: process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '' } });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- after any sign-in

const providersOf = (user: User): string[] => [
  ...new Set([...(user.identities ?? []).map((i) => i.provider), ...((user.app_metadata?.providers as string[] | undefined) ?? [])]),
];

function nameOf(user: User): string {
  const meta = user.user_metadata ?? {};
  return String(meta.full_name ?? meta.name ?? user.email?.split('@')[0] ?? '').trim();
}

function cloudFor(user: User, existing?: CloudState): CloudState {
  const providers = providersOf(user);
  return {
    keyring: [], currentVersion: 0, familyKeys: {}, memberships: {}, sync: {},
    ...existing,
    userId: user.id,
    email: normaliseEmail(user.email ?? ''),
    name: existing?.name || nameOf(user),
    google: providers.includes('google'),
    hasPassword: providers.includes('email') || user.user_metadata?.has_password === true,
  };
}

/** What the device-setup screen shows when this device needs letting in. */
export const useDeviceSetup = (() => {
  let last: DeviceState | null = null;
  return { get: () => last, set: (s: DeviceState | null) => (last = s) };
})();

let settingUp: Promise<void> | null = null;
let settingKeys: Promise<void> | null = null;

/**
 * Sets up the cloud state for whoever just signed in, and this device's keys.
 * Calls that overlap share one run.
 */
export function afterSignIn(): Promise<void> {
  settingUp ??= setUpAfterSignIn().finally(() => {
    settingUp = null;
  });
  return settingUp;
}

async function setUpAfterSignIn(): Promise<void> {
  const { data } = await supabase().auth.getUser();
  const user = data.user;
  if (!user) throw new CloudError('The sign-in did not finish. Try again.');
  await initCrypto();
  const s = useApp.getState();
  // Never switch accounts behind the person's back: this device's papers and keys belong to the
  // account already on it. Someone else's sign-in (another account typed in, or a link made for
  // another account) is undone, and nothing here is wiped or opened.
  if (s.cloud && s.cloud.userId !== user.id) {
    await supabase().auth.signOut({ scope: 'local' }).catch(() => undefined);
    throw new CloudError(`Almari on this device belongs to ${s.cloud.email}. Sign in as that account, or sign out of it first in Settings.`);
  }
  // Signing in never opens the app lock. After "Forgot your PIN?", signing in again as the same
  // account lets the person choose a new PIN (the lock screen asks for it).
  const reset = activePinReset(s.device);
  if (reset && reset.userId === user.id) {
    // Re-test N15: a PIN reset by signing in is told to the account's other devices and limited to
    // five a day. Without the server's yes (offline, too many, a removed device) there is no new PIN.
    try {
      await api().notePinReset(s.device.deviceId);
    } catch (e) {
      throw new CloudError(e instanceof CloudError && e.offline ? 'No internet. Connect, then sign in again to choose a new PIN.' : (e as Error).message);
    }
    useApp.getState().markPinResetVerified();
  }
  useApp.setState((d) => {
    d.cloud = cloudFor(user, d.cloud);
    d.device.noAccount = false;
  });

  await settingKeys?.catch(() => undefined); // one from before this sign-in may not have been allowed yet
  await setUpKeys();
}

/**
 * This device's keys for the account that is signed in on it. It also takes up a set-up that stopped
 * half way (the connection dropped, or the app was closed), when Almari opens again and on "Set up
 * this device", which said "Checking…" for ever then (22 Dec 2026). It is not a sign-in: a forgotten
 * PIN waits for a real one (setUpAfterSignIn). Calls that overlap share one run, so a new account
 * never gets two sets of keys.
 */
export function setUpKeys(): Promise<void> {
  settingKeys ??= makeOrCheckKeys().finally(() => {
    settingKeys = null;
  });
  return settingKeys;
}

async function makeOrCheckKeys(): Promise<void> {
  await initCrypto();
  const { cloud, device } = useApp.getState();
  if (!cloud) return;
  const state = await checkDevice(api(), cloud.userId, device.deviceId, cloud.keyring);
  useDeviceSetup.set(state);
  // Let in meanwhile (the waiting screen asks at the same time): the keys that brought stay as they are.
  const untouched = () => useApp.getState().cloud?.keyring === cloud.keyring;
  if (state.status === 'new-account') {
    const keys = await setUpNewAccount(api(), cloud.userId, cloud.keyring, async (keyring) => {
      useApp.setState((d) => {
        if (d.cloud && !d.cloud.keyring.length) d.cloud.keyring = keyring;
      });
      await flushSaves();
    });
    useApp.setState((d) => {
      if (d.cloud) Object.assign(d.cloud, keys);
    });
  } else if (untouched()) {
    useApp.setState((d) => {
      if (!d.cloud) return;
      d.cloud.keyring = state.status === 'ready' ? state.keyring : state.partialKeyring;
      d.cloud.currentVersion = state.currentVersion;
      if (state.status === 'ready') noteKit(d.cloud, state);
    });
  }
  if (deviceReady()) await syncNow();
}

/** Where to go once signed in. */
export function nextRoute(): Href {
  const s = useApp.getState();
  const pendingInvite = useUi.getState().pendingInvite;
  const localFamilies = Object.values(s.families).filter((f) => f.storage === 'local').length;
  if (!s.cloud) return s.device.noAccount || localFamilies ? (localFamilies ? (s.device.pinHash ? '/' : pinOrSetupStep()) : '/start/you') : '/welcome';
  if (!deviceReady()) return '/setup/device';
  if (pendingInvite) return { pathname: '/join/[id]', params: { id: pendingInvite.id } };
  if (Object.keys(s.cloud.memberships).length === 0 && localFamilies === 0) return '/start/you';
  if (!s.device.pinHash) return pinOrSetupStep();
  return '/';
}

/**
 * This person already has a family of their own on this device (not the sample), so setup's first
 * two steps are behind them. Going back to them must not make a second family (re-test N6).
 */
export function hasOwnFamily(): boolean {
  const s = useApp.getState();
  return Object.keys(s.cloud?.memberships ?? {}).length > 0 || Object.values(s.families).some((f) => f.storage === 'local' && !f.isSample);
}

/**
 * First-run setup is over on this device: its PIN is set and no step is waiting. Steps 3 and 4
 * then open Home (Back, the browser's Forward button, a typed address), not the step again.
 */
export function setupIsOver(): boolean {
  const { pinHash, setupStep } = useApp.getState().device;
  return !!pinHash && !setupStep;
}

/** Before the PIN, any setup step still unanswered (reopened mid-setup). */
export function pinOrSetupStep(): Href {
  const step = useApp.getState().device.setupStep;
  return step ? `/start/${step}` : '/start/pin';
}

// ---------------------------------------------------------------- email and password

export type SignUpOutcome = { status: 'signed-in' } | { status: 'check-email' } | { status: 'error'; message: string };

export async function signUp(name: string, email: string, password: string): Promise<SignUpOutcome> {
  const { data, error } = await supabase().auth.signUp({
    email: normaliseEmail(email),
    password,
    options: { emailRedirectTo: `${appOrigin()}/auth/callback`, data: { full_name: name.trim() } },
  });
  if (error) return { status: 'error', message: friendly(error) };
  if (data.session) {
    await afterSignIn();
    return { status: 'signed-in' };
  }
  // Same words whether or not the email already has an account, so nobody can probe for accounts.
  return { status: 'check-email' };
}

export async function resendConfirmation(email: string): Promise<string | null> {
  const { error } = await supabase().auth.resend({ type: 'signup', email: normaliseEmail(email), options: { emailRedirectTo: `${appOrigin()}/auth/callback` } });
  return error ? friendly(error) : null;
}

export type SignInOutcome =
  | { status: 'ok' }
  | { status: 'wrong' }
  | { status: 'unconfirmed' }
  | { status: 'error'; message: string };

/**
 * Email and password. Repeated guessing is held back by Supabase Auth's own
 * limit on sign-in attempts per IP address (it answers 429, shown as "Too
 * many tries just now"). There is deliberately no per-email pause: anyone
 * could trigger one for someone else's email and shut them out.
 */
export async function signIn(email: string, password: string): Promise<SignInOutcome> {
  const address = normaliseEmail(email);
  const { error } = await supabase().auth.signInWithPassword({ email: address, password });
  if (error) {
    if (error.code === 'email_not_confirmed') return { status: 'unconfirmed' };
    if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message)) return { status: 'wrong' };
    return { status: 'error', message: friendly(error) };
  }
  await afterSignIn();
  return { status: 'ok' };
}

export type GoogleOutcome =
  | { status: 'redirecting' } // the web page is on its way to Google
  | { status: 'signed-in' } // a phone came back signed in
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

const firstParam = (v: unknown): string | undefined => (typeof v === 'string' ? v : Array.isArray(v) ? firstParam(v[0]) : undefined);

/**
 * On the web the page goes to Google and comes back to /auth/callback. On a
 * phone Google opens in an in-app browser and returns to almari://auth/callback,
 * and the sign-in finishes here, without an Android client ID or SHA-1 key.
 */
export async function signInWithGoogle(): Promise<GoogleOutcome> {
  const queryParams = { prompt: 'select_account' };
  if (Platform.OS === 'web') {
    const { error } = await supabase().auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${appOrigin()}/auth/callback`, queryParams } });
    return error ? { status: 'error', message: friendly(error) } : { status: 'redirecting' };
  }
  // Making the Google link needs no network, so offline the browser used to open onto nothing (seen on a
  // tester in airplane mode). Ask the server first and say plainly when there is no internet.
  if (!(await serverReachable())) return { status: 'error', message: 'No internet. Signing in needs a connection; once you are in, Almari works offline.' };
  const { data, error } = await supabase().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: NATIVE_REDIRECT, skipBrowserRedirect: true, queryParams },
  });
  if (error || !data?.url) return { status: 'error', message: friendly(error) };
  setGoogleSignInPending(true);
  try {
    const result = await WebBrowser.openAuthSessionAsync(data.url, NATIVE_REDIRECT);
    if (result.type !== 'success') return { status: 'cancelled' };
    const { queryParams: back } = Linking.parse(result.url);
    const done = await finishRedirect({
      code: firstParam(back?.code), error: firstParam(back?.error), error_code: firstParam(back?.error_code), error_description: firstParam(back?.error_description),
    });
    if (done.status === 'error') return { status: 'error', message: done.message };
    await afterSignIn();
    return { status: 'signed-in' };
  } catch (e) {
    return { status: 'error', message: friendly(e as Error) };
  } finally {
    setGoogleSignInPending(false);
  }
}

export async function sendPasswordReset(email: string): Promise<string | null> {
  // On a phone the link comes back into the app, which holds this request's one-time secret (PKCE).
  // With the token-hash email templates (docs/DEPLOY.md, step D) it opens the website instead, on any device.
  const redirectTo = Platform.OS === 'web' ? `${appOrigin()}/auth/reset` : 'almari://auth/reset';
  const { error } = await supabase().auth.resetPasswordForEmail(normaliseEmail(email), { redirectTo });
  // A rate limit is worth saying; anything about the account itself is not (no probing for accounts).
  if (error && (error.status === 429 || /rate limit|network|fetch/i.test(error.message))) return friendly(error);
  return null;
}

/**
 * Finishes a link from an email or from Google: a PKCE code, or a token hash
 * (when the email templates use {{ .TokenHash }}). Returns what kind of link it was.
 */
/**
 * The words shown for an error that came back in a link. Only these fixed
 * sentences: text from the link itself is never shown, so a made-up link
 * cannot put its own message ("your account is suspended, call…") on our page.
 */
export function linkErrorMessage(code: string | undefined, error: string | undefined): string {
  if (code === 'otp_expired' || code === 'flow_state_expired' || code === 'flow_state_not_found') return 'This link has expired or was already used. Ask for a new one.';
  if (error === 'access_denied' || code === 'access_denied') return 'The sign-in was cancelled or not allowed. Try again.';
  if (code === 'email_not_confirmed') return 'Confirm your email first: open the link we sent when you signed up.';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') return 'Too many tries just now. Wait a few minutes and try again.';
  return 'This link did not work. Ask for a new one, or sign in.';
}

export type LinkResult =
  | { status: 'ok'; recovery: boolean }
  /** An email link, and no account on this device yet: say whose account it is and ask (acceptLinkSignIn or declineLinkSignIn). */
  | { status: 'ask'; email: string; recovery: boolean }
  /** A link for an account other than this device's: nothing here was touched, and that sign-in is ended. */
  | { status: 'other-account' }
  | { status: 'error'; message: string; confirmed?: boolean };

/** An email link's sign-in, kept on its own client until the person says the account is theirs. */
let heldLink: { client: SupabaseClient; session: Session } | null = null;

async function takeSession(session: Session): Promise<void> {
  const { error } = await supabase().auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (error) throw new CloudError(friendly(error));
}

/**
 * Finishes a link from an email or from Google. Re-test N16: the account is checked before this
 * device's own sign-in is touched. `expectedUserId` is the account already on this device, if any.
 */
export async function finishRedirect(
  params: { code?: string; token_hash?: string; type?: string; error?: string; error_code?: string; error_description?: string },
  expectedUserId?: string,
): Promise<LinkResult> {
  if (params.error || params.error_code || params.error_description) return { status: 'error', message: linkErrorMessage(params.error_code, params.error) };
  if (params.token_hash && params.type) {
    // Anyone can make such a link for their own account and send it to someone. It is opened on a
    // client of its own, and its sign-in moves to the app only once it is known to be the right one.
    const type = params.type as EmailOtpType;
    const client = separateClient();
    const { data, error } = await client.auth.verifyOtp({ token_hash: params.token_hash, type });
    if (error) {
      if (/fetch|network|load failed/i.test(error.message)) return { status: 'error', message: 'No internet. Connect, then open the link again.' };
      return { status: 'error', message: 'This link has expired or was already used. Ask for a new one.' };
    }
    if (!data.session || !data.user) return { status: 'error', message: 'Done. Now sign in on this device.', confirmed: true };
    const recovery = type === 'recovery';
    if (expectedUserId && data.user.id !== expectedUserId) {
      await client.auth.signOut({ scope: 'local' }).catch(() => undefined); // ends that sign-in on the server too
      return { status: 'other-account' };
    }
    if (!expectedUserId) {
      heldLink = { client, session: data.session };
      return { status: 'ask', email: data.user.email ?? '', recovery };
    }
    await takeSession(data.session);
    return { status: 'ok', recovery };
  }
  if (params.code) {
    // A Google or email-confirmation code works only with a secret this browser keeps (PKCE), in the
    // app's own client, so it is finished there. Family data waits meanwhile, and another account's
    // sign-in is ended at once and this device's own put back.
    const code = params.code;
    return whileCheckingSignIn(async (): Promise<LinkResult> => {
      const own = expectedUserId ? (await supabase().auth.getSession()).data.session : null;
      const { data, error } = await supabase().auth.exchangeCodeForSession(code);
      if (error) {
        if (/fetch|network|load failed/i.test(error.message)) return { status: 'error', message: 'No internet. Connect and try again.' };
        if (/code verifier|flow state|both auth code and code verifier/i.test(error.message)) {
          // A phone gets codes from Google only (confirmation emails open the website): begun twice, say.
          if (Platform.OS !== 'web') return { status: 'error', message: 'The sign-in did not finish. Try again.' };
          // Opened in another browser than the one that asked: the email is confirmed all the same.
          return { status: 'error', message: 'Done. Now sign in on this device.', confirmed: true };
        }
        return { status: 'error', message: 'This link has expired or was already used. Ask for a new one.' };
      }
      if (!data.session || !data.user) return { status: 'error', message: 'The sign-in did not finish. Try again.' };
      if (expectedUserId && data.user.id !== expectedUserId) {
        await supabase().auth.signOut({ scope: 'local' }).catch(() => undefined);
        if (own?.user.id === expectedUserId) await takeSession(own).catch(() => undefined);
        return { status: 'other-account' };
      }
      return { status: 'ok', recovery: false }; // the route that received the link knows whether it was a reset
    });
  }
  return { status: 'error', message: 'This link is incomplete. Open the whole link from the email.' };
}

/** "Yes, that is my email": the link's sign-in becomes this device's. */
export async function acceptLinkSignIn(): Promise<void> {
  const held = heldLink;
  heldLink = null;
  if (!held) throw new CloudError('This sign-in has run out. Open the link from the email again.');
  await takeSession(held.session);
}

/** "No, this is not me": the link's sign-in is ended, and nothing on this device changed. */
export async function declineLinkSignIn(): Promise<void> {
  const held = heldLink;
  heldLink = null;
  await held?.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
}

/** Sets a new password: after a reset link, or a Google user adding one in Settings. */
export async function setNewPassword(password: string): Promise<string | null> {
  const { error } = await supabase().auth.updateUser({ password, data: { has_password: true } });
  if (error) return friendly(error);
  useApp.setState((d) => {
    if (d.cloud) d.cloud.hasPassword = true;
  });
  return null;
}

/** Settings: a new password, checking the current one first when there is one. */
export async function changePassword(next: string, current?: string): Promise<string | null> {
  const email = useApp.getState().cloud?.email;
  if (!email) return 'Sign in first';
  if (current !== undefined) {
    const { error } = await supabase().auth.signInWithPassword({ email, password: current });
    if (error) {
      if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message)) return 'Your current password is not right';
      return friendly(error);
    }
  }
  return setNewPassword(next);
}

// ---------------------------------------------------------------- signing out

let signingOut: Promise<void> | null = null;

/**
 * Signs out and removes everything Almari keeps on this device. The family's copy on the server is
 * untouched. `gone`: the server has let this device go already (removed, or its account deleted).
 */
export function signOutAndForget(gone = false): Promise<void> {
  // One at a time: retiring this device can make a sync notice it was removed and ask again.
  signingOut ??= forgetThisDevice(gone).finally(() => {
    signingOut = null;
  });
  return signingOut;
}

async function forgetThisDevice(gone: boolean): Promise<void> {
  stopRealtime();
  // Cleared before anything else is asked of the server: if the app is closed now, nobody can sign in
  // here again to finish (22 Dec 2026).
  if (gone) await clearThisDevice();
  // This device's keys are about to be wiped, so it can no longer approve anyone: take it off
  // the account's device list. Best effort, and never long enough to hold up signing out offline.
  else if (useApp.getState().cloud && deviceReady()) {
    const retire = api().revokeDevice(useApp.getState().device.deviceId).catch(() => undefined);
    await Promise.race([retire, new Promise((r) => setTimeout(r, 4000))]);
  }
  await supabase().auth.signOut({ scope: 'local' }).catch(() => undefined);
  if (!gone) await clearThisDevice();
}

async function clearThisDevice(): Promise<void> {
  useApp.getState().clearLocal();
  useUi.getState().setSetupAbout(undefined); // and the setup answers kept through a reload (re-test N18)
  await dropDraft(); // and a paper's form kept while the camera was open
  useUi.getState().lock();
  await flushSaves();
}

/**
 * The account was deleted: on another of its devices, or here with the server's answer lost. A family
 * kept on this phone only stays, unless its person was told here that it goes too: this is its only copy.
 */
async function leaveDeletedAccount(): Promise<void> {
  useApp.getState().forgetAccount();
  const staying = Object.values(useApp.getState().families).map((f) => f.name);
  if (staying.length) {
    stopRealtime();
    await flushSaves();
    await supabase().auth.signOut({ scope: 'local' }).catch(() => undefined);
  } else await signOutAndForget(true);
  const kept = staying.length ? ` ${staying.join(' and ')} ${staying.length > 1 ? 'stay: they are' : 'stays: it is'} kept on this phone only.` : '';
  toast(`Your Almari account was deleted, so its papers have left this device.${kept}`, { tone: 'info' });
}

setGoneHandler((why) => {
  if (signingOut) return; // this device's own sign-out, which takes it off the account first
  if (why === 'deleted') void leaveDeletedAccount();
  else void signOutAndForget(true).then(() => toast('This device was removed from your account, so Almari’s data has left it.', { tone: 'warn' }));
});

/** On start-up: is the saved session still good, and for the same account? */
export async function resumeSession(): Promise<void> {
  const s = useApp.getState();
  const { data } = await supabase().auth.getSession();
  const user = data.session?.user;
  if (!user) return; // signed out (or never signed in): local data stays until someone signs in
  if (s.cloud && s.cloud.userId !== user.id) {
    // Another account's sign-in was left in this browser: end it, and keep this device's papers.
    await supabase().auth.signOut({ scope: 'local' }).catch(() => undefined);
    return;
  }
  if (!s.cloud) {
    await afterSignIn().catch(() => undefined);
    return;
  }
  useApp.setState((d) => {
    if (d.cloud) d.cloud = cloudFor(user, d.cloud);
  });
  if (deviceReady()) void syncNow();
  // Signed in, but its set-up did not finish (the connection dropped, or the app was closed): go on with it.
  else if (!useApp.getState().cloud?.pendingApproval) await setUpKeys().catch(() => undefined);
}
