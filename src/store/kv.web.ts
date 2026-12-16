/**
 * Key-value storage on the web: IndexedDB (localStorage is capped at about
 * 5 MB and is wiped more readily). Every value is encrypted with the vault key
 * (vault.web.ts), which the PIN locks: until it is open, reads and writes wait.
 */
import { isSealed, openLocal } from './device-key.web';
import { idbDelete, idbGet, idbSet } from './idb';
import { isVaultSealed, openedKey, openValue, sealValue, startVault } from './vault.web';

export const kv = {
  async getItem(name: string): Promise<string | null> {
    await startVault();
    const stored = await idbGet<unknown>('kv', name);
    if (stored === undefined || stored === null) return null;
    if (isVaultSealed(stored)) return openValue(stored, name);
    // Sealed only with the device key: written by an older version, in another tab, after this one moved its data.
    if (isSealed(stored)) return openLocal(stored, name);
    // A plain string was written before encryption existed, and startVault has already sealed
    // every one it found. One here now was put there from outside the app: never trust it.
    // Something is saved but cannot be read. Never answer "nothing saved": the app would start
    // empty and write over it. Said only once the PIN has opened the vault, so a locked Almari
    // shows nothing but its lock.
    await openedKey();
    throw new Error(`Saved ${name} is in an unknown form`);
  },
  async setItem(name: string, value: string): Promise<void> {
    await startVault();
    await idbSet('kv', name, await sealValue(value, name));
  },
  async removeItem(name: string): Promise<void> {
    await idbDelete('kv', name);
  },
};
