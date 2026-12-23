/**
 * Two of Almari's screens overlapping, with the real expo-router: Android starts the new one, then takes
 * the old one down (the phone's display size or language was changed). On 23 Dec 2026 the next tap that
 * opened a page closed the app.
 */
import { act, renderRouter, type RenderRouterResult } from 'expo-router/testing-library';
import { router, Stack, useNavigationContainerRef } from 'expo-router';
import { Text } from 'react-native';

import { useRouterKept } from '../router-kept';

/** A real screen draws Almari's pages only once Android has said where the edges of the screen are: until then expo-router is set up, and no page is there. */
let mockEdgesLate = false;
let mockEdges: (() => void)[] = [];
jest.mock('react-native-safe-area-context', () => {
  const real = jest.requireActual('react-native-safe-area-context');
  const { useEffect, useState } = jest.requireActual<typeof import('react')>('react');
  function SafeAreaProvider(props: { children?: React.ReactNode }) {
    const [known, setKnown] = useState(!mockEdgesLate);
    useEffect(() => {
      mockEdges.push(() => setKnown(true));
    }, []);
    return known ? <real.SafeAreaProvider {...props} /> : null;
  }
  return { ...real, SafeAreaProvider };
});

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
  mockEdgesLate = false;
  mockEdges = [];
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

it('also when the old one goes before the new one has drawn a page, as Android does it', async () => {
  const old = await next();
  mockEdgesLate = true;
  const fresh = await next();
  expect(fresh.queryByText('Home')).toBeNull();
  await old.unmount();
  await act(async () => mockEdges.at(-1)?.());
  sees(fresh, 'Home');
  await push('/paper');
  sees(fresh, 'Paper');
  expect(router.canGoBack()).toBe(true);
  await act(async () => router.back());
  sees(fresh, 'Home');
  expect(router.canGoBack()).toBe(false);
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
