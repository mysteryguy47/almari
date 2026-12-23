/**
 * 23 Dec 2026, on Android: a sheet left open stayed in front of the PIN screen, and could be used without
 * the PIN. Android draws a Modal in a window of its own, above the whole page.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { useUi } from '@/store/ui-store';

import { Cropper } from '../Cropper';
import { lockIfAwayLong } from '../Security';
import { Sheet } from '../Sheet';
import { VehicleSheet } from '../VehicleSheet';

let mockAway = 0;
const mockSave = jest.fn((_: object) => 'v1');
jest.mock('@/lib/away', () => ({ timeAway: () => mockAway, onBack: () => () => undefined }));
jest.mock('@/store/hooks', () => {
  const { useUi: ui } = jest.requireActual<typeof import('@/store/ui-store')>('@/store/ui-store');
  return { useAppLockShowing: () => ui((s) => s.locked) };
});
jest.mock('@/store/app-store', () => ({ activePinReset: () => undefined, useApp: (pick: (s: object) => unknown) => pick({ saveVehicle: (v: object) => mockSave(v) }) }));
jest.mock('@/store/vault', () => ({ VAULT_LOCK: false }));
jest.mock('@/store/persist-storage', () => ({}));
jest.mock('@/sync/account', () => ({}));
jest.mock('@/lib/crypto', () => ({}));
jest.mock('@/lib/crop', () => ({}));
jest.mock('@/lib/image-ops', () => ({ imageSize: async () => ({ width: 800, height: 500 }) }));
jest.mock('@/lib/device', () => ({ haptic: { tap: jest.fn(), success: jest.fn() } }));
jest.mock('expo-router', () => ({}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (f: (...a: unknown[]) => void, ...a: unknown[]) => f(...a) }));
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { GestureDetector: View, GestureHandlerRootView: View, usePanGesture: () => ({}) };
});
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: { View }, useAnimatedStyle: () => ({}), useReducedMotion: () => false, useSharedValue: (v: unknown) => ({ get: () => v, set: () => undefined }), withSpring: () => 0, withTiming: () => 0 };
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

beforeEach(unlock);

it('draws no sheet while Almari is locked, and the same one again after the PIN', async () => {
  await render(<Sheet visible onClose={() => undefined} title="Share"><Text>All 2 pages, one PDF</Text></Sheet>);
  expect(screen.getByText('All 2 pages, one PDF')).toBeOnTheScreen();
  await lock();
  expect(screen.queryByText('All 2 pages, one PDF')).toBeNull();
  await unlock();
  expect(screen.getByText('All 2 pages, one PDF')).toBeOnTheScreen();
});

it('nor the photo being cropped', async () => {
  await render(<Cropper visible uri="file:///aadhaar.jpg" name="aadhaar.jpg" onDone={() => undefined} onClose={() => undefined} testID="crop" />);
  expect(screen.getByTestId('crop')).toBeOnTheScreen();
  await lock();
  expect(screen.queryByTestId('crop')).toBeNull();
  await unlock();
  expect(screen.getByTestId('crop')).toBeOnTheScreen();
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

it('asks useAppLockShowing in every file that opens a window of its own', () => {
  const src = join(__dirname, '../..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.includes('__tests__'));
  const own = files.map((f) => ({ f, text: readFileSync(join(src, f), 'utf8') })).filter(({ text }) => /<Modal\b|\bAlert\./.test(text));
  expect(own.map(({ f }) => f)).toEqual(expect.arrayContaining(['components/Cropper.tsx', 'components/Sheet.tsx']));
  expect(own.filter(({ text }) => !text.includes('= useAppLockShowing()')).map(({ f }) => f)).toEqual([]);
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
