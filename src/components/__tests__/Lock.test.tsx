/**
 * 23 Dec 2026, on Android: a sheet left open stayed in front of the PIN screen, and could be used without
 * the PIN. Android draws a Modal in a window of its own, above the whole page. For the same reason one left
 * open, and drawn again after the PIN, stood in front of the reminder or the invite that had been tapped.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { toast, useUi } from '@/store/ui-store';

import { Cropper } from '../Cropper';
import { lockIfAwayLong } from '../Security';
import { Sheet } from '../Sheet';
import { messageTime, ToastHost } from '../Toast';
import { VehicleSheet } from '../VehicleSheet';

let mockAway = 0;
let mockReset: { verified: boolean } | undefined;
let mockPath = '/';
let mockInFront = true;
let mockFinish: (() => void) | undefined;
const mockSave = jest.fn((_: object) => 'v1');
jest.mock('@/lib/away', () => ({ timeAway: () => mockAway, onBack: () => () => undefined }));
jest.mock('@/store/hooks', () => {
  const { useUi: ui } = jest.requireActual<typeof import('@/store/ui-store')>('@/store/ui-store');
  return { useAppLockShowing: () => ui((s) => s.locked) };
});
jest.mock('@/store/app-store', () => ({ activePinReset: () => mockReset, useApp: (pick: (s: object) => unknown) => pick({ device: {}, saveVehicle: (v: object) => mockSave(v) }) }));
jest.mock('@/store/vault', () => ({ VAULT_LOCK: false }));
jest.mock('@/store/persist-storage', () => ({}));
jest.mock('@/sync/account', () => ({}));
jest.mock('@/lib/crypto', () => ({}));
jest.mock('@/lib/crop', () => ({}));
jest.mock('@/lib/image-ops', () => ({ imageSize: async () => ({ width: 800, height: 500 }) }));
jest.mock('@/lib/device', () => ({ haptic: { tap: jest.fn(), success: jest.fn() } }));
jest.mock('expo-router', () => ({ usePathname: () => mockPath, useIsFocused: () => mockInFront }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { GestureDetector: View, GestureHandlerRootView: View, usePanGesture: () => ({}) };
});
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const fade: object = { springify: () => fade, damping: () => fade, duration: () => fade };
  return { __esModule: true, default: { View }, FadeInDown: fade, FadeOutDown: fade, useAnimatedStyle: () => ({}), useReducedMotion: () => false, useSharedValue: (v: unknown) => ({ get: () => v, set: () => undefined }), withSpring: () => 0, withTiming: (_: number, __: object, done?: (finished: boolean) => void) => {
    if (done) mockFinish = () => done(true);
    return 0;
  } };
});
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false }), useLargeTap: () => null, useRoomyText: () => false };
});
jest.mock('../AuthBits', () => ({}));
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../VehicleGlyph', () => ({ VehicleGlyph: () => null }));
jest.mock('../Marks', () => ({ NumberPlate: () => null }));
jest.mock('../MemberPicker', () => ({ FAMILY: 'family', MemberPicker: () => null }));

const lock = () => act(async () => useUi.getState().lock());
const unlock = () => act(async () => useUi.getState().unlock());

beforeEach(async () => {
  mockInFront = true;
  await unlock();
});

it('draws no sheet while Almari is locked, and the same one again after the PIN', async () => {
  await render(<Sheet visible onClose={() => undefined} title="Share"><Text>All 2 pages, one PDF</Text></Sheet>);
  expect(screen.getByText('All 2 pages, one PDF')).toBeOnTheScreen();
  await lock();
  expect(screen.queryByText('All 2 pages, one PDF')).toBeNull();
  await unlock();
  expect(screen.getByText('All 2 pages, one PDF')).toBeOnTheScreen();
});

describe('a sheet left open, when another page comes in front of its own', () => {
  const sheet = (visible = true) => <Sheet visible={visible} onClose={() => undefined} title="Share"><Text>All 2 pages, one PDF</Text></Sheet>;
  const words = () => screen.queryByText('All 2 pages, one PDF');

  it('is not drawn, after the PIN either, and is there again on the way back', async () => {
    const view = await render(sheet());
    await lock();
    mockInFront = false; // the page of the reminder just tapped, behind the PIN screen
    await unlock();
    expect(words()).toBeNull();
    mockInFront = true;
    await view.rerender(sheet());
    expect(words()).toBeOnTheScreen();
  });

  it('slides away as ever when its own button opened that page', async () => {
    const view = await render(sheet());
    mockInFront = false;
    await view.rerender(sheet(false));
    expect(words()).toBeOnTheScreen();
    await act(async () => mockFinish?.());
    expect(words()).toBeNull();
  });

  it('is not drawn once more to slide away when it was closed meanwhile', async () => {
    const view = await render(sheet());
    mockInFront = false;
    await view.rerender(sheet());
    await view.rerender(sheet(false));
    expect(words()).toBeNull();
    mockInFront = true;
    await view.rerender(sheet(false));
    expect(words()).toBeNull();
  });
});

it('a message of the sync waits behind the PIN screen, then has its whole time', async () => {
  jest.useFakeTimers();
  try {
    await render(<ToastHost />);
    await lock();
    await act(async () => toast('“PAN of Ayush” was deleted on one phone and changed on another, so it was kept.'));
    expect(screen.queryByText(/PAN of Ayush/)).toBeNull();
    await act(async () => jest.advanceTimersByTime(60_000));
    await unlock();
    expect(screen.getByText(/PAN of Ayush/)).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(6_400)); // 78 letters: 6.7 s
    expect(screen.getByText(/PAN of Ayush/)).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(600));
    expect(screen.queryByText(/PAN of Ayush/)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

it('a message stays as long as it takes to read it, and a tap closes it', async () => {
  // Short ones as they always did; what explains a next step in sentences, up to 12 s.
  expect([messageTime('Saved', false), messageTime('Moved to Recently deleted', true)]).toEqual([3_500, 6_000]);
  expect(messageTime('Android had closed Almari. Your form is back; add the page again if it is missing.', false)).toBe(6_940);
  expect(messageTime('x'.repeat(190), true)).toBe(12_000);
  const undo = jest.fn();
  await render(<ToastHost />);
  await act(async () => toast('Moved to Recently deleted', { action: { label: 'Undo', onPress: undo } }));
  await fireEvent.press(screen.getByText('Moved to Recently deleted'));
  expect(screen.queryByText('Moved to Recently deleted')).toBeNull();
  expect(undo).not.toHaveBeenCalled();
  await act(async () => toast('Moved to Recently deleted', { action: { label: 'Undo', onPress: undo } }));
  await fireEvent.press(screen.getByText('Undo'));
  expect(screen.queryByText('Moved to Recently deleted')).toBeNull();
  expect(undo).toHaveBeenCalledTimes(1);
});

it('on the sign-in page of a PIN reset, which stands in front of the PIN screen, messages show', async () => {
  mockReset = { verified: false };
  mockPath = '/auth/sign-in';
  try {
    await render(<ToastHost />);
    await lock();
    await act(async () => toast('Sent again'));
    expect(screen.getByText('Sent again')).toBeOnTheScreen();
  } finally {
    mockReset = undefined;
    mockPath = '/';
  }
});

it('nor the photo being cropped', async () => {
  const crop = () => <Cropper visible uri="file:///aadhaar.jpg" name="aadhaar.jpg" onDone={() => undefined} onClose={() => undefined} testID="crop" />;
  const view = await render(crop());
  expect(screen.getByTestId('crop')).toBeOnTheScreen();
  await lock();
  expect(screen.queryByTestId('crop')).toBeNull();
  await unlock();
  expect(screen.getByTestId('crop')).toBeOnTheScreen();
  mockInFront = false;
  await view.rerender(crop());
  expect(screen.queryByTestId('crop')).toBeNull();
});

it('keeps what was typed in the vehicle sheet, and starts fresh each time it is opened', async () => {
  const family = { members: [] } as unknown as React.ComponentProps<typeof VehicleSheet>['family'];
  const sheet = (visible: boolean) => <VehicleSheet visible={visible} onClose={() => undefined} family={family} />;
  const view = await render(sheet(true));
  await fireEvent.changeText(screen.getByTestId('vehicle-name'), 'Papa ki Swift');
  await lock();
  expect(screen.queryByTestId('vehicle-name')).toBeNull();
  await unlock();
  expect(screen.getByTestId('vehicle-name').props.value).toBe('Papa ki Swift');
  await view.rerender(sheet(false));
  await view.rerender(sheet(true));
  expect(screen.getByTestId('vehicle-name').props.value).toBe('');
});

it('asks for the lock and for the page in front in every file that opens a window of its own', () => {
  const src = join(__dirname, '../..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.includes('__tests__'));
  const own = files.map((f) => ({ f, text: readFileSync(join(src, f), 'utf8') })).filter(({ text }) => /<Modal\b|\bAlert\./.test(text));
  expect(own.map(({ f }) => f)).toEqual(expect.arrayContaining(['components/Cropper.tsx', 'components/Sheet.tsx']));
  expect(own.filter(({ text }) => !text.includes('= useAppLockShowing()') || !text.includes('= useIsFocused()')).map(({ f }) => f)).toEqual([]);
});

describe('a page that Android builds again', () => {
  it('is locked before it is drawn when Almari was away for more than a minute', () => {
    mockAway = 60_001;
    lockIfAwayLong();
    expect(useUi.getState().locked).toBe(true);
  });

  it('and not after a shorter time, such as taking a photo', () => {
    mockAway = 60_000;
    lockIfAwayLong();
    expect(useUi.getState().locked).toBe(false);
  });
});
