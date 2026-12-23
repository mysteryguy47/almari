/**
 * The web keeps no unlocked copies of papers in files: they are shown from memory (blob: URLs),
 * so there is nothing to clear (re-test N14 is about the phone's cache folder).
 */
export const OPEN_FOLDER = 'open';
export const SHARE_FOLDER = 'share';
export const PAPER_IMAGE_CACHE = 'memory' as const;
export async function clearAtStart(): Promise<void> {}
export function clearAtLock(): void {}
export function forgetCopies(_uris: string[]): void {}
export function startPaperCache(): () => void {
  return () => undefined;
}
