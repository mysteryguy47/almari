import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { PinPad } from '../PinPad';

// The pad's looks need a phone; what is tested is which digits it takes.
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: { View }, useAnimatedStyle: () => ({}), useSharedValue: () => ({ get: () => 0, set: () => undefined }), withSequence: () => 0, withTiming: () => 0 };
});
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/device', () => ({ haptic: { tap: jest.fn(), warn: jest.fn() } }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false }), useLargeTap: () => null, useRoomyText: () => false };
});

const submit = jest.fn();
const tap = (key: string) => fireEvent.press(screen.getByTestId(`pin-${key}`));
/** Taps the phone hands over together: the pad is not drawn again in between. */
const together = (keys: string) =>
  act(async () => {
    for (const k of keys) (screen.getByTestId(`pin-${k}`).props as { onClick: (e: object) => void }).onClick({});
  });
const dots = () => screen.getByLabelText(/of 4 digits entered/).props.accessibilityLabel as string;

describe('the PIN pad', () => {
  beforeEach(async () => {
    submit.mockReset().mockResolvedValue(true);
    await render(<PinPad onSubmit={submit} testID="pin" />);
  });

  it('takes digits one by one', async () => {
    await tap('4');
    await tap('8');
    expect(dots()).toBe('2 of 4 digits entered');
    await tap('2');
    await tap('1');
    expect(submit.mock.calls).toEqual([['4821']]);
  });

  it('loses none that come together while the phone is busy (23 Dec 2026)', async () => {
    await together('48');
    expect(dots()).toBe('2 of 4 digits entered');
    await together('21');
    expect(submit.mock.calls).toEqual([['4821']]);
  });

  it('a whole PIN at once is checked once; what comes after it is not part of it', async () => {
    await together('482199');
    expect(submit.mock.calls).toEqual([['4821']]);
  });

  it('a wrong PIN clears the dots, and the next one starts from nothing', async () => {
    submit.mockResolvedValueOnce(false);
    await together('1111');
    expect(dots()).toBe('0 of 4 digits entered');
    await together('4821');
    expect(submit.mock.calls).toEqual([['1111'], ['4821']]);
  });

  it('Delete takes back the last digit, also in the same moment', async () => {
    await act(async () => {
      for (const k of ['4', '9', 'Delete', '8', '2', '1']) (screen.getByTestId(`pin-${k}`).props as { onClick: (e: object) => void }).onClick({});
    });
    expect(submit.mock.calls).toEqual([['4821']]);
  });
});
