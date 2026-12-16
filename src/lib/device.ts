/**
 * Small device helpers that differ between Android and the web app:
 * haptics, the clipboard, and opening phone numbers.
 */
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Linking, Platform, Share } from 'react-native';

const native = Platform.OS !== 'web';

export const haptic = {
  tap() {
    if (native) Haptics.selectionAsync().catch(() => undefined);
  },
  press() {
    if (native) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  },
  success() {
    if (native) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  warn() {
    if (native) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  },
};

let clearTimer: ReturnType<typeof setTimeout> | undefined;
let stopWatching: (() => void) | undefined;

export const CLIPBOARD_CLEAR_MS = 60_000;

/**
 * Copies text. On Android a copied secret is marked sensitive, so the
 * clipboard popup and the keyboard show dots instead of it (Android 13 and
 * later), and it is cleared after a minute if nothing else was copied since.
 *
 * A web app cannot read the clipboard back without asking, so it cannot check
 * what is there. It clears a secret after a minute only when nothing else can
 * have been copied: the person stayed in Almari the whole minute and copied
 * nothing else in it. Otherwise clearing might wipe something they copied
 * elsewhere, so the secret stays, and the toast says so.
 *
 * `sensitive` alone hides the text without clearing it: an invite link carries
 * the key to the family, but has to stay on the clipboard until it is pasted
 * into WhatsApp.
 *
 * Returns whether the secret will be cleared: 'always' (Android), 'if-stay'
 * (web: only if the person stays in Almari), or 'no'.
 */
export async function copyText(text: string, { secret = false, sensitive }: { secret?: boolean; sensitive?: boolean } = {}): Promise<'always' | 'if-stay' | 'no'> {
  const hide = sensitive ?? secret;
  await Clipboard.setStringAsync(text, hide ? { android: { isSensitive: true } } : undefined);
  haptic.success();
  if (clearTimer) clearTimeout(clearTimer);
  stopWatching?.();
  stopWatching = undefined;
  if (!secret) return 'no';
  if (native) {
    clearTimer = setTimeout(async () => {
      try {
        if ((await Clipboard.getStringAsync()) === text) await Clipboard.setStringAsync('');
      } catch {
        // Clipboard unavailable: nothing to clear.
      }
    }, CLIPBOARD_CLEAR_MS);
    return 'always';
  }
  if (typeof document === 'undefined' || !navigator.clipboard?.writeText) return 'no';
  let left = false;
  const leave = () => {
    left = true;
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') left = true;
  };
  // Watched only from here: this copy has finished, so any copy event from now on is another one.
  window.addEventListener('blur', leave);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('copy', leave);
  document.addEventListener('cut', leave);
  const stop = () => {
    window.removeEventListener('blur', leave);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('copy', leave);
    document.removeEventListener('cut', leave);
  };
  stopWatching = stop;
  clearTimer = setTimeout(() => {
    stop();
    stopWatching = undefined;
    if (left || !document.hasFocus()) return;
    navigator.clipboard.writeText('').catch(() => undefined);
  }, CLIPBOARD_CLEAR_MS);
  return 'if-stay';
}

export function callNumber(phone: string) {
  Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => undefined);
}

export async function shareText(text: string, title?: string): Promise<'shared' | 'copied'> {
  if (Platform.OS === 'web') {
    const nav = navigator as Navigator;
    if (nav.share) {
      try {
        await nav.share({ text, title });
        return 'shared';
      } catch {
        // closed the sheet, or not allowed: fall back to copying
      }
    }
    await copyText(text);
    return 'copied';
  }
  await Share.share({ message: text, title });
  return 'shared';
}
