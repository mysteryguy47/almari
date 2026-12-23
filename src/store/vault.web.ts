/**
 * The web app's vault key (report H1): the PIN now locks the saved data itself.
 *
 * Everything Almari saves in the browser (the families, the account's keys, the sign-in) is
 * encrypted with one random vault key. That key is kept only in sealed boxes, in a small
 * header that is itself sealed with the browser's device key (device-key.web.ts):
 *
 * - pin:     sealed with a key made from the PIN by Argon2id (64 MB, 3 passes). Opening the
 *            app means typing the PIN; a wrong PIN simply fails to open the box.
 * - words:   sealed with a key made from the 12 recovery words (families without an account).
 * - account: sealed with a random secret only the server holds, and gives only to the same
 *            account signed in afresh, for a device that has not been removed.
 * - open:    before a PIN is set (first run, or the sample family only), the key itself, as
 *            safe as the device key alone (as before H1).
 *
 * Until the key is open, every read and write of saved data waits (kv.web.ts), so nothing of
 * the family's is decrypted, drawn or kept in memory. Locking again reloads the page, which
 * drops everything that was decrypted.
 *
 * Honest limit: a 4-digit PIN has 10,000 values. Someone who copies the browser's files can
 * try them all; Argon2id makes each try cost about a tenth of a second on a fast computer.
 */
import { attemptsLeft, carryPinWait, pinWaitLeft, pinWaitRemaining, startPinWait, type PinWait } from '@/domain/family-rules';
import { reloadNow } from '@/lib/reload.web';
import { steadyNow, type ClockReading } from '@/lib/steady-clock';
import { backupFileKey, fromB64, initCrypto, toB64, utf8 } from '@/lib/crypto';
import sodium from '@/lib/crypto/sodium';

import { isSealed, openLocal, sealLocal } from './device-key.web';
import { idbDelete, idbGet, idbKeys, idbSet } from './idb';

export const VAULT_LOCK = true;

const HEADER = '__vault';
const DEVICE_KEY = '__device_key';
const KEY_BYTES = 32;

/** Argon2id cost: 64 MB and 3 passes, about 0.1 s on a laptop and well under a second on a phone. */
export const PIN_KDF = { ops: 3, mem: 64 * 1024 * 1024 };

type ThemePref = 'system' | 'light' | 'dark';
type TextSizePref = 'normal' | 'large';

export interface AccountUnlock {
  userId: string;
  email: string;
  deviceId: string;
  box: string;
}

interface Header {
  v: 1;
  open?: string;
  pin?: { salt: string; ops: number; mem: number; box: string };
  words?: string;
  account?: AccountUnlock;
  failures: number;
  /** After five wrong PINs, how long no PIN is tried, on this page's steady clock (re-test N10). */
  wait?: PinWait;
  /** Older versions: the wait's end on the ordinary clock. Read once. */
  waitUntil?: number;
  theme?: ThemePref;
  textSize?: TextSizePref;
}

/** What the lock screen may know before anything is open. */
export interface VaultInfo {
  locked: boolean;
  account?: { email: string };
  hasWords: boolean;
  failures: number;
  wait?: PinWait;
  theme?: ThemePref;
  textSize?: TextSizePref;
}

export type PinResult = { status: 'ok' } | { status: 'wrong'; attemptsLeft: number } | { status: 'wait'; left: number };

interface SodiumPwhash {
  crypto_pwhash(len: number, password: Uint8Array, salt: Uint8Array, ops: number, mem: number, alg: number): Uint8Array;
  crypto_pwhash_ALG_ARGON2ID13: number;
  crypto_pwhash_SALTBYTES: number;
}
const pw = () => sodium as unknown as SodiumPwhash;

// ---------------------------------------------------------------- boxes

function seal(plain: Uint8Array, key: Uint8Array, label: string): string {
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const box = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, `almari-vault:${label}`, null, nonce, key);
  const out = new Uint8Array(nonce.length + box.length);
  out.set(nonce);
  out.set(box, nonce.length);
  return toB64(out);
}

function unseal(b64: string, key: Uint8Array, label: string): Uint8Array | null {
  try {
    const all = fromB64(b64);
    const n = sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, all.slice(n), `almari-vault:${label}`, all.slice(0, n), key);
  } catch {
    return null;
  }
}

function pinKey(pin: string, salt: Uint8Array, ops: number, mem: number): Uint8Array {
  return pw().crypto_pwhash(KEY_BYTES, utf8(pin), salt, ops, mem, pw().crypto_pwhash_ALG_ARGON2ID13);
}

/** The words' own key for the vault, apart from the one that locks backup files. */
function wordsKeyFrom(backupKey: Uint8Array): Uint8Array {
  return sodium.crypto_generichash(KEY_BYTES, backupKey, utf8('almari-vault-words-v1'));
}

// ---------------------------------------------------------------- the header

async function readHeader(): Promise<Header | null> {
  const stored = await idbGet<unknown>('kv', HEADER);
  if (stored === undefined || stored === null) return null;
  if (!isSealed(stored)) throw new Error('The saved lock is in an unknown form');
  const text = await openLocal(stored, HEADER);
  // The device key is gone (the browser cleared part of its storage): nothing saved can be opened.
  if (text === null) throw new Error('This browser no longer has the key to Almari’s saved data');
  return JSON.parse(text) as Header;
}

/**
 * A wait saved by another page (a reload, another tab) or by an older version, carried on to this
 * page's clock: what was left then is left now, and counts down from here (re-test N10). The time
 * Almari was closed does not count, so moving the computer's clock forward cannot end it.
 */
async function carryWait(h: Header, reading: ClockReading): Promise<Header> {
  const legacy = !h.wait && h.waitUntil ? pinWaitLeft(h.failures, h.waitUntil, Date.now()) : 0;
  const wait = legacy ? { left: legacy, at: reading.now, clock: reading.clock } : carryPinWait(h.failures, h.wait, reading);
  if (!h.wait && !h.waitUntil) return h;
  if (h.wait && wait && h.wait.clock === wait.clock) return h;
  const next: Header = { ...h, wait, waitUntil: undefined };
  await writeHeader(next);
  return next;
}

let header: Header | null = null;

async function writeHeader(next: Header): Promise<void> {
  await idbSet('kv', HEADER, await sealLocal(JSON.stringify(next), HEADER));
  header = next;
}

// ---------------------------------------------------------------- the key, and waiting for it

let vaultKey: Uint8Array | null = null;
let cryptoKey: CryptoKey | null = null;
let release: ((key: CryptoKey) => void) | null = null;
const opened = new Promise<CryptoKey>((resolve) => {
  release = resolve;
});

async function takeKey(key: Uint8Array): Promise<void> {
  vaultKey = key;
  cryptoKey = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
  release?.(cryptoKey);
}

/** The vault key, once it is open. Saved data waits for this. */
export function openedKey(): Promise<CryptoKey> {
  return cryptoKey ? Promise.resolve(cryptoKey) : opened;
}

export function isOpen(): boolean {
  return !!vaultKey;
}

// ---------------------------------------------------------------- starting

let starting: Promise<VaultInfo> | null = null;

/**
 * Reads the lock. With no PIN the vault opens at once; with one, it waits for unlockWithPin.
 * The first time, it moves data saved by an older version under a new vault key.
 */
export function startVault(): Promise<VaultInfo> {
  starting ??= (async () => {
    await initCrypto();
    header = await readHeader();
    if (!header) {
      const key = sodium.randombytes_buf(KEY_BYTES);
      await moveOldData(key);
      await writeHeader({ v: 1, open: toB64(key), failures: 0 });
    } else {
      header = await carryWait(header, steadyNow());
    }
    if (header!.open) await takeKey(fromB64(header!.open));
    return info();
  })();
  starting.catch(() => {
    starting = null;
  });
  return starting;
}

export function info(): VaultInfo {
  const h = header;
  return {
    locked: !vaultKey && !!h?.pin,
    account: h?.account ? { email: h.account.email } : undefined,
    hasWords: !!h?.words,
    failures: h?.failures ?? 0,
    wait: h?.wait,
    theme: h?.theme,
    textSize: h?.textSize,
  };
}

/** Sealed with the device key by versions before H1: opened once, sealed again with the vault key. */
async function moveOldData(key: Uint8Array): Promise<void> {
  const aes = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
  for (const name of await idbKeys('kv')) {
    if (name === DEVICE_KEY || name === HEADER) continue;
    const stored = await idbGet<unknown>('kv', name);
    let text: string | null = null;
    if (isSealed(stored)) text = await openLocal(stored, name);
    else if (typeof stored === 'string') text = stored;
    if (text === null) continue; // unreadable already; left as it is, as before
    await idbSet('kv', name, await sealWith(aes, text, name));
  }
}

// ---------------------------------------------------------------- saved values

export interface VaultSealed {
  v: 2;
  iv: Uint8Array;
  data: ArrayBuffer;
}

export function isVaultSealed(value: unknown): value is VaultSealed {
  return !!value && typeof value === 'object' && (value as VaultSealed).v === 2 && (value as VaultSealed).iv instanceof Uint8Array;
}

async function sealWith(key: CryptoKey, text: string, label: string): Promise<VaultSealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(label) as BufferSource }, key, utf8(text) as BufferSource);
  return { v: 2, iv, data };
}

export async function sealValue(text: string, label: string): Promise<VaultSealed> {
  return sealWith(await openedKey(), text, label);
}

export async function openValue(sealed: VaultSealed, label: string): Promise<string> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv as BufferSource, additionalData: utf8(label) as BufferSource }, await openedKey(), sealed.data);
  return new TextDecoder().decode(plain);
}

// ---------------------------------------------------------------- unlocking

/** Tries a PIN. Wrong PINs count, and after five the PIN pad waits (the same steps as before). */
export async function unlockWithPin(pin: string, reading = steadyNow()): Promise<PinResult> {
  const result = await checkPin(pin, reading);
  return result;
}

/**
 * Checks a PIN against the sealed key: used to open the vault, and to re-check the person
 * before showing a secret while it is open.
 */
export async function checkPin(pin: string, reading = steadyNow()): Promise<PinResult> {
  await initCrypto();
  const read = header ?? (await readHeader());
  if (!read?.pin) return { status: 'ok' };
  const h = await carryWait(read, reading);
  const left = pinWaitRemaining(h.failures, h.wait, reading);
  if (left > 0) {
    await keepWait(reading);
    return { status: 'wait', left };
  }
  const key = unseal(h.pin!.box, pinKey(pin, fromB64(h.pin!.salt), h.pin!.ops, h.pin!.mem), 'pin');
  if (key) {
    if (h.failures || h.wait || h.waitUntil) await writeHeader({ ...h, failures: 0, wait: undefined, waitUntil: undefined });
    if (!vaultKey) await takeKey(key);
    return { status: 'ok' };
  }
  const failures = h.failures + 1;
  const wait = startPinWait(failures, reading);
  await writeHeader({ ...h, failures, wait, waitUntil: undefined });
  return wait ? { status: 'wait', left: wait.left } : { status: 'wrong', attemptsLeft: attemptsLeft(failures) };
}

/**
 * Saves how much of a wait is left, so the time this page counted is kept if it is closed
 * (the lock screen calls it every few seconds while the PIN pad waits).
 */
export async function keepWait(reading = steadyNow()): Promise<void> {
  const h = header;
  if (!h?.wait) return;
  const wait = carryPinWait(h.failures, h.wait, reading);
  if (wait?.left === h.wait.left && wait.clock === h.wait.clock) return;
  await writeHeader({ ...h, wait });
}

/** A key found by the recovery words or the account, held until a new PIN is chosen. */
let recovered: Uint8Array | null = null;

/** The 12 recovery words of a family without an account. True when they open this vault. */
export async function recoverWithWords(words: string[]): Promise<boolean> {
  await initCrypto();
  const h = header ?? (await readHeader());
  const backupKey = backupFileKey(words);
  if (!h?.words || !backupKey) return false;
  const key = unseal(h.words, wordsKeyFrom(backupKey), 'words');
  if (!key) return false;
  recovered = key;
  return true;
}

/** The secret the server gave the same account, signed in again. True when it opens this vault. */
export async function recoverWithAccount(secret: string): Promise<boolean> {
  await initCrypto();
  const h = header ?? (await readHeader());
  if (!h?.account) return false;
  const key = unseal(h.account.box, fromB64(secret), 'account');
  if (!key) return false;
  recovered = key;
  return true;
}

/** What the server needs to hand back the account's secret for this device. */
export function accountUnlock(): AccountUnlock | undefined {
  return header?.account;
}

/**
 * Birth dates and mobile numbers in the families saved here, read with the key just recovered,
 * so a new PIN can be checked against them before the vault opens, as on Android (re-test N17).
 * `stateKey` names the saved app state. Nothing when it cannot be read: the general rules still apply.
 */
export async function recoveredPeople(stateKey: string): Promise<{ dob?: string; phone?: string }[]> {
  if (!recovered) return [];
  try {
    const stored = await idbGet<unknown>('kv', stateKey);
    if (!isVaultSealed(stored)) return [];
    const aes = await crypto.subtle.importKey('raw', recovered as BufferSource, 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: stored.iv as BufferSource, additionalData: utf8(stateKey) as BufferSource }, aes, stored.data);
    const saved = JSON.parse(new TextDecoder().decode(plain)) as { state?: { families?: Record<string, { members?: { dob?: unknown; phone?: unknown }[] }> } };
    return Object.values(saved.state?.families ?? {}).flatMap((f) =>
      (Array.isArray(f.members) ? f.members : []).map((m) => ({
        dob: typeof m.dob === 'string' ? m.dob : undefined,
        phone: typeof m.phone === 'string' ? m.phone : undefined,
      })),
    );
  } catch {
    return [];
  }
}

/** After the words or the account: the new PIN locks the vault, and it opens. */
export async function finishRecovery(newPin: string): Promise<void> {
  if (!recovered) throw new Error('Nothing was recovered');
  const key = recovered;
  recovered = null;
  await takeKey(key);
  await setPin(newPin);
}

// ---------------------------------------------------------------- changing the locks (vault open)

function requireOpen(): Uint8Array {
  if (!vaultKey || !header) throw new Error('Almari is locked');
  return vaultKey;
}

/** Sets or changes the PIN. The key is no longer kept open beside it. */
export async function setPin(pin: string): Promise<void> {
  await initCrypto();
  const key = requireOpen();
  const salt = sodium.randombytes_buf(pw().crypto_pwhash_SALTBYTES);
  const box = seal(key, pinKey(pin, salt, PIN_KDF.ops, PIN_KDF.mem), 'pin');
  const next: Header = { ...header!, pin: { salt: toB64(salt), ops: PIN_KDF.ops, mem: PIN_KDF.mem, box }, failures: 0, waitUntil: undefined };
  delete next.open;
  await writeHeader(next);
}

/** No PIN on this device (only the sample family is left): the key is kept open again. */
export async function removePin(): Promise<void> {
  const key = requireOpen();
  const next: Header = { ...header!, open: toB64(key), failures: 0, wait: undefined, waitUntil: undefined };
  delete next.pin;
  await writeHeader(next);
}

export function hasPin(): boolean {
  return !!header?.pin;
}

/** The recovery words (as the backup-file key they make) can open this vault; null forgets them. */
export async function setWordsKey(backupKey: Uint8Array | null): Promise<void> {
  await initCrypto();
  const key = requireOpen();
  const next: Header = { ...header! };
  if (backupKey) next.words = seal(key, wordsKeyFrom(backupKey), 'words');
  else delete next.words;
  if (next.words === header!.words) return;
  await writeHeader(next);
}

export function hasWordsKey(): boolean {
  return !!header?.words;
}

/**
 * Lets the account open this vault: a new random secret, which the caller must have stored on
 * the server (save) before it is used here. null forgets it (signed out).
 */
export async function setAccountKey(account: { userId: string; email: string; deviceId: string } | null, save?: (secret: string) => Promise<void>): Promise<void> {
  await initCrypto();
  const key = requireOpen();
  const next: Header = { ...header! };
  if (account && save) {
    const secret = sodium.randombytes_buf(KEY_BYTES);
    await save(toB64(secret));
    next.account = { ...account, box: seal(key, secret, 'account') };
  } else delete next.account;
  await writeHeader(next);
}

/** Whether the account's way back in is already saved, for this account and device. */
export function accountKeyFor(userId: string, deviceId: string, email: string): boolean {
  const a = header?.account;
  return !!a && a.userId === userId && a.deviceId === deviceId && a.email === email;
}

/** The person's look (light or dark, text size), kept where the lock screen can read it. */
export async function noteLook({ theme, textSize }: { theme: ThemePref; textSize?: TextSizePref }): Promise<void> {
  if (!header || (header.theme === theme && header.textSize === textSize)) return;
  const next = { ...header, theme };
  if (textSize === 'large') next.textSize = textSize;
  else delete next.textSize;
  await writeHeader(next);
}

// ---------------------------------------------------------------- locking and erasing

/**
 * Locks for real: saves what is waiting, then reloads, which drops everything decrypted.
 * With no PIN there is nothing to lock.
 */
export async function lockNow(flush: () => Promise<void>): Promise<void> {
  if (!header?.pin) return;
  await flush();
  reloadNow();
}

/** Erases everything Almari keeps in this browser: the saved data, the files, the lock. */
export async function eraseThisBrowser(): Promise<void> {
  for (const name of await idbKeys('kv')) await idbDelete('kv', name);
  for (const name of await idbKeys('files')) await idbDelete('files', name);
}
