/**
 * Keeps the web vault's locks in step with the app (report H1, vault.web.ts):
 * - a PIN taken away (Almari erased, only the sample family left) opens the key again;
 * - a PIN the vault no longer has (its lock was lost) is asked for again;
 * - the recovery words can open the vault whenever the device has them;
 * - signing out forgets the account's way back in;
 * - the lock screen uses the chosen light or dark theme.
 * On Android there is no vault lock and this does nothing.
 */
import { fromB64, initCrypto } from '@/lib/crypto';

import { useApp, VAULT_PIN } from './app-store';
import { useSaveHealth } from './persist-storage';
import * as vault from './vault';

async function reconcile(): Promise<void> {
  if (!vault.isOpen()) return;
  // Only from data that really loaded. While a load is failing, or between "Try again" and the
  // data arriving, the state is empty: read as "no PIN, no words, no account", it would take
  // the locks away.
  if (!useApp.persist.hasHydrated() || useSaveHealth.getState().loadFailed) return;
  const s = useApp.getState();
  const d = s.device;
  if (d.pinHash === VAULT_PIN && !vault.hasPin()) {
    useApp.setState((st) => {
      st.device.pinHash = undefined;
      st.device.pinSalt = undefined;
    });
  }
  if (!d.pinHash && vault.hasPin()) await vault.removePin();
  await initCrypto();
  if (d.backupKey && !vault.hasWordsKey()) await vault.setWordsKey(fromB64(d.backupKey));
  if (!d.backupKey && vault.hasWordsKey()) await vault.setWordsKey(null);
  if (!s.cloud && vault.accountUnlock()) await vault.setAccountKey(null);
  await vault.noteLook({ theme: d.theme, textSize: d.textSize });
}

let running: Promise<void> = Promise.resolve();
function reconcileSoon() {
  running = running.then(reconcile).catch((e) => console.warn('Could not update the lock', e));
}

/** Call once the saved data has loaded. */
export function startVaultSync(): () => void {
  if (!vault.VAULT_LOCK) return () => undefined;
  reconcileSoon();
  // Also once a later load (Try again) has finished: its own changes come before hasHydrated is set.
  const offLoad = useApp.persist.onFinishHydration(() => reconcileSoon());
  const offChange = useApp.subscribe((s, prev) => {
    if (s.device === prev.device && s.cloud === prev.cloud) return;
    reconcileSoon();
  });
  return () => {
    offLoad();
    offChange();
  };
}
