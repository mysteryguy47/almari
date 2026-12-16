/**
 * Getting a picked file ready to keep, in the browser: an empty or fake file
 * is turned away, a HEIC photo becomes a JPEG where the browser can open it
 * (Safari) and is refused with a reason where it cannot (Chrome shows HEIC
 * as a blank), and a photo over the 10 MB limit is made smaller.
 */
import { checkSignature, HEAD_BYTES } from '@/domain/file-signature';
import { fileKindOf, formatBytes, LIMITS } from '@/domain/validation';
import type { PickedFile } from '@/store/files';

import { fittedSizes, jpegName, type Prepared } from './prepare-shared';

export type { Prepared } from './prepare-shared';

async function blobOf(picked: PickedFile): Promise<Blob> {
  return picked.blob ?? (await (await fetch(picked.uri)).blob());
}

function encode(bitmap: ImageBitmap, quality: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas is not available'));
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the photo'))), 'image/jpeg', quality));
}

export async function prepareFile(picked: PickedFile): Promise<Prepared> {
  const blob = await blobOf(picked);
  const size = blob.size;
  const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
  const signature = checkSignature({ name: picked.name, mime: picked.mime, size }, head);
  if (signature.level === 'error') return { error: signature.message! };
  const file = { ...picked, size, blob };
  if (fileKindOf(file.name, file.mime) !== 'image') return { file };
  const heic = signature.sniffed === 'heic';
  if (!heic && size <= LIMITS.fileBytes) return { file };
  let original: ImageBitmap;
  try {
    original = await createImageBitmap(blob);
  } catch {
    return {
      error: heic
        ? 'This browser cannot open HEIC photos, so it would show as a blank. Share it as a JPG, or on iPhone set Settings → Camera → Formats → Most Compatible.'
        : 'This photo could not be opened to make it smaller.',
    };
  }
  try {
    for (const target of fittedSizes(original.width, original.height, heic && size <= LIMITS.fileBytes)) {
      const bitmap = target.width === original.width ? original : await createImageBitmap(blob, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
      const out = await encode(bitmap, target.quality);
      if (bitmap !== original) bitmap.close();
      if (out.size <= LIMITS.fileBytes) {
        const note = size > LIMITS.fileBytes ? `Made the photo smaller to fit: ${formatBytes(size)} to ${formatBytes(out.size)}` : undefined;
        const name = jpegName(file.name);
        return { file: { uri: URL.createObjectURL(out), name, mime: 'image/jpeg', size: out.size, blob: new File([out], name, { type: 'image/jpeg' }) }, note };
      }
    }
  } finally {
    original.close();
  }
  return { error: `This photo is ${formatBytes(size)} and could not be made small enough. The limit is 10 MB.` };
}
