/**
 * Links that open Almari on a phone (23 Dec 2026). Android starts Almari with an old link again each time it
 * has taken Almari down: whoever had joined by an invite was led to that invite, day after day. And an invite
 * opened before signing in must outlive the trip to the mail app, whatever Android does meanwhile.
 */
import type * as Intent from '@/app/+native-intent';
import type * as UiStore from '@/store/ui-store';
import type * as OauthFlag from '@/sync/oauth-flag';

/** The phone's own storage, which outlives Almari. */
const mockKept = new Map<string, string>();
let mockFollowed = false;
let mockSlow: Promise<void> | undefined;
jest.mock('expo', () => ({ requireOptionalNativeModule: () => ({ linkFollowed: () => mockFollowed }) }));
jest.mock('@/store/kv', () => ({
  kv: {
    getItem: async (name: string) => mockKept.get(name) ?? null,
    setItem: async (name: string, value: string) => {
      await mockSlow;
      mockKept.set(name, value);
    },
    removeItem: async (name: string) => void mockKept.delete(name),
  },
}));

const SECRET = 'k'.repeat(43);
const invite = (id: string) => `https://almari.blackmonkey.in/join/${id}#${SECRET}`;

/** Almari, just started: only what the phone keeps is still there. */
function start() {
  jest.resetModules();
  const { redirectSystemPath } = jest.requireActual<typeof Intent>('@/app/+native-intent');
  const { useUi, pendingInviteRestored } = jest.requireActual<typeof UiStore>('@/store/ui-store');
  const { setGoogleSignInPending } = jest.requireActual<typeof OauthFlag>('@/sync/oauth-flag');
  return { redirectSystemPath, useUi, pendingInviteRestored, setGoogleSignInPending };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  mockKept.clear();
  mockFollowed = false;
  mockSlow = undefined;
});
afterEach(() => jest.restoreAllMocks());

it('an invite opens its page, and its secret is kept for it', () => {
  const almari = start();
  expect(almari.redirectSystemPath({ path: invite('a1'), initial: true })).toBe('/join/a1');
  expect(almari.useUi.getState().pendingInvite).toEqual({ id: 'a1', secret: SECRET });
});

it('Android has ended Almari while the code was looked up: the invite is still there, by its page or after signing in', async () => {
  start().redirectSystemPath({ path: invite('a1'), initial: true });
  await settle();
  mockFollowed = true;
  const again = start();
  expect(await again.redirectSystemPath({ path: invite('a1'), initial: true })).toBe('/join/a1');
  expect(again.useUi.getState().pendingInvite).toEqual({ id: 'a1', secret: SECRET });
});

it('an invite that was answered is not opened again, nor any other link followed before', async () => {
  const first = start();
  first.redirectSystemPath({ path: invite('a1'), initial: true });
  first.useUi.getState().setPendingInvite(undefined); // joined, or "Not now"
  await settle();
  mockFollowed = true;
  const again = start();
  expect(await again.redirectSystemPath({ path: invite('a1'), initial: true })).toBe('/');
  expect(again.redirectSystemPath({ path: 'almari://settings/lock', initial: true })).toBe('/');
  expect(again.redirectSystemPath({ path: 'almari://auth/callback?code=used', initial: true })).toBe('/');
});

it('the same invite tapped once more is opened: only the phone can tell the two apart', async () => {
  const first = start();
  first.redirectSystemPath({ path: invite('a1'), initial: true });
  first.useUi.getState().setPendingInvite(undefined);
  await settle();
  expect(start().redirectSystemPath({ path: invite('a1'), initial: true })).toBe('/join/a1');
});

it('an invite taken away while it was still being written stays away', async () => {
  let write = () => undefined as void;
  mockSlow = new Promise((resolve) => (write = resolve));
  const almari = start();
  almari.useUi.getState().setPendingInvite({ id: 'a1', secret: SECRET });
  await settle();
  almari.useUi.getState().setPendingInvite(undefined);
  write();
  await settle();
  expect(mockKept.size).toBe(0);
});

it('an invite nobody answered is forgotten after a day', async () => {
  start().redirectSystemPath({ path: invite('a1'), initial: true });
  await settle();
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now + 86_400_001);
  mockFollowed = true;
  const later = start();
  expect(await later.redirectSystemPath({ path: invite('a1'), initial: true })).toBe('/');
  await settle();
  expect(mockKept.size).toBe(0);
});

it("Google's return goes to the sign-in that waits for it, or, when Android has ended Almari meanwhile, to its own page", () => {
  const back = 'almari://auth/callback?code=once';
  const almari = start();
  almari.setGoogleSignInPending(true);
  expect(almari.redirectSystemPath({ path: back, initial: false })).toBeNull();
  // A page built anew behind the browser: its one-time code must not be used twice.
  expect(almari.redirectSystemPath({ path: back, initial: true })).toBe('/');
  expect(start().redirectSystemPath({ path: back, initial: true })).toBe(back);
});

it('a link tapped while Almari is open is always followed', () => {
  const almari = start();
  expect(almari.redirectSystemPath({ path: 'almari://settings/lock', initial: false })).toBe('almari://settings/lock');
  expect(almari.redirectSystemPath({ path: invite('b2'), initial: false })).toBe('/join/b2');
});
