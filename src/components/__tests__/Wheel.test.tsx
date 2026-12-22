import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { DateWheel, TimeWheel, useTurning, WheelSave } from '../Wheel';

// Animations need a phone. What the wheels need of them: scrolling reported as it happens.
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (run: (...a: unknown[]) => void, ...args: unknown[]) => run(...args) }));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual<typeof import('react')>('react');
  const { ScrollView, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: { ScrollView, View },
    interpolate: () => 1,
    useAnimatedRef: () => useRef(null),
    useAnimatedScrollHandler: (on: { onScroll: (e: unknown) => void }) => (e: { nativeEvent: unknown }) => on.onScroll(e.nativeEvent),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => true,
    useSharedValue: (first: number) => {
      const at = useRef(first);
      return { get: () => at.current, set: (v: number) => void (at.current = v) };
    },
    withSpring: (v: number) => v,
  };
});
// The button's looks: the light colours, no icons, and nothing read from the phone.
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false }), useLargeTap: () => null, useRoomyText: () => false };
});

const ROW = 44;
const LANDS_MS = 60;

function Form({ onSave }: { onSave: (due: string) => void }) {
  const [date, setDate] = useState('2026-12-24');
  const [time, setTime] = useState('18:00');
  const turning = useTurning();
  return (
    <>
      <DateWheel value={date} onChange={setDate} onTurning={turning.tell} fromYear={2026} toYear={2030} testID="date" />
      <TimeWheel value={time} onChange={setTime} onTurning={turning.tell} testID="time" />
      <WheelSave label="Save" turning={turning} onPress={() => onSave(`${date} ${time}`)} testID="save" />
    </>
  );
}

/** The wheel passes, or stands at, this many rows from its top. */
const scroll = (wheel: string, rows: number) =>
  fireEvent.scroll(screen.getByTestId(wheel).children[0] as Parameters<typeof fireEvent.scroll>[0], { nativeEvent: { contentOffset: { y: rows * ROW } } });
const day = (n: number) => scroll('date-day', n - 1);
const month = (n: number) => scroll('date-month', n - 1);
const lands = () => act(async () => jest.advanceTimersByTime(LANDS_MS));
const tapSave = () => fireEvent.press(screen.getByTestId('save'));

describe('a form with wheels', () => {
  const save = jest.fn();
  beforeEach(async () => {
    jest.useFakeTimers();
    save.mockClear();
    await render(<Form onSave={save} />);
  });
  afterEach(() => jest.useRealTimers());

  it('saves at once when no wheel turns', async () => {
    await tapSave();
    expect(save.mock.calls).toEqual([['2026-12-24 18:00']]);
  });

  it('Save tapped while a wheel still turns keeps the date it lands on, not the old one (23 Dec 2026)', async () => {
    await day(24.6);
    await tapSave();
    await day(25.8);
    expect(save).not.toHaveBeenCalled();
    await day(26);
    await lands();
    expect(save.mock.calls).toEqual([['2026-12-26 18:00']]);
  });

  it('saves too when the wheel comes back to the date it had', async () => {
    await day(24.6);
    await tapSave();
    await day(24);
    await lands();
    expect(save.mock.calls).toEqual([['2026-12-24 18:00']]);
  });

  it('waits for the last of the wheels', async () => {
    await day(26);
    await act(async () => jest.advanceTimersByTime(LANDS_MS - 20));
    await month(11);
    await tapSave();
    await act(async () => jest.advanceTimersByTime(20));
    expect(save).not.toHaveBeenCalled();
    await lands();
    expect(save.mock.calls).toEqual([['2026-11-26 18:00']]);
  });

  it('two wheels landing together both count (23 Dec 2026)', async () => {
    await day(26);
    await month(11);
    await scroll('time-hour', 8);
    await scroll('time-minute', 6);
    await scroll('time-ampm', 0);
    await lands();
    await tapSave();
    expect(save.mock.calls).toEqual([['2026-11-26 09:30']]);
  });

  it('a landing nobody waited for saves nothing, and being put in its place is no turn', async () => {
    await day(24);
    await tapSave();
    expect(save).toHaveBeenCalledTimes(1);
    await day(26);
    await lands();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('an impatient second tap, just after the wheel has landed, does not save twice', async () => {
    await day(24.6);
    await tapSave();
    for (let t = 0; t < 900; t += 50) {
      await day(24.6 + t / 900);
      await act(async () => jest.advanceTimersByTime(50));
    }
    await day(26);
    await lands();
    expect(save.mock.calls).toEqual([['2026-12-26 18:00']]);
    await act(async () => jest.advanceTimersByTime(150));
    await tapSave();
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(900));
    await tapSave();
    expect(save).toHaveBeenCalledTimes(2);
  });
});
