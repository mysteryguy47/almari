/**
 * Unlocked copies of papers on this phone (re-test N14).
 *
 * Papers are stored encrypted. To show, share, add or edit one, an unlocked copy is made in the
 * app's cache: the viewer's copies (cache/open), shared files (cache/share), and the copies the
 * camera, the photo and file pickers and the photo editor make in their own cache folders. Each
 * stays only while it is needed:
 * - at start nothing from before is needed, so all of them go (but the pages of a form that
 *   Android closed behind its camera or picker, which opens again: paper-draft);
 * - when the app locks, the viewer's copies go (they are made again after the PIN), and shares
 *   older than ten minutes (the app they went to has read them by then). A paper being added
 *   keeps its copies, so the form still saves after the PIN;
 * - once a paper is saved, the copies it was added from go.
 * Papers' images never enter the image library's disk cache (PAPER_IMAGE_CACHE), and whatever an
 * older version left there is cleared at start.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';

import { useUi } from '@/store/ui-store';

import { usePaperCopies } from './paper-copies';
import { draftWaiting } from './paper-draft';

export const OPEN_FOLDER = 'open';
export const SHARE_FOLDER = 'share';
const PICKER_FOLDERS = ['DocumentPicker', 'ImagePicker', 'ImageManipulator'];
const SHARE_GRACE_MS = 10 * 60_000;
/** Copies older versions shared straight from the cache's top folder ("pan.jpg"). */
const PAPER_FILE = /\.(jpe?g|png|webp|heic|heif|gif|bmp|pdf|docx?|xlsx?|almari)$/i;

/** For expo-image: papers are cached in memory only, never on disk. */
export const PAPER_IMAGE_CACHE = 'memory' as const;

function clearFolder(name: string, olderThan?: number): void {
  try {
    const dir = new Directory(Paths.cache, name);
    if (!dir.exists) return;
    if (olderThan === undefined) return dir.delete();
    for (const item of dir.list()) {
      if (item instanceof File && (item.lastModified ?? 0) >= olderThan) continue;
      item.delete();
    }
  } catch (e) {
    console.warn(`Could not clear cache/${name}`, e);
  }
}

function clearLooseCopies(): void {
  try {
    for (const item of new Directory(Paths.cache).list()) {
      if (item instanceof File && PAPER_FILE.test(item.name)) item.delete();
    }
  } catch (e) {
    console.warn('Could not clear old copies in the cache', e);
  }
}

/** At start: no copy from before is needed, except by a form that opens again. */
export async function clearAtStart(): Promise<void> {
  for (const name of [OPEN_FOLDER, SHARE_FOLDER]) clearFolder(name);
  clearLooseCopies();
  Image.clearDiskCache().catch(() => false);
  if (await draftWaiting()) return;
  for (const name of PICKER_FOLDERS) clearFolder(name);
}

/** When the app locks: the viewer's copies, and shares older than ten minutes. */
export function clearAtLock(now = Date.now()): void {
  clearFolder(OPEN_FOLDER);
  usePaperCopies.getState().next();
  clearFolder(SHARE_FOLDER, now - SHARE_GRACE_MS);
}

/** After a paper is saved: the copies it was added from (only ever inside the app's cache). */
export function forgetCopies(uris: string[]): void {
  const cache = Paths.cache.uri;
  for (const uri of uris) {
    if (!uri.startsWith(cache)) continue;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // gone already, or cleared at the next start
    }
  }
}

/** Clears at start, then whenever the app locks. Returns the stop function. */
export function startPaperCache(): () => void {
  void clearAtStart();
  return useUi.subscribe((state, prev) => {
    if (state.locked && !prev.locked) clearAtLock();
  });
}
