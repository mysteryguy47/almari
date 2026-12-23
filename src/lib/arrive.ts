/**
 * Code that comes over the internet the first time it is used (web: the PDF builders, the letters of
 * Indian scripts, the QR and photo readers). The connection can drop just then, and people were shown
 * "Loading module https://… failed" (23 Dec 2026). It is asked for once more after a moment, and then
 * said in words. On Android this code is in the app and is simply there.
 */
export const NOT_ARRIVED = 'part of Almari did not load. Check the internet, or reload the page, and try again';

export const patience = { again: 1000 };

export async function arrive<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, patience.again));
  }
  try {
    return await load();
  } catch {
    throw new Error(NOT_ARRIVED);
  }
}
