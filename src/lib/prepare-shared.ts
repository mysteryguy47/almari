import type { PickedFile } from '@/store/files';

export type Prepared = { file: PickedFile; note?: string } | { error: string };

/** "IMG_2041.HEIC" → "IMG_2041.jpg". */
export const jpegName = (name: string) => `${name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`;

/**
 * Sizes to try, best first, until one fits: the photo's own size (only when
 * it is just being turned into a JPEG), then at most 4,000 pixels on the long
 * side (sharp enough to read any paper), then smaller.
 */
export function fittedSizes(width: number, height: number, keepSize: boolean): { width: number; height: number; quality: number }[] {
  const at = (long: number, quality: number) => {
    const scale = Math.min(1, long / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality };
  };
  return [
    ...(keepSize ? [{ width, height, quality: 0.9 }] : []),
    at(4000, 0.85), at(3000, 0.8), at(2400, 0.75), at(1600, 0.7),
  ];
}
