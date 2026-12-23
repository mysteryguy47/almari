/**
 * Following a tap on a reminder. The library keeps the last tap, and a page Android builds anew asks for it
 * again: Almari then opened the paper of a reminder tapped hours before, instead of Home (23 Dec 2026).
 */
import { router } from 'expo-router';

import { startNotifications } from '../notify';

type Listener = (response: unknown) => void;
const mockListeners = new Set<Listener>();
let mockLast: unknown = null;

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/store/kv', () => ({ kv: { getItem: async () => null, setItem: async () => undefined } }));
jest.mock('@/store/app-store', () => {
  const state = { families: {}, session: {} };
  return { useApp: { getState: () => state, subscribe: () => () => undefined }, viewerIdIn: () => undefined };
});
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  DEFAULT_ACTION_IDENTIFIER: 'default',
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: async () => null,
  getAllScheduledNotificationsAsync: async () => [],
  addNotificationResponseReceivedListener: (listener: Listener) => {
    mockListeners.add(listener);
    return { remove: () => mockListeners.delete(listener) };
  },
  getLastNotificationResponseAsync: async () => mockLast,
  clearLastNotificationResponseAsync: async () => {
    mockLast = null;
  },
}));

const push = jest.mocked(router.push);
const response = (id: string, route: string | undefined, date = 1_766_500_000_000, actionIdentifier = 'default') => ({
  actionIdentifier,
  notification: { date, request: { identifier: id, content: { data: { route } } } },
});
/** A tap: the library keeps it, and tells whoever listens. */
const tap = (r: unknown) => {
  mockLast = r;
  mockListeners.forEach((listener) => listener(r));
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

let stop: (() => void) | undefined;
const start = async () => {
  stop = startNotifications();
  await settle();
};
beforeEach(() => {
  push.mockClear();
  mockLast = null;
});
afterEach(() => stop?.());

it('a tap while Almari is there opens its page, once, also after Android has built the page anew', async () => {
  await start();
  tap(response('a', '/task/1'));
  expect(push.mock.calls).toEqual([['/task/1']]);
  stop?.();
  await start();
  expect(push).toHaveBeenCalledTimes(1);
});

it('a tap that opened Almari is followed when it is ready, and not a second time', async () => {
  mockLast = response('b', '/doc/2');
  await start();
  expect(push.mock.calls).toEqual([['/doc/2']]);
  stop?.();
  await start();
  expect(push).toHaveBeenCalledTimes(1);
});

it('a tap that comes both ways opens one page', async () => {
  const r = response('c', '/doc/3');
  mockLast = r;
  stop = startNotifications();
  tap(r);
  await settle();
  expect(push).toHaveBeenCalledTimes(1);
});

it('the next reminder is followed, and the same one shown again another day', async () => {
  await start();
  tap(response('d', '/task/4'));
  tap(response('e', '/task/5'));
  tap(response('d', '/task/4', 1_766_586_400_000));
  expect(push.mock.calls).toEqual([['/task/4'], ['/task/5'], ['/task/4']]);
});

it('one swiped away, or without a page, opens nothing', async () => {
  await start();
  tap(response('f', '/task/6', undefined, 'dismissed'));
  tap(response('g', undefined));
  expect(push).not.toHaveBeenCalled();
});
