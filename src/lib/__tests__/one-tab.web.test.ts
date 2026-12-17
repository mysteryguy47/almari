/**
 * @jest-environment node
 *
 * One Almari at a time in a browser (one-tab.web.ts). Found by the production check of
 * 18 Dec 2026: a reload of the only tab could show "Almari is open in another tab",
 * because the page being replaced still held the lock for a moment.
 * Web Locks, sessionStorage and location are stand-ins here; each "page load" is a fresh module.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- each "page load" needs fresh modules after jest.resetModules */

jest.mock('@/store/persist-storage', () => ({ flushSaves: jest.fn(async () => undefined), setWritesAllowed: jest.fn() }));

type OneTab = typeof import('../one-tab.web');
type Persist = { flushSaves: jest.Mock; setWritesAllowed: jest.Mock };

/** Web Locks as one browser profile has them: one holder of a lock at a time. */
class FakeLocks {
  private holder: { abort: (e: Error) => void } | null = null;
  private queue: (() => void)[] = [];

  request(name: string, options: LockOptions, callback: (lock: Lock | null) => unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const grant = () => {
        let done = false;
        const me = {
          abort: (e: Error) => {
            if (done) return;
            done = true;
            reject(e);
          },
        };
        this.holder = me;
        Promise.resolve(callback({ name, mode: 'exclusive' } as Lock)).then(
          (value) => {
            if (done) return;
            done = true;
            if (this.holder === me) this.release();
            resolve(value);
          },
          (e: unknown) => me.abort(e as Error),
        );
      };
      if (options.steal) {
        const old = this.holder;
        this.holder = null;
        old?.abort(Object.assign(new Error('The lock was taken by another tab'), { name: 'AbortError' }));
        grant();
      } else if (this.holder) {
        if (options.ifAvailable) Promise.resolve(callback(null)).then(resolve, reject);
        else this.queue.push(grant);
      } else {
        grant();
      }
    });
  }

  private release(): void {
    this.holder = null;
    this.queue.shift()?.();
  }
}

function define(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

/** Another page holding the lock: for `ms`, or for good. */
function otherPageHolds(locks: FakeLocks, ms?: number): void {
  void locks
    .request('almari-tab', {}, () => new Promise<void>((resolve) => (ms === undefined ? undefined : setTimeout(resolve, ms))))
    .catch(() => undefined);
}

/** A fresh page in this tab: new modules, the same browser. */
function page(): { tab: OneTab; persist: Persist; load: jest.Mock } {
  jest.resetModules();
  const persist = require('@/store/persist-storage') as Persist;
  const tab = require('../one-tab.web') as OneTab;
  return { tab, persist, load: jest.fn(async () => undefined) };
}

describe('one Almari at a time in a browser', () => {
  let locks: FakeLocks;
  let tabStorage: Map<string, string>;
  let reload: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    locks = new FakeLocks();
    tabStorage = new Map();
    reload = jest.fn();
    define('navigator', { locks });
    define('sessionStorage', {
      getItem: (k: string) => tabStorage.get(k) ?? null,
      setItem: (k: string, v: string) => void tabStorage.set(k, v),
      removeItem: (k: string) => void tabStorage.delete(k),
    });
    define('location', { reload });
    define('BroadcastChannel', undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens at once when no other tab has Almari, and marks this tab', async () => {
    const { tab, load } = page();
    await tab.startTab(load);
    expect(tab.useTab.getState().state).toBe('active');
    expect(load).toHaveBeenCalledTimes(1);
    expect(tabStorage.get('almari-tab-active')).toBe('1');
  });

  it('a new tab, with Almari open in another tab, says so at once', async () => {
    otherPageHolds(locks);
    const { tab, load } = page();
    await tab.startTab(load);
    expect(tab.useTab.getState().state).toBe('elsewhere');
    expect(load).not.toHaveBeenCalled();
  });

  it('a reloaded tab waits for the page it replaces to let go, instead of saying "open in another tab"', async () => {
    tabStorage.set('almari-tab-active', '1'); // the page before had Almari open in this tab
    otherPageHolds(locks, 300); // and lets go of the lock a moment after the new page starts
    const { tab, load } = page();
    const started = tab.startTab(load);
    await jest.advanceTimersByTimeAsync(600);
    await started;
    expect(tab.useTab.getState().state).toBe('active');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a reloaded tab still says "open in another tab" when another tab really has Almari', async () => {
    tabStorage.set('almari-tab-active', '1');
    otherPageHolds(locks);
    const { tab, load } = page();
    const started = tab.startTab(load);
    await jest.advanceTimersByTimeAsync(tab.RELOAD_WAIT_MS + 500);
    await started;
    expect(tab.useTab.getState().state).toBe('elsewhere');
    expect(load).not.toHaveBeenCalled();
  });

  it('a waiting tab never takes over by itself when the lock comes free', async () => {
    otherPageHolds(locks, 300);
    const { tab, load } = page();
    await tab.startTab(load);
    expect(tab.useTab.getState().state).toBe('elsewhere');
    await jest.advanceTimersByTimeAsync(5000);
    expect(tab.useTab.getState().state).toBe('elsewhere');
    expect(load).not.toHaveBeenCalled();
  });

  it('when another tab takes over, this one saves, drops its mark and reloads', async () => {
    const { tab, load, persist } = page();
    await tab.startTab(load);
    expect(tabStorage.get('almari-tab-active')).toBe('1');
    // "Use Almari here" in another tab takes the lock.
    void locks.request('almari-tab', { steal: true }, () => new Promise<void>(() => undefined));
    await jest.advanceTimersByTimeAsync(10);
    expect(persist.flushSaves).toHaveBeenCalled();
    expect(persist.setWritesAllowed).toHaveBeenLastCalledWith(false);
    expect(tabStorage.has('almari-tab-active')).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('after stepping back, the reload asks once and waits as the other tab has Almari', async () => {
    otherPageHolds(locks); // the tab that took over
    const { tab, load } = page(); // no mark: it was dropped when this tab stepped back
    await tab.startTab(load);
    expect(tab.useTab.getState().state).toBe('elsewhere');
    expect(load).not.toHaveBeenCalled();
  });
});
