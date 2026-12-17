/**
 * Fingerprint unlock, bound to a key in Android Keystore (re-test N12): turning it on keeps a random
 * secret in SecureStore behind a key that only a strong biometric opens, through a prompt tied to
 * that key (no weak face unlock). Android destroys the key when a fingerprint is added to the phone,
 * so a finger added later cannot open Almari: the PIN is needed, and fingerprint unlock is turned
 * on again from Settings.
 */
import * as LocalAuthentication from 'expo-local-authentication';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const KEY = 'almari.fingerprint';

const options = (prompt?: string): SecureStore.SecureStoreOptions => ({ requireAuthentication: true, ...(prompt ? { authenticationPrompt: prompt } : {}) });

const check = (secret: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `almari-fingerprint:${secret}`);

/** A fingerprint is set up on this phone, and its strong kind can guard a key. */
export async function fingerprintAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync()) && SecureStore.canUseBiometricAuthentication();
  } catch {
    return false;
  }
}

/** Asks for a fingerprint and keeps the secret behind it. The check to remember, or null if cancelled. */
export async function enrolFingerprint(prompt: string): Promise<string | null> {
  const secret = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    await SecureStore.setItemAsync(KEY, secret, options(prompt));
  } catch {
    return null;
  }
  return check(secret);
}

export type FingerprintResult = 'ok' | 'cancelled' | 'changed';

/**
 * 'ok': the fingerprint opened the key. 'changed': the key is gone, so a fingerprint was added or
 * removed on the phone since it was turned on (or it was never set up here). 'cancelled': the
 * prompt was dismissed or failed; the PIN still works.
 */
export async function checkFingerprint(prompt: string, expected: string | undefined): Promise<FingerprintResult> {
  if (!expected) return 'changed';
  try {
    const secret = await SecureStore.getItemAsync(KEY, options(prompt));
    if (secret === null) return 'changed';
    return (await check(secret)) === expected ? 'ok' : 'changed';
  } catch {
    return 'cancelled';
  }
}

export async function forgetFingerprint(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY, options()).catch(() => undefined);
}
