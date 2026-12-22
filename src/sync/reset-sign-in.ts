/**
 * "Forgot your PIN?" on the web, before anything saved can be opened (report H1).
 *
 * The app's own sign-in lives in the locked storage, so this signs the same account in again
 * on a separate client that keeps nothing: by a code sent to the account's email, or by
 * its password. Then it asks the server for this device's unlock secret (get_device_unlock),
 * which the server gives only to that account, for a device that has not been removed. The
 * session is closed straight after.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { normaliseEmail } from '@/domain/validation';

import { CloudApi } from './api';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;

let resetClient: SupabaseClient | null = null;

/** One client, under its own name, so its sign-in and sign-out never reach the app's own client. */
function client(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Almari is not connected to its server.');
  resetClient ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'almari-pin-reset' },
  });
  return resetClient;
}

/**
 * Whether this browser was removed from its account. It takes no sign-in and no PIN, so a lost
 * laptop is wiped at its lock screen (22 Dec 2026).
 */
export async function wasRemoved(deviceId: string): Promise<boolean> {
  try {
    return (await new CloudApi(client()).deviceGone(deviceId)) === 'removed';
  } catch {
    return false; // no internet: asked again when Almari next opens, and once it is unlocked
  }
}

export type ResetResult = { status: 'ok'; secret: string } | { status: 'wrong' | 'other-account' | 'removed' | 'error'; message: string };

/** Emails a one-time code (6 to 10 digits, the project's setting) to the account. Never makes an account. */
export async function sendResetCode(email: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await client().auth.signInWithOtp({ email: normaliseEmail(email), options: { shouldCreateUser: false } });
  if (!error) return { ok: true };
  if (/rate|seconds/i.test(error.message)) return { ok: false, message: 'A code was sent a moment ago. Wait a minute, then ask again.' };
  if (/fetch|network/i.test(error.message)) return { ok: false, message: 'No internet. A new PIN needs the internet once.' };
  return { ok: false, message: error.message };
}

async function secretFor(c: SupabaseClient, userId: string, expectedUserId: string, deviceId: string): Promise<ResetResult> {
  try {
    if (userId !== expectedUserId) return { status: 'other-account', message: 'That is a different account. Only the account that uses this device can open it.' };
    const secret = await new CloudApi(c).getDeviceUnlock(deviceId);
    return { status: 'ok', secret };
  } catch (e) {
    const message = (e as Error).message;
    if (/removed|never saved/i.test(message)) {
      return { status: 'removed', message: 'This device was removed from the account, so signing in cannot open it. Erase Almari here and sign in again.' };
    }
    return { status: 'error', message };
  } finally {
    await c.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
}

export async function resetWithCode(email: string, code: string, expectedUserId: string, deviceId: string): Promise<ResetResult> {
  const c = client();
  const { data, error } = await c.auth.verifyOtp({ email: normaliseEmail(email), token: code.replace(/\D/g, ''), type: 'email' });
  if (error || !data.user) {
    if (error && /fetch|network/i.test(error.message)) return { status: 'error', message: 'No internet. A new PIN needs the internet once.' };
    return { status: 'wrong', message: 'That code is wrong or has run out. Ask for a new one.' };
  }
  return secretFor(c, data.user.id, expectedUserId, deviceId);
}

export async function resetWithPassword(email: string, password: string, expectedUserId: string, deviceId: string): Promise<ResetResult> {
  const c = client();
  const { data, error } = await c.auth.signInWithPassword({ email: normaliseEmail(email), password });
  if (error || !data.user) {
    if (error && /fetch|network/i.test(error.message)) return { status: 'error', message: 'No internet. A new PIN needs the internet once.' };
    return { status: 'wrong', message: 'Wrong password. If you use Google to sign in, ask for a code instead.' };
  }
  return secretFor(c, data.user.id, expectedUserId, deviceId);
}
