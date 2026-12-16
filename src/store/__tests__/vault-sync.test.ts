/**
 * Report H1: the web vault's locks follow the app's state (vault-sync.ts), but only state that
 * really loaded. A failed load leaves the state empty; read as "no PIN", it once took the PIN off
 * the vault, so the next page opened without one.
 */
jest.mock('expo-crypto', () => {
  const nodeCrypto = jest.requireActual('crypto');
  return {
    randomUUID: () => nodeCrypto.randomUUID(),
    getRandomBytes: (n: number) => new Uint8Array(nodeCrypto.randomBytes(n)),
    digestStringAsync: async (_alg: string, data: string) => nodeCrypto.createHash('sha256').update(data).digest('hex'),
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  };
});

const mockMemory = new Map<string, string>();
const mockLoad = { fail: false };
jest.mock('@/store/kv', () => ({
  kv: {
    getItem: async (k: string) => {
      if (mockLoad.fail) throw new Error('Saved almari-state is in an unknown form');
      return mockMemory?.get(k) ?? null;
    },
    setItem: async (k: string, v: string) => void mockMemory.set(k, v),
    removeItem: async (k: string) => void mockMemory.delete(k),
  },
}));
jest.mock('@/store/files', () => ({ removeFile: jest.fn(async () => undefined) }));

// A vault that is open and has a PIN, as on the web after the PIN was typed.
const mockVault = { pin: true, words: false, account: false };
jest.mock('@/store/vault', () => ({
  VAULT_LOCK: true,
  isOpen: () => true,
  hasPin: () => mockVault.pin,
  removePin: jest.fn(async () => void (mockVault.pin = false)),
  hasWordsKey: () => mockVault.words,
  setWordsKey: jest.fn(async (k: unknown) => void (mockVault.words = !!k)),
  accountUnlock: () => mockVault.account,
  setAccountKey: jest.fn(async (a: unknown) => void (mockVault.account = !!a)),
  noteLook: jest.fn(async () => undefined),
  setPin: jest.fn(async () => void (mockVault.pin = true)),
}));

// eslint-disable-next-line import/first
import { useApp, VAULT_PIN } from '../app-store';
// eslint-disable-next-line import/first
import { useSaveHealth } from '../persist-storage';
// eslint-disable-next-line import/first
import { startVaultSync } from '../vault-sync';

const settle = () => new Promise((r) => setTimeout(r, 50));

beforeEach(() => {
  mockVault.pin = true;
  mockLoad.fail = false;
  useSaveHealth.setState({ loadFailed: false, writeFailing: false });
});

describe('keeping the vault locks in step', () => {
  it('a failed load never takes the PIN off the vault, even when the empty state changes', async () => {
    mockLoad.fail = true;
    await useApp.persist.rehydrate().catch(() => undefined);
    expect(useSaveHealth.getState().loadFailed).toBe(true);
    expect(useApp.getState().device.pinHash).toBeUndefined();

    const stop = startVaultSync();
    useApp.setState((s) => void (s.device.theme = 'dark'));
    await settle();
    expect(mockVault.pin).toBe(true);
    stop();
  });

  it('once data loads, a PIN the app no longer has is taken off the vault (Almari erased)', async () => {
    mockMemory.set('almari-state', JSON.stringify({ state: { device: { ...useApp.getState().device, pinHash: undefined } }, version: 2 }));
    await useApp.persist.rehydrate();
    expect(useApp.persist.hasHydrated()).toBe(true);
    const stop = startVaultSync();
    await settle();
    expect(mockVault.pin).toBe(false);
    stop();
  });

  it('once data loads with the vault PIN, the PIN stays', async () => {
    mockMemory.set('almari-state', JSON.stringify({ state: { device: { ...useApp.getState().device, pinHash: VAULT_PIN } }, version: 2 }));
    await useApp.persist.rehydrate();
    const stop = startVaultSync();
    await settle();
    expect(mockVault.pin).toBe(true);
    stop();
  });
});
