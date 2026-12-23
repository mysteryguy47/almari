/**
 * Keeps one expo-router race from closing the app.
 *
 * When Android rebuilds Almari's screen (the phone's text size, display size
 * or language changed), the old screen tree and the new one overlap for a
 * moment. The old one, going away, switches the shared router off
 * (expo-router's routing queue unbinds it on unmount even if the new tree
 * already bound it). A tap in that moment threw "The imperative router is
 * unavailable before the first render has finished." and Android closed the
 * app; a tester hit it after setting text to 200%.
 *
 * Since 23 Dec 2026 the old tree hands the router back to the new one
 * (lib/router-kept), which leaves only the moment in between. That one error is
 * caught here: the tap is dropped. If the router is still off a moment later,
 * the app reloads itself, which opens it again where the lock screen would
 * (papers are saved; nothing is lost).
 */
import { reloadAppAsync } from 'expo';
import { router } from 'expo-router';
import { Platform } from 'react-native';

const ROUTER_GONE = 'imperative router is unavailable before the first render';
const RECHECK_MS = 1500;

type Handler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler(): Handler;
  setGlobalHandler(handler: Handler): void;
}

/** The error expo-router throws when a screen navigates while no router is bound. */
export function isRouterGone(error: unknown): boolean {
  return error instanceof Error && error.message.includes(ROUTER_GONE);
}

function routerWorks(): boolean {
  try {
    router.canGoBack();
    return true;
  } catch {
    return false;
  }
}

let installed = false;
let rechecking = false;

/** Called once at start-up, before any screen. Android only: the web app has no screen rebuilds. */
export function guardNavigation(): void {
  if (installed || Platform.OS === 'web') return;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils) return;
  installed = true;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((error, isFatal) => {
    if (!isRouterGone(error)) return previous(error, isFatal);
    if (rechecking) return;
    rechecking = true;
    setTimeout(() => {
      rechecking = false;
      if (!routerWorks()) reloadAppAsync('Navigation was lost while the screen was rebuilt').catch(() => undefined);
    }, RECHECK_MS);
  });
}
