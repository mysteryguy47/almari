/**
 * What a file really is, from its first bytes, so an empty file or a text
 * file renamed ".pdf" is turned away when it is added, not found broken the
 * day it is needed.
 */
import { extensionOf, fileKindOf, type Check } from './validation';

export type Sniffed = 'jpeg' | 'png' | 'webp' | 'heic' | 'gif' | 'pdf' | 'zip' | 'ole' | 'rtf' | 'text' | 'unknown';

/** How many bytes from the start are enough to tell (a PDF's header may sit a little way in). */
export const HEAD_BYTES = 1024;

const ascii = (head: Uint8Array, at: number, text: string) => [...text].every((ch, i) => head[at + i] === ch.charCodeAt(0));

export function sniff(head: Uint8Array): Sniffed {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head[0] === 0x89 && ascii(head, 1, 'PNG')) return 'png';
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return 'webp';
  if (ascii(head, 4, 'ftyp') && ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif'].some((b) => ascii(head, 8, b))) return 'heic';
  if (ascii(head, 0, 'GIF8')) return 'gif';
  // The PDF header may come after a little junk, as long as it is in the first kilobyte.
  for (let i = 0; i + 5 <= Math.min(head.length, HEAD_BYTES); i++) if (ascii(head, i, '%PDF-')) return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b && (head[2] === 3 || head[2] === 5 || head[2] === 7)) return 'zip';
  if ([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => head[i] === b)) return 'ole';
  if (ascii(head, 0, '{\\rtf')) return 'rtf';
  if (head.length && !head.includes(0)) return 'text';
  return 'unknown';
}

const IMAGES: Sniffed[] = ['jpeg', 'png', 'webp', 'heic'];

/** What each kind of name may really hold. A ".jpg" that is really a PNG is still a photo, so photos accept any photo. */
function allowed(ext: string, kind: ReturnType<typeof fileKindOf>): Sniffed[] {
  if (kind === 'image') return IMAGES;
  if (kind === 'pdf') return ['pdf'];
  switch (ext) {
    case 'docx': case 'xlsx': case 'pptx': case 'odt': return ['zip'];
    case 'doc': case 'xls': case 'ppt': return ['ole', 'zip', 'rtf']; // old Office, or a newer file with an old name
    case 'rtf': return ['rtf'];
    case 'txt': return ['text', 'rtf'];
    default: return ['zip', 'ole', 'rtf', 'text'];
  }
}

const WHAT: Record<string, string> = { image: 'photo', pdf: 'PDF', doc: 'document' };

/** Whether the file's first bytes match what its name says; an empty file never does. */
export function checkSignature(file: { name: string; mime?: string; size: number }, head: Uint8Array): Check & { sniffed?: Sniffed } {
  if (file.size === 0 || head.length === 0) return { level: 'error', message: 'This file is empty (0 bytes). Pick the file again, or another copy of it.' };
  const kind = fileKindOf(file.name, file.mime);
  const sniffed = sniff(head);
  if (!kind) return { level: 'ok', sniffed };
  if (!allowed(extensionOf(file.name), kind).includes(sniffed)) {
    return { level: 'error', message: `This is not a real ${WHAT[kind]}, though its name says so. It may be damaged, or a different file renamed.`, sniffed };
  }
  return { level: 'ok', sniffed };
}
