/**
 * Two of Almari's screens overlapping, with the real expo-router: Android starts the new one, then takes
 * the old one down (the phone's display size or language was changed). On 23 Dec 2026 the next tap that
 * opened a page closed the app.
 */
import { act, renderRouter, type RenderRouterResult } from 'expo-router/testing-library';
import { router, Stack, useNavigationContainerRef } from 'expo-router';
import { Text } from 'react-native';

import { useRouterKept } from '../router-kept';

let mockKept = true;
let mockRef: ReturnType<typeof useNavigationContainerRef>;

const start = () =>
  renderRouter({
    _layout: function Layout() {
      mockRef = useNavigationContainerRef();
      // Not a condition that changes while a screen lives.
      // eslint-disable-next-line react-hooks/rules-of-hooks
      if (mockKept) useRouterKept();
      return <Stack />;
    },
    index: () => <Text>Home</Text>,
    paper: () => <Text>Paper</Text>,
    task: () => <Text>Task</Text>,
  });
const push = (to: '/paper' | '/task') => act(async () => router.push(to as never));
const sees = (screen: RenderRouterResult, text: string) => expect(screen.getByText(text)).toBeOnTheScreen();

let screens: RenderRouterResult[] = [];
const next = async () => {
  const screen = await start();
  screens.push(screen);
  return screen;
};
beforeEach(() => {
  mockKept = true;
  screens = [];
  // expo-router says in development that there are two at once: that is what is tested here.
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  for (const s of screens) await s.unmount();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('without it, expo-router is switched off for the new screen when the old one goes', async () => {
  mockKept = false;
  const old = await next();
  await next();
  await old.unmount();
  expect(() => router.push('/paper' as never)).toThrow('imperative router is unavailable');
  expect(mockRef.current).toBeNull();
});

it('the new screen goes on opening pages, and back, after the old one has gone', async () => {
  const old = await next();
  const fresh = await next();
  await old.unmount();
  sees(fresh, 'Home');
  expect(router.canGoBack()).toBe(false);
  await push('/paper');
  sees(fresh, 'Paper');
  expect(router.canGoBack()).toBe(true);
  await act(async () => router.back());
  expect(router.canGoBack()).toBe(false);
  sees(fresh, 'Home');
});

it('also after three in a row, the first two going last', async () => {
  const first = await next();
  const second = await next();
  const third = await next();
  await first.unmount();
  await second.unmount();
  await push('/task');
  sees(third, 'Task');
  expect(router.canGoBack()).toBe(true);
});

it('the newest one gets it back, also while an older one is still there', async () => {
  const first = await next();
  const second = await next();
  const third = await next();
  await second.unmount();
  await push('/paper');
  sees(third, 'Paper');
  expect(first.queryByText('Paper')).toBeNull();
});

it('and when the old one goes first, as with a page Android threw away', async () => {
  const old = await next();
  await old.unmount();
  expect(() => router.push('/paper' as never)).toThrow('imperative router is unavailable');
  const fresh = await next();
  await push('/paper');
  sees(fresh, 'Paper');
});
