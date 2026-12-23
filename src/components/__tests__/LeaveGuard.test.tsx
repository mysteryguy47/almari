/**
 * Leaving a form with something typed in it asks first (re-test N27), with the real expo-router and the page's
 * real back arrow. On a busy phone the first letter can come in behind the tap on the arrow (23 Dec 2026).
 */
// Almari's own first: expo-router's testing library puts a stand-in of its own for the animations, without views.
import { Button } from '../Button';
import { TextField } from '../Fields';
import { goBack, Screen } from '../Layout';
import { useLeaveGuard } from '../LeaveGuard';

import { act, renderRouter, screen } from 'expo-router/testing-library';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Text, TextInput } from 'react-native';

import { LETTERS_LAND_MS } from '@/lib/after-drawing';

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: { View }, FadeIn: { duration: () => undefined }, useAnimatedStyle: () => ({}), useSharedValue: () => ({ get: () => 0, set: () => undefined }), withSpring: () => 0 };
});
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../Bits', () => ({ Chip: () => null, IconTile: () => null }));
jest.mock('../Sheet', () => {
  const { Text: Words } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Sheet: ({ visible, title, children }: { visible: boolean; title: string; children: React.ReactNode }) => (visible ? <><Words>{title}</Words>{children}</> : null) };
});
jest.mock('@/lib/device', () => ({ haptic: { press: jest.fn() } }));
jest.mock('@/lib/motion', () => ({ useMotion: () => false, useFades: () => false }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false, textScale: 1, scheme: 'light' }), useLargeTap: () => null, useRoomyText: () => false };
});

function Form() {
  const [title, setTitle] = useState('');
  const leave = useLeaveGuard({ title });
  const save = () => {
    leave.allow();
    goBack();
  };
  return (
    <Screen title="Form" footer={<Button label="Save" onPress={save} testID="save" />}>
      <TextField label="Title" value={title} onChangeText={setTitle} testID="title" />
      {leave.sheet}
    </Screen>
  );
}

const box = TextInput as unknown as { State?: { currentlyFocusedInput: () => unknown } };
const before = box.State;
/** What the phone hands over in one go; then the moment a tap waits for late letters. */
const together = async (...events: (() => void)[]) => {
  await act(async () => {
    for (const e of events) e();
  });
};
const settle = () => act(async () => jest.advanceTimersByTime(LETTERS_LAND_MS));
type Props = { onClick: (e: object) => void; onChangeText: (t: string) => void };
const type = (text: string) => () => (screen.getByTestId('title').props as Props).onChangeText(text);
const arrow = () => (screen.getByLabelText('Back').props as Props).onClick({});
const press = (id: string) => () => (screen.getByTestId(id).props as Props).onClick({});
const QUESTION = 'Discard your changes?';

const open = async (initialUrl = '/') => {
  await renderRouter({ _layout: () => <Stack screenOptions={{ headerShown: false }} />, index: () => <Text>Home</Text>, form: Form }, { initialUrl });
  if (initialUrl === '/') await act(async () => router.push('/form' as never));
  expect(screen.getByTestId('title')).toBeOnTheScreen();
};

beforeEach(() => {
  box.State = { currentlyFocusedInput: () => ({}) };
});
afterEach(() => {
  box.State = before;
  jest.useRealTimers();
});

it('goes back without a word when nothing was typed', async () => {
  await open();
  await together(arrow);
  await settle();
  expect(screen.queryByTestId('title')).toBeNull();
  expect(screen.getByText('Home')).toBeOnTheScreen();
});

it('asks also when the first letter comes in behind the tap on the arrow', async () => {
  await open();
  await together(arrow);
  await together(type('R'));
  await settle();
  expect(screen.getByText(QUESTION)).toBeOnTheScreen();
  expect(screen.getByTestId('title').props.value).toBe('R');
});

it('Keep editing stays with what was typed; Discard goes back', async () => {
  await open();
  await together(type('Renew'), arrow);
  await settle();
  await together(press('leave-keep'));
  await settle();
  expect(screen.queryByText(QUESTION)).toBeNull();
  expect(screen.getByTestId('title').props.value).toBe('Renew');
  await together(arrow);
  await settle();
  await together(press('leave-discard'));
  await settle();
  expect(screen.queryByTestId('title')).toBeNull();
  expect(screen.getByText('Home')).toBeOnTheScreen();
});

it('does not ask after Save', async () => {
  await open();
  await together(type('Renew'), press('save'));
  await settle();
  expect(screen.queryByText(QUESTION)).toBeNull();
  expect(screen.queryByTestId('title')).toBeNull();
});

it('opened from a link, with nothing under it: asks before it goes Home', async () => {
  await open('/form');
  await together(type('Renew'), arrow);
  await settle();
  expect(screen.getByText(QUESTION)).toBeOnTheScreen();
  await together(press('leave-discard'));
  await settle();
  expect(screen.getByText('Home')).toBeOnTheScreen();
});

it('and after Save there it goes Home without asking', async () => {
  await open('/form');
  await together(type('Renew'), press('save'));
  await settle();
  expect(screen.queryByText(QUESTION)).toBeNull();
  expect(screen.getByText('Home')).toBeOnTheScreen();
});
