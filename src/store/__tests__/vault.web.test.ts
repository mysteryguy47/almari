/**
 * @jest-environment node
 *
 * Report H1: on the web the PIN locks the saved data, not just the screen.
 * IndexedDB is an in-memory map here that outlives a "page load" (jest.resetModules), so each
 * test can save, reload, and see what a fresh page can and cannot open.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- each "page load" needs fresh modules after jest.resetModules */
import { webcrypto } from 'node:crypto';

// "mock" prefix: jest lets the mocked module below share it.
const mockDisk = new Map<string, Map<string, unknown>>();
const disk = mockDisk;

jest.mock('../idb', () => {
  const store = (name: string) => {
    if (!mockDisk.has(name)) mockDisk.set(name, new Map());
    return mockDisk.get(name)!;
  };
  return {
    idbGet: async (s: string, k: string) => store(s).get(k),
    idbSet: async (s: string, k: string, v: unknown) => void store(s).set(k, v),
    idbDelete: async (s: string, k: string) => void store(s).delete(k),
    idbKeys: async (s: string) => [...store(s).keys()],
  };
});
// The web uses the libsodium build with Argon2id.
jest.mock('@/lib/crypto/sodium', () => require('libsodium-wrappers-sumo'));
// Each page's steady clock (performance.now), set by the test (re-test N10).
let mockClock = { clock: 'page-1', now: 0 };
jest.mock('@/lib/steady-clock', () => ({ steadyNow: () => mockClock }));

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto });

type Vault = typeof import('../vault.web');
type Kv = typeof import('../kv.web')['kv'];

/** A fresh page: new modules, the same browser storage. */
function load(): { vault: Vault; kv: Kv } {
  jest.resetModules();
  return { vault: require('../vault.web'), kv: require('../kv.web').kv };
}

const pending = <T,>(p: Promise<T>, ms = 300) => Promise.race([p.then(() => 'settled'), new Promise((r) => setTimeout(() => r('waiting'), ms))]);
const WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');

beforeEach(() => disk.clear());

describe('the web vault', () => {
  it('opens at once without a PIN, and keeps nothing readable on disk', async () => {
    const { vault, kv } = load();
    expect((await vault.startVault()).locked).toBe(false);
    await kv.setItem('almari-state', '{"families":{"f1":{"name":"Khurana"}},"aadhaar":"2345 6789 0123"}');
    const raw = JSON.stringify([...disk.get('kv')!.entries()].map(([k, v]) => [k, Buffer.from((v as { data?: ArrayBuffer }).data ?? new ArrayBuffer(0)).toString('latin1')]));
    expect(raw).not.toMatch(/Khurana|2345/);
    expect(await kv.getItem('almari-state')).toContain('Khurana');
  });

  it('the lock screen knows the theme and text size, but nothing else, before the PIN', async () => {
    let { vault } = load();
    await vault.startVault();
    await vault.setPin('2580');
    await vault.noteLook({ theme: 'dark', textSize: 'large' });
    ({ vault } = load());
    const info = await vault.startVault();
    expect(info).toMatchObject({ locked: true, theme: 'dark', textSize: 'large' });
    await vault.unlockWithPin('2580');
    await vault.noteLook({ theme: 'dark', textSize: 'normal' });
    ({ vault } = load());
    expect((await vault.startVault()).textSize).toBeUndefined();
  });

  it('with a PIN: a new page opens nothing until the right PIN, and wrong PINs count', async () => {
    let { vault, kv } = load();
    await vault.startVault();
    await kv.setItem('almari-state', '{"secret":"PAN ABCPE1234F"}');
    await vault.setPin('2580');

    ({ vault, kv } = load());
    const info = await vault.startVault();
    expect(info.locked).toBe(true);
    const read = kv.getItem('almari-state');
    expect(await pending(read)).toBe('waiting'); // nothing is decrypted before the PIN

    expect(await vault.unlockWithPin('1111')).toEqual({ status: 'wrong', attemptsLeft: 4 });
    expect(vault.info().failures).toBe(1);
    expect(await pending(read)).toBe('waiting');

    expect(await vault.unlockWithPin('2580')).toEqual({ status: 'ok' });
    expect(await read).toContain('ABCPE1234F');
    expect(vault.info().failures).toBe(0);
  });

  it('after five wrong PINs it waits, and even the right PIN is not tried meanwhile; the count survives a reload', async () => {
    mockClock = { clock: 'page-1', now: 0 };
    let { vault } = load();
    await vault.startVault();
    await vault.setPin('2580');
    ({ vault } = load());
    await vault.startVault();
    for (let i = 0; i < 4; i++) expect((await vault.unlockWithPin('0000')).status).toBe('wrong');
    const fifth = await vault.unlockWithPin('0000');
    expect(fifth).toEqual({ status: 'wait', left: 30_000 });

    // A reload: a new page, with its own clock. The wait goes on from what was left.
    mockClock = { clock: 'page-2', now: 500 };
    ({ vault } = load());
    expect((await vault.startVault()).wait).toMatchObject({ left: 30_000, clock: 'page-2' });
    mockClock = { clock: 'page-2', now: 10_500 };
    expect(await vault.unlockWithPin('2580')).toEqual({ status: 'wait', left: 20_000 });
    mockClock = { clock: 'page-2', now: 30_501 };
    expect(await vault.unlockWithPin('2580')).toEqual({ status: 'ok' });
  });

  it('re-test N10: moving the computer’s clock forward, or closing the page, does not end the wait', async () => {
    mockClock = { clock: 'page-1', now: 0 };
    let { vault } = load();
    await vault.startVault();
    await vault.setPin('2580');
    for (let i = 0; i < 5; i++) await vault.unlockWithPin('0000');
    const wall = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3_600_000);
    try {
      mockClock = { clock: 'page-1', now: 1_000 };
      expect(await vault.unlockWithPin('2580')).toEqual({ status: 'wait', left: 29_000 });
      // Reopened later, with the clock still ahead: only time on an open page counts.
      mockClock = { clock: 'page-2', now: 0 };
      ({ vault } = load());
      await vault.startVault();
      expect(await vault.unlockWithPin('2580')).toEqual({ status: 'wait', left: 29_000 });
    } finally {
      wall.mockRestore();
    }
    mockClock = { clock: 'page-2', now: 29_001 };
    expect(await vault.unlockWithPin('2580')).toEqual({ status: 'ok' });
  });

  it('the recovery words open it for a new PIN; the old PIN stops working', async () => {
    let { vault, kv } = load();
    const { backupFileKey, initCrypto } = require('@/lib/crypto');
    await vault.startVault();
    await initCrypto();
    await kv.setItem('almari-state', '{"only":"here"}');
    await vault.setPin('2580');
    await vault.setWordsKey(backupFileKey(WORDS));

    ({ vault, kv } = load());
    expect((await vault.startVault()).hasWords).toBe(true);
    const wrongWords = [...WORDS.slice(0, 11), 'wave'];
    expect(await vault.recoverWithWords(wrongWords)).toBe(false);
    expect(await vault.recoverWithWords(WORDS)).toBe(true);
    await vault.finishRecovery('7391');
    expect(await kv.getItem('almari-state')).toBe('{"only":"here"}');

    ({ vault } = load());
    await vault.startVault();
    expect((await vault.unlockWithPin('2580')).status).toBe('wrong');
    expect((await vault.unlockWithPin('7391')).status).toBe('ok');
  });

  it('re-test N17: after recovery, the family’s birth dates and mobiles are known before the new PIN', async () => {
    let { vault, kv } = load();
    const { backupFileKey, initCrypto } = require('@/lib/crypto');
    const { weakPinReason } = require('@/domain/family-rules');
    await vault.startVault();
    await initCrypto();
    const saved = {
      state: { families: { f1: { members: [{ fullName: 'Meera', dob: '1987-03-14', phone: '+91 98765 47381' }, { fullName: 'Bruno', isPet: true }] }, f2: { members: [] } } },
      version: 2,
    };
    await kv.setItem('almari-state', JSON.stringify(saved));
    await vault.setPin('2580');
    await vault.setWordsKey(backupFileKey(WORDS));

    ({ vault, kv } = load());
    await vault.startVault();
    expect(await vault.recoveredPeople('almari-state')).toEqual([]); // nothing before the words
    expect(await vault.recoverWithWords(WORDS)).toBe(true);
    const people = await vault.recoveredPeople('almari-state');
    expect(people).toEqual([{ dob: '1987-03-14', phone: '+91 98765 47381' }, { dob: undefined, phone: undefined }]);
    expect(weakPinReason('1403', people)).toMatch(/birth date/);
    expect(weakPinReason('7381', people)).toMatch(/mobile number/);
    expect(weakPinReason('7391', people)).toBeUndefined();
    expect(await vault.recoveredPeople('nothing-saved-here')).toEqual([]);
    await vault.finishRecovery('7391');
    expect(JSON.parse((await kv.getItem('almari-state'))!)).toEqual(saved);
  });

  it('the account’s secret, held by the server, opens it; anything else does not', async () => {
    let { vault } = load();
    await vault.startVault();
    await vault.setPin('2580');
    let saved = '';
    await vault.setAccountKey({ userId: 'u1', email: 'riya@example.test', deviceId: 'd1' }, async (secret) => {
      saved = secret;
    });
    expect(saved).toHaveLength(43);
    expect(vault.accountKeyFor('u1', 'd1', 'riya@example.test')).toBe(true);
    expect(vault.accountKeyFor('u1', 'd2', 'riya@example.test')).toBe(false);

    ({ vault } = load());
    const info = await vault.startVault();
    expect(info.account).toEqual({ email: 'riya@example.test' });
    expect(vault.accountUnlock()).toMatchObject({ userId: 'u1', deviceId: 'd1' });
    expect(await vault.recoverWithAccount('A'.repeat(43))).toBe(false);
    expect(await vault.recoverWithAccount(saved)).toBe(true);
    await vault.finishRecovery('4826');
    expect(vault.isOpen()).toBe(true);
  });

  it('a secret that the server failed to store is never used', async () => {
    const { vault } = load();
    await vault.startVault();
    await vault.setPin('2580');
    await expect(vault.setAccountKey({ userId: 'u1', email: 'a@example.test', deviceId: 'd1' }, async () => {
      throw new Error('offline');
    })).rejects.toThrow('offline');
    expect(vault.accountUnlock()).toBeUndefined();
  });

  it('taking the PIN away opens it again without one', async () => {
    let { vault, kv } = load();
    await vault.startVault();
    await kv.setItem('x', 'y');
    await vault.setPin('2580');
    await vault.removePin();
    ({ vault, kv } = load());
    expect((await vault.startVault()).locked).toBe(false);
    expect(await kv.getItem('x')).toBe('y');
  });

  it('moves data saved by an older version under the vault key the first time', async () => {
    // An older version sealed values with the device key alone.
    jest.resetModules();
    const dk = require('../device-key.web');
    const { idbSet } = require('../idb');
    await idbSet('kv', 'almari-state', await dk.sealLocal('{"old":"data"}', 'almari-state'));
    await idbSet('kv', 'notify-asked', '1'); // from before encryption existed

    const { vault, kv } = load();
    expect((await vault.startVault()).locked).toBe(false);
    expect(await kv.getItem('almari-state')).toBe('{"old":"data"}');
    expect(await kv.getItem('notify-asked')).toBe('1');
    const stored = disk.get('kv')!.get('almari-state') as { v: number };
    expect(stored.v).toBe(2);
  });

  it('erasing leaves nothing behind', async () => {
    const { vault, kv } = load();
    await vault.startVault();
    await kv.setItem('x', 'y');
    disk.set('files', new Map([['f1', new Uint8Array(3)]]));
    await vault.eraseThisBrowser();
    expect(disk.get('kv')!.size).toBe(0);
    expect(disk.get('files')!.size).toBe(0);
  });

  it('a plain value put on disk after the move is never trusted, and says so only after the PIN', async () => {
    let { vault, kv } = load();
    await vault.startVault();
    await kv.setItem('almari-state', '{"real":true}');
    await vault.setPin('2580');
    disk.get('kv')!.set('almari-state', '{"planted":true}'); // written from outside the app

    ({ vault, kv } = load());
    await vault.startVault();
    const read = kv.getItem('almari-state');
    read.catch(() => undefined);
    expect(await pending(read)).toBe('waiting'); // the lock comes first, not an error screen
    await vault.unlockWithPin('2580');
    await expect(read).rejects.toThrow('unknown form');
  });
});
