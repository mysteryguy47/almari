/**
 * @jest-environment node
 *
 * 23 Dec 2026: a reminder tapped while the website waited for its PIN was not followed. Almari locks in the
 * browser by loading its page anew, and the new page did not listen before the PIN.
 * The worker, sessionStorage and location are stand-ins here; each "page load" is a fresh module.
 */
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (to: string) => mockPush(to) } }));

let listeners: ((e: { data: unknown }) => void)[] = [];
const tab = new Map<string, string>();

function pageLoads(pathname = '/') {
  jest.resetModules();
  listeners = [];
  mockPush.mockClear();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { addEventListener: (_: string, l: (typeof listeners)[0]) => listeners.push(l) } } });
  Object.assign(globalThis, {
    location: { pathname },
    sessionStorage: { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => tab.set(k, v), removeItem: (k: string) => tab.delete(k) },
  });
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- each "page load" needs a fresh module
  return require('../reminder-tap.web') as typeof import('../reminder-tap.web');
}
const reminderTapped = (path = '/reminders') => listeners.forEach((l) => l({ data: { type: 'almari-open', path } }));

beforeEach(() => {
  jest.useFakeTimers();
  tab.clear();
});
afterEach(() => jest.useRealTimers());

it('opens the Reminders screen while Almari is unlocked, once', () => {
  pageLoads().followReminderTaps();
  reminderTapped();
  expect(mockPush.mock.calls).toEqual([['/reminders']]);
  jest.advanceTimersByTime(3000);
  pageLoads().followReminderTaps(); // locked and opened again later
  expect(mockPush).not.toHaveBeenCalled();
});

it('opens it after the PIN when Almari waited for it', () => {
  const page = pageLoads();
  reminderTapped();
  expect(mockPush).not.toHaveBeenCalled();
  page.followReminderTaps();
  expect(mockPush.mock.calls).toEqual([['/reminders']]);
});

it('opens it after the PIN when Almari locked in that very moment', () => {
  pageLoads().followReminderTaps();
  reminderTapped();
  pageLoads().followReminderTaps(); // the page loaded anew before the screen came
  expect(mockPush.mock.calls).toEqual([['/reminders']]);
});

it('does not open it twice when the page came back on it', () => {
  pageLoads().followReminderTaps();
  reminderTapped();
  pageLoads('/reminders').followReminderTaps();
  expect(mockPush).not.toHaveBeenCalled();
});

it('goes nowhere else, whatever a message says', () => {
  const page = pageLoads();
  reminderTapped('/settings/account');
  listeners.forEach((l) => l({ data: null }));
  page.followReminderTaps();
  reminderTapped('/settings/account');
  expect(mockPush).not.toHaveBeenCalled();
});

it('still follows a tap while unlocked in a browser that keeps nothing for a tab', () => {
  const page = pageLoads();
  const refuse = () => {
    throw new Error('denied');
  };
  Object.assign(globalThis, { sessionStorage: { getItem: refuse, setItem: refuse, removeItem: refuse } });
  page.followReminderTaps();
  reminderTapped();
  expect(mockPush.mock.calls).toEqual([['/reminders']]);
  expect(() => jest.advanceTimersByTime(3000)).not.toThrow();
});
