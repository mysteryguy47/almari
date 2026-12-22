/**
 * Wheel pickers, like the iPhone's: scroll or tap to choose, the middle row
 * is the choice, rows above and below tilt away and fade. Used for task due
 * dates and times, and the family's year of establishment. Each column is an
 * "adjustable" control for screen readers (swipe up or down to change), and on
 * the web a slider you can reach with Tab and turn with the arrow keys (report M13).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { interpolate, useAnimatedRef, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { daysInMonth } from '@/domain/dates';
import { haptic } from '@/lib/device';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

import { Button, REPEAT_TAP_MS, type ButtonProps } from './Button';
import { T } from './Text';

const ITEM = 44;
const VISIBLE = 5;
const PAD = ITEM * Math.floor(VISIBLE / 2);

export interface WheelItem<V> {
  value: V;
  label: string;
}

function WheelRow({ index, label, y, onPress, testID }: { index: number; label: string; y: SharedValue<number>; onPress: () => void; testID?: string }) {
  const style = useAnimatedStyle(() => {
    const d = (index * ITEM - y.get()) / ITEM;
    const a = Math.min(Math.abs(d), 3);
    return {
      opacity: interpolate(a, [0, 1, 2, 3], [1, 0.55, 0.28, 0.12]),
      transform: [{ perspective: 500 }, { rotateX: `${Math.max(-60, Math.min(60, -d * 20))}deg` }, { scale: interpolate(a, [0, 2], [1, 0.9]) }],
    };
  });
  return (
    <Pressable onPress={onPress} style={styles.row} testID={testID} accessible={false}>
      <Animated.View style={style}>
        <T variant="heading" align="center" numberOfLines={1}>{label}</T>
      </Animated.View>
    </Pressable>
  );
}

/** Told when a wheel starts turning, and when it has landed (right after its new value). */
export type OnTurning = (turning: boolean) => void;

export interface Turning {
  /** How many wheels turn right now. */
  count: RefObject<number>;
  /** Goes up as the last of them lands. */
  landings: number;
  tell: OnTurning;
}

/** For a form with wheels: `tell` goes to each wheel as onTurning, the whole to its WheelSave. */
export function useTurning(): Turning {
  const count = useRef(0);
  const [landings, setLandings] = useState(0);
  const tell = useCallback((turning: boolean) => {
    count.current += turning ? 1 : -1;
    if (!count.current) setLandings((n) => n + 1);
  }, []);
  return { count, landings, tell };
}

/**
 * Save for a form with wheels. A wheel's value changes only as it lands, so Save tapped while one still
 * turned kept the old date (23 Dec 2026). Tapped then, it saves as soon as they have landed.
 */
export function WheelSave({ turning, onPress, ...button }: ButtonProps & { turning: Turning }) {
  const { count, landings } = turning;
  const asked = useRef(false);
  const savedAt = useRef(0);
  // Runs with the render that brings the new value along, so onPress knows it.
  useEffect(() => {
    if (!asked.current || count.current) return;
    asked.current = false;
    savedAt.current = Date.now();
    onPress();
  }, [count, landings, onPress]);
  const press = () => {
    if (count.current) asked.current = true;
    // An impatient second tap, as the first one's save goes through: once is enough.
    else if (Date.now() - savedAt.current >= REPEAT_TAP_MS) onPress();
  };
  return <Button {...button} onPress={press} />;
}

export function WheelColumn<V extends string | number>({
  items, value, onChange, onTurning, width, label, testID,
}: { items: WheelItem<V>[]; value: V; onChange: (v: V) => void; onTurning?: OnTurning; width: number; label: string; testID?: string }) {
  const ref = useAnimatedRef<Animated.ScrollView>();
  const index = Math.max(0, items.findIndex((i) => i.value === value));
  const y = useSharedValue(index * ITEM);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ items, value, onChange, onTurning });
  useEffect(() => {
    latest.current = { items, value, onChange, onTurning };
  });
  const turning = useRef(false);
  const tell = (now: boolean) => {
    if (turning.current === now) return;
    turning.current = now;
    latest.current.onTurning?.(now);
  };
  // A wheel put away while it turns ("Type the date instead") never lands.
  useEffect(() => () => {
    if (!turning.current) return;
    turning.current = false;
    latest.current.onTurning?.(false);
  }, []);

  // Start at the value (the web ignores contentOffset), then follow it when it changes from
  // outside: a quick chip, or a shorter month clamping the day.
  const placed = useRef(false);
  const place = () => {
    placed.current = true;
    ref.current?.scrollTo({ y: index * ITEM, animated: false });
    y.set(index * ITEM);
  };
  useEffect(() => {
    if (placed.current && Math.round(y.get() / ITEM) !== index) ref.current?.scrollTo({ y: index * ITEM, animated: true });
  }, [index, ref, y]);

  const settle = (offset: number) => {
    if (timer.current) clearTimeout(timer.current);
    // Put in its place at the start, or nudged there after landing, it is not turning.
    if (Math.abs(offset - index * ITEM) > 2) tell(true);
    timer.current = setTimeout(() => {
      const { items: list, value: current, onChange: change } = latest.current;
      const i = Math.max(0, Math.min(list.length - 1, Math.round(offset / ITEM)));
      ref.current?.scrollTo({ y: i * ITEM, animated: true });
      if (list[i] && list[i].value !== current) {
        haptic.tap();
        change(list[i].value);
      }
      tell(false);
    }, Platform.OS === 'web' ? 140 : 60);
  };

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      y.set(e.contentOffset.y);
      scheduleOnRN(settle, e.contentOffset.y);
    },
  });

  const step = (by: number) => {
    const i = Math.max(0, Math.min(items.length - 1, index + by));
    if (i !== index) onChange(items[i].value);
  };

  // A slider, as ARIA has it (re-test N25): Up and Right raise the value, Down and Left lower it,
  // Page Up/Down by five, Home/End to the lowest and highest. Some wheels list the newest year first,
  // so "up" follows the values, not the rows.
  const first = items[0]?.value;
  const last = items[items.length - 1]?.value;
  const numeric = typeof first === 'number' && typeof last === 'number';
  const up = numeric && (last as number) < (first as number) ? -1 : 1;
  const keys: Record<string, (() => void) | undefined> = {
    ArrowUp: () => step(up), ArrowRight: () => step(up), ArrowDown: () => step(-up), ArrowLeft: () => step(-up),
    PageUp: () => step(5 * up), PageDown: () => step(-5 * up), Home: () => step(-up * items.length), End: () => step(up * items.length),
  };
  const now = items[index]?.value;
  const web = Platform.OS === 'web'
    ? ({
        role: 'slider',
        tabIndex: 0,
        'aria-label': label,
        'aria-valuemin': numeric ? Math.min(first as number, last as number) : 0,
        'aria-valuemax': numeric ? Math.max(first as number, last as number) : items.length - 1,
        'aria-valuenow': numeric && typeof now === 'number' ? now : index,
        'aria-valuetext': items[index]?.label,
        'aria-orientation': 'vertical',
        onKeyDown: (e: { key: string; preventDefault: () => void }) => {
          const go = keys[e.key];
          if (!go) return;
          e.preventDefault();
          go();
        },
      } as object)
    : {};

  return (
    <View
      // The keyboard's focus ring comes from public/index.html ([role=slider]:focus-visible).
      style={{ width, height: ITEM * VISIBLE, borderRadius: radius.sm }}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: items[index]?.label }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? up : -up)}
      testID={testID}
      {...web}
    >
      <Animated.ScrollView
        ref={ref}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM}
        decelerationRate="fast"
        // Android: without this the page's own scroll takes the swipe and the wheel never turns.
        nestedScrollEnabled
        contentOffset={{ x: 0, y: index * ITEM }}
        onLayout={() => {
          if (!placed.current) requestAnimationFrame(place);
        }}
        contentContainerStyle={{ paddingVertical: PAD }}
      >
        {items.map((item, i) => (
          <WheelRow
            key={String(item.value)}
            index={i}
            label={item.label}
            y={y}
            testID={testID ? `${testID}-${item.value}` : undefined}
            onPress={() => {
              ref.current?.scrollTo({ y: i * ITEM, animated: true });
              if (item.value !== value) onChange(item.value);
            }}
          />
        ))}
      </Animated.ScrollView>
    </View>
  );
}

/** The frame behind a set of wheels: a band marks the chosen row. */
export function WheelFrame({ children }: { children: React.ReactNode }) {
  const { palette } = useTheme();
  return (
    <View style={[styles.frame, { backgroundColor: palette.surface, borderColor: palette.line }]}>
      <View pointerEvents="none" style={[styles.band, { backgroundColor: palette.surfaceAlt }]} />
      <View style={styles.columns}>{children}</View>
    </View>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * The value as the wheels last told it, known before the next render. Flicked one after the other, two
 * wheels can land together, and the second would build on the value from before the first: its change
 * was lost (23 Dec 2026).
 */
function useTold(value: string, onChange: (v: string) => void) {
  const told = useRef(value);
  useLayoutEffect(() => {
    told.current = value;
  }, [value]);
  const tell = (next: string) => {
    told.current = next;
    onChange(next);
  };
  return { told, tell };
}

/** A date as day, month and year wheels. Value is "YYYY-MM-DD". */
export function DateWheel({ value, onChange, onTurning, fromYear, toYear, testID }: { value: string; onChange: (v: string) => void; onTurning?: OnTurning; fromYear: number; toYear: number; testID?: string }) {
  const [y, m, d] = value.split('-').map(Number);
  const days = useMemo(() => Array.from({ length: daysInMonth(y, m) }, (_, i) => ({ value: i + 1, label: String(i + 1) })), [y, m]);
  const months = useMemo(() => MONTHS.map((label, i) => ({ value: i + 1, label })), []);
  const years = useMemo(() => Array.from({ length: toYear - fromYear + 1 }, (_, i) => ({ value: fromYear + i, label: String(fromYear + i) })), [fromYear, toYear]);
  const { told, tell } = useTold(value, onChange);
  const set = (turned: { y?: number; m?: number; d?: number }) => {
    const [ty, tm, td] = told.current.split('-').map(Number);
    const next = { y: ty, m: tm, d: td, ...turned };
    tell(`${next.y}-${pad2(next.m)}-${pad2(Math.min(next.d, daysInMonth(next.y, next.m)))}`);
  };
  return (
    <>
      <WheelColumn items={days} value={Math.min(d, days.length)} onChange={(v) => set({ d: v })} onTurning={onTurning} width={56} label="Day" testID={testID && `${testID}-day`} />
      <WheelColumn items={months} value={m} onChange={(v) => set({ m: v })} onTurning={onTurning} width={70} label="Month" testID={testID && `${testID}-month`} />
      <WheelColumn items={years} value={y} onChange={(v) => set({ y: v })} onTurning={onTurning} width={78} label="Year" testID={testID && `${testID}-year`} />
    </>
  );
}

/** "18:07" as the time wheels show it: 6, 05, pm. */
function clock(time: string): { h12: number; min: number; half: string } {
  const [h, min] = time.split(':').map(Number);
  return { h12: h % 12 === 0 ? 12 : h % 12, min: min - (min % 5), half: h >= 12 ? 'pm' : 'am' };
}

/** A time as hour, minute (every 5) and am/pm wheels. Value is "HH:mm", 24-hour. */
export function TimeWheel({ value, onChange, onTurning, testID }: { value: string; onChange: (v: string) => void; onTurning?: OnTurning; testID?: string }) {
  const { h12, min, half } = clock(value);
  const hours = useMemo(() => Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: String(i + 1) })), []);
  const minutes = useMemo(() => Array.from({ length: 12 }, (_, i) => ({ value: i * 5, label: pad2(i * 5) })), []);
  const halves = useMemo(() => [{ value: 'am', label: 'am' }, { value: 'pm', label: 'pm' }], []);
  const { told, tell } = useTold(value, onChange);
  const set = (turned: { h12?: number; min?: number; half?: string }) => {
    const next = { ...clock(told.current), ...turned };
    tell(`${pad2((next.h12 % 12) + (next.half === 'pm' ? 12 : 0))}:${pad2(next.min)}`);
  };
  return (
    <>
      <WheelColumn items={hours} value={h12} onChange={(v) => set({ h12: v })} onTurning={onTurning} width={52} label="Hour" testID={testID && `${testID}-hour`} />
      <WheelColumn items={minutes} value={min} onChange={(v) => set({ min: v })} onTurning={onTurning} width={52} label="Minute" testID={testID && `${testID}-minute`} />
      <WheelColumn items={halves} value={half} onChange={(v) => set({ half: v })} onTurning={onTurning} width={56} label="Morning or evening" testID={testID && `${testID}-ampm`} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { height: ITEM, justifyContent: 'center' },
  frame: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, paddingHorizontal: space.sm, overflow: 'hidden', alignSelf: 'stretch' },
  band: { position: 'absolute', left: space.sm, right: space.sm, top: PAD, height: ITEM, borderRadius: radius.sm },
  columns: { flexDirection: 'row', justifyContent: 'center', gap: space.xs },
});
