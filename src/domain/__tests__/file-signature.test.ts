import { fittedSizes, jpegName } from '@/lib/prepare-shared';

import { checkSignature, sniff } from '../file-signature';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF');
const PNG = bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]);
const HEIC = bytes([0, 0, 0, 0x18], 'ftypheic', [0, 0, 0, 0], 'mif1heic');
const WEBP = bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ');
const PDF = bytes('%PDF-1.7\n');
const ZIP = bytes('PK', [3, 4, 20, 0]);
const OLE = bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const TEXT = bytes('Just some notes\n');

describe('what a picked file really is (report L1)', () => {
  it('tells the kinds apart from their first bytes', () => {
    expect([JPEG, PNG, HEIC, WEBP, PDF, ZIP, OLE, TEXT].map(sniff)).toEqual(['jpeg', 'png', 'heic', 'webp', 'pdf', 'zip', 'ole', 'text']);
    expect(sniff(bytes([0xef, 0xbb, 0xbf], '%PDF-1.4'))).toBe('pdf'); // a little junk before the header
    expect(sniff(bytes([0, 1, 2, 0]))).toBe('unknown');
  });

  it('turns away empty files', () => {
    expect(checkSignature({ name: 'empty.jpg', size: 0 }, new Uint8Array()).message).toMatch(/empty/);
  });

  it('turns away a file whose name lies about it', () => {
    expect(checkSignature({ name: 'notes.pdf', size: 16 }, TEXT).level).toBe('error');
    expect(checkSignature({ name: 'photo.jpg', size: 16 }, TEXT).level).toBe('error');
    expect(checkSignature({ name: 'letter.docx', size: 16 }, PDF).level).toBe('error');
    expect(checkSignature({ name: 'notes.pdf', size: 16 }, TEXT).message).toMatch(/not a real PDF/);
  });

  it('accepts real files, and a photo whose name gives the wrong photo type', () => {
    expect(checkSignature({ name: 'pan.jpg', size: 9 }, JPEG).level).toBe('ok');
    expect(checkSignature({ name: 'pan.jpg', size: 9 }, PNG).level).toBe('ok');
    expect(checkSignature({ name: 'IMG_2041.HEIC', size: 9 }, HEIC)).toEqual({ level: 'ok', sniffed: 'heic' });
    expect(checkSignature({ name: 'scan.pdf', size: 9 }, PDF).level).toBe('ok');
    expect(checkSignature({ name: 'will.docx', size: 9 }, ZIP).level).toBe('ok');
    expect(checkSignature({ name: 'old.doc', size: 9 }, OLE).level).toBe('ok');
    expect(checkSignature({ name: 'list.txt', size: 9 }, TEXT).level).toBe('ok');
    // No extension: the MIME type decides.
    expect(checkSignature({ name: 'download', mime: 'application/pdf', size: 9 }, PDF).level).toBe('ok');
  });

  it('makes big photos smaller in steps, never larger, keeping the shape', () => {
    const sizes = fittedSizes(16320, 12240, false); // 200 MP
    expect(sizes[0]).toEqual({ width: 4000, height: 3000, quality: 0.85 });
    expect(sizes.map((s) => s.width)).toEqual([4000, 3000, 2400, 1600]);
    expect(fittedSizes(1200, 1600, false)[0]).toEqual({ width: 1200, height: 1600, quality: 0.85 });
    expect(fittedSizes(3024, 4032, true)[0]).toEqual({ width: 3024, height: 4032, quality: 0.9 });
    expect(jpegName('IMG_2041.HEIC')).toBe('IMG_2041.jpg');
    expect(jpegName('scan.final.png')).toBe('scan.final.jpg');
  });
});
