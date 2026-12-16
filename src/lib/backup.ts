/**
 * Backup files of the families kept on this device only (no account).
 *
 * A browser can clear a site's storage (Safari after 7 days without a visit,
 * unless Almari is on the Home Screen; Chrome when the phone is short of
 * space), and a phone-only family has no other copy. A backup file is that
 * copy: everything of those families, their papers' photos included, locked
 * with a key made from the family's 12 recovery words. Without the words the
 * file is useless, so it can sit in Downloads, a drive or an email to oneself.
 *
 * File: JSON { format: "almari-backup", version: 1, box }, where box is the
 * locked JSON { createdAt, families, files: { [fileId]: base64 of the bytes
 * as stored on the device } }. Stored file bytes are already locked with each
 * file's own key, which travels inside the families.
 */
import type { Family } from '@/domain/types';
import { backupFileKey, decryptBytes, encryptBytes, fromB64, fromUtf8, initCrypto, normaliseKitWords, toB64, utf8 } from '@/lib/crypto';
import { cipherStore } from '@/store/files';

const FORMAT = 'almari-backup';
const VERSION = 1;
const CONTEXT = 'almari-backup-v1';

interface Payload {
  createdAt: number;
  families: Family[];
  files: Record<string, string>;
}

export type ReadResult =
  | { ok: true; createdAt: number; families: Family[]; files: Record<string, string> }
  | { ok: false; reason: 'not-backup' | 'newer' | 'words' | 'wrong-words' | 'damaged' };

/** The families a backup covers: kept on this device only, not the sample. */
export function backupFamilies(families: Record<string, Family>): Family[] {
  return Object.values(families).filter((f) => f.storage === 'local' && !f.isSample);
}

/** The backup file's text. Files missing from this device are left out (and counted). */
export async function makeBackup(families: Family[], keyB64: string, now = Date.now()): Promise<{ text: string; missing: number }> {
  await initCrypto();
  const files: Record<string, string> = {};
  let missing = 0;
  for (const family of families) {
    for (const doc of family.documents) {
      for (const ref of doc.files) {
        const bytes = await cipherStore.read(ref.id);
        if (bytes) files[ref.id] = toB64(bytes);
        else missing++;
      }
    }
  }
  const payload: Payload = { createdAt: now, families, files };
  const box = encryptBytes(utf8(JSON.stringify(payload)), fromB64(keyB64), CONTEXT);
  return { text: JSON.stringify({ format: FORMAT, version: VERSION, box }), missing };
}

/** Opens a backup file with the recovery words. Nothing is changed on the device. */
export async function readBackup(text: string, typedWords: string): Promise<ReadResult> {
  let file: { format?: unknown; version?: unknown; box?: unknown };
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-backup' };
  }
  if (!file || file.format !== FORMAT || typeof file.box !== 'string') return { ok: false, reason: 'not-backup' };
  if (typeof file.version !== 'number' || file.version > VERSION) return { ok: false, reason: 'newer' };
  await initCrypto();
  const key = backupFileKey(normaliseKitWords(typedWords));
  if (!key) return { ok: false, reason: 'words' };
  let payload: Payload;
  try {
    payload = JSON.parse(fromUtf8(decryptBytes(file.box, key, CONTEXT))) as Payload;
  } catch (e) {
    // The lock only opens with the right key: a failure is the wrong words (or a damaged file).
    return { ok: false, reason: e instanceof SyntaxError ? 'damaged' : 'wrong-words' };
  }
  if (!Array.isArray(payload.families) || typeof payload.files !== 'object') return { ok: false, reason: 'damaged' };
  return { ok: true, createdAt: payload.createdAt, families: payload.families, files: payload.files };
}

/** Puts a backup's files back on this device (before its families are added). */
export async function restoreFiles(files: Record<string, string>): Promise<void> {
  for (const [id, b64] of Object.entries(files)) {
    if (!(await cipherStore.has(id))) await cipherStore.write(id, fromB64(b64));
  }
}

export function backupFileName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `almari-backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.almari`;
}

export const READ_PROBLEM: Record<Exclude<ReadResult, { ok: true }>['reason'], string> = {
  'not-backup': 'This is not an Almari backup file.',
  newer: 'This backup was made by a newer Almari. Update Almari, then try again.',
  words: 'Type all 12 recovery words, in order.',
  'wrong-words': 'These are not the recovery words this backup was saved with.',
  damaged: 'This backup file is damaged and cannot be opened.',
};
