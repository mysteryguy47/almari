/**
 * Getting a picked file ready to keep, on Android: an empty or fake file is
 * turned away, a HEIC photo becomes a JPEG (other phones and PDFs cannot use
 * HEIC), and a photo too big for the 10 MB limit is made smaller instead of
 * refused (108 to 200 MP cameras take 15 MB photos).
 */
import { File, FileMode } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { checkSignature, HEAD_BYTES } from '@/domain/file-signature';
import { fileKindOf, formatBytes, LIMITS } from '@/domain/validation';
import type { PickedFile } from '@/store/files';

import { fittedSizes, jpegName, type Prepared } from './prepare-shared';

export type { Prepared } from './prepare-shared';

function readHead(uri: string): Promise<Uint8Array> {
  const handle = new File(uri).open(FileMode.ReadOnly);
  return handle.readBytes(HEAD_BYTES).finally(() => handle.close());
}

/**
 * The size of the file as it is now. The photo picker re-encodes the photo it hands back but
 * still reports the size of the one in the gallery, so the file itself is asked first (the
 * production check of 18 Dec 2026 found a paper saying 4.0 MB for a 2.3 MB file).
 */
function sizeNow(picked: PickedFile): number {
  try {
    const file = new File(picked.uri);
    if (file.exists && file.size) return file.size;
  } catch {
    // A file the app cannot look at: the picker's figure is all there is.
  }
  return picked.size ?? 0;
}

export async function prepareFile(picked: PickedFile): Promise<Prepared> {
  const size = sizeNow(picked);
  const signature = checkSignature({ name: picked.name, mime: picked.mime, size }, size ? await readHead(picked.uri) : new Uint8Array());
  if (signature.level === 'error') return { error: signature.message! };
  const file = { ...picked, size };
  if (fileKindOf(file.name, file.mime) !== 'image') return { file };
  const heic = signature.sniffed === 'heic';
  if (!heic && size <= LIMITS.fileBytes) return { file };
  try {
    const original = await ImageManipulator.manipulate(file.uri).renderAsync();
    for (const target of fittedSizes(original.width, original.height, heic && size <= LIMITS.fileBytes)) {
      const context = ImageManipulator.manipulate(file.uri);
      if (target.width !== original.width) context.resize({ width: target.width, height: target.height });
      const saved = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: target.quality });
      const bytes = new File(saved.uri).size ?? 0;
      if (bytes && bytes <= LIMITS.fileBytes) {
        const note = size > LIMITS.fileBytes ? `Made the photo smaller to fit: ${formatBytes(size)} to ${formatBytes(bytes)}` : undefined;
        return { file: { uri: saved.uri, name: jpegName(file.name), mime: 'image/jpeg', size: bytes }, note };
      }
    }
  } catch {
    return { error: heic ? 'This HEIC photo could not be opened. Share it as a JPG instead.' : 'This photo could not be opened to make it smaller.' };
  }
  return { error: `This photo is ${formatBytes(size)} and could not be made small enough. The limit is 10 MB.` };
}
