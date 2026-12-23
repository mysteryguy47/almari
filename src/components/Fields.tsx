import { useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Platform, Pressable, StyleSheet, Switch, TextInput, View, type KeyboardTypeOptions, type TextInputProps, type ViewStyle } from 'react-native';

import { parseDob, parseISODate, readDateBoxes } from '@/domain/dates';
import { charLength, type Check } from '@/domain/validation';
import { useAfterDrawing } from '@/lib/after-drawing';
import { useTheme, useLargeTap } from '@/theme/ThemeProvider';
import { fonts, radius, space } from '@/theme/tokens';

import { Chip } from './Bits';
import { Icon } from './Icon';
import { T } from './Text';

/** No browser focus outline on the bare input: the rounded field draws the ring itself. */
const NO_OUTLINE = (Platform.OS === 'web' ? { outlineStyle: 'none', outlineWidth: 0 } : {}) as object;

/** The soft ring around a focused field, following its rounded corners. */
export function focusRing(color: string): ViewStyle {
  return { boxShadow: `0 0 0 3px ${color}` } as ViewStyle;
}

export interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  /** Shows a counter and stops typing at this length. */
  max?: number;
  check?: Check;
  /** Show the check only after the person has tried to save. */
  showCheck?: boolean;
  helper?: string;
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoComplete?: TextInputProps['autoComplete'];
  multiline?: boolean;
  required?: boolean;
  testID?: string;
  right?: ReactNode;
  onSubmitEditing?: () => void;
  /**
   * Recovery words and the Recovery Kit (re-test N5): no suggestions, no keyboard learning, no
   * autofill and no spell check, so the words never reach the keyboard's dictionary or a browser's.
   */
  privateText?: boolean;
}

export function TextField({
  label, value, onChangeText, placeholder, max, check, showCheck = true, helper, secure, keyboardType, autoCapitalize,
  autoComplete, multiline, required, testID, right, onSubmitEditing, privateText,
}: TextFieldProps) {
  const { palette, textScale } = useTheme();
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  const submit = useAfterDrawing(onSubmitEditing); // the keyboard's own Done or Go
  const visibleCheck = showCheck && check && check.level !== 'ok' ? check : undefined;
  const borderColor = visibleCheck?.level === 'error' ? palette.sindoor : focused ? palette.accent : palette.line;
  return (
    <View style={styles.field}>
      <View style={styles.labelRow}>
        <T variant="smallStrong" color="ink2">
          {label}
          {required ? <T variant="smallStrong" color="sindoor"> *</T> : null}
        </T>
        {max ? (
          <T variant="small" color={charLength(value) > max ? 'sindoor' : 'ink3'}>
            {charLength(value)}/{max}
          </T>
        ) : null}
      </View>
      <View style={[styles.inputWrap, { borderColor, backgroundColor: palette.surface }, focused ? focusRing(visibleCheck?.level === 'error' ? palette.sindoorSoft : palette.accentSoft) : null]}>
        <TextInput
          testID={testID}
          accessibilityLabel={label}
          value={value}
          onChangeText={(text) => onChangeText(max ? Array.from(text).slice(0, max).join('') : text)}
          placeholder={placeholder}
          placeholderTextColor={palette.ink3}
          secureTextEntry={secure && hidden}
          // Android's visible-password keyboard shows no suggestions and learns nothing.
          keyboardType={privateText && Platform.OS === 'android' ? 'visible-password' : keyboardType}
          autoCapitalize={privateText ? 'none' : autoCapitalize ?? (secure ? 'none' : 'sentences')}
          autoComplete={privateText ? 'off' : autoComplete}
          autoCorrect={!privateText && !secure && keyboardType === undefined}
          spellCheck={privateText ? false : undefined}
          importantForAutofill={privateText ? 'no' : undefined}
          multiline={multiline}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onSubmitEditing={onSubmitEditing ? submit : undefined}
          maxFontSizeMultiplier={2}
          style={[styles.input, multiline ? styles.multiline : null, { color: palette.ink, fontFamily: fonts.regular }, textScale !== 1 ? { fontSize: Math.round(17 * textScale) } : null, NO_OUTLINE]}
        />
        {secure ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show' : 'Hide'}
            hitSlop={10}
            style={styles.eye}
          >
            <Icon name={hidden ? 'Eye' : 'EyeOff'} size={20} color="ink2" />
          </Pressable>
        ) : null}
        {right}
      </View>
      {visibleCheck ? (
        <T variant="small" color={visibleCheck.level === 'error' ? 'sindoor' : 'haldi'} accessibilityLiveRegion="polite">
          {visibleCheck.message}
        </T>
      ) : helper ? (
        <T variant="small" color="ink3">{helper}</T>
      ) : null}
    </View>
  );
}

/** What the date boxes hold when it is not a whole, real date: why not, and what was typed so far. */
export interface HalfDate {
  why: string;
  typed: [d: string, m: string, y: string];
}

function dateBoxes(value: string | undefined): HalfDate['typed'] {
  const date = parseISODate(value);
  if (date) return [String(date.d), String(date.m), String(date.y)];
  const year = parseDob(value)?.year;
  return ['', '', year ? String(year) : ''];
}

/** Day / month / year boxes. Easier than a calendar for elders, and allows year-only birth dates. */
export function DateField({
  label, value, onChange, allowYearOnly, past, half, onHalf, helper, required, testID,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  allowYearOnly?: boolean;
  /** A date that cannot be ahead of today, like a birth date. */
  past?: boolean;
  /**
   * What was typed here before the boxes were put away (More closed), when it was not a whole date:
   * the form keeps it, so it is still there when they come back.
   */
  half?: HalfDate;
  /** Told when the boxes hold something that is not a date yet, so the form can stop and say so before saving. */
  onHalf?: (half: HalfDate | undefined) => void;
  helper?: string;
  /** Empty boxes are not an answer. */
  required?: boolean;
  testID?: string;
}) {
  const { palette, textScale } = useTheme();
  const [focus, setFocus] = useState<string>();
  const [boxes, setBoxes] = useState<HalfDate['typed']>(() => half?.typed ?? dateBoxes(value));
  const [d, m, y] = boxes;
  // Typing in two boxes can come together, before they are drawn again: each builds on this, so both count.
  const latest = useRef(boxes);
  const monthBox = useRef<ComponentRef<typeof TextInput>>(null);
  const yearBox = useRef<ComponentRef<typeof TextInput>>(null);

  const notWhole = allowYearOnly ? 'Add the full date, or only the year' : 'Add the day, month and year';
  const look = (boxes: HalfDate['typed']) => {
    const read = readDateBoxes(...boxes, { allowYearOnly, past });
    return { ...read, unfinished: !!read.partial || (!!required && !read.value && !read.problem) };
  };
  const { problem, unfinished } = look([d, m, y]);

  const update = (nd: string, nm: string, ny: string) => {
    latest.current = [nd, nm, ny];
    setBoxes(latest.current);
    // An impossible or future date is never quietly dropped: the field says why, and the form can stop.
    const read = look([nd, nm, ny]);
    const why = read.problem ?? (read.unfinished ? notWhole : undefined);
    onHalf?.(why ? { why, typed: [nd, nm, ny] } : undefined);
    onChange(read.value);
  };

  /**
   * Typing moves on by itself: two digits (or one that cannot start a longer
   * day or month, like 5), or a "/" or ".", go to the next box. A whole date
   * pasted into the day box ("15/08/1990") fills all three.
   */
  const typed = (box: 'd' | 'm' | 'y', raw: string) => {
    const [day, month, year] = latest.current;
    const whole = /^\s*(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{4})\s*$/.exec(raw);
    if (box === 'd' && whole) {
      update(whole[1], whole[2], whole[3]);
      return yearBox.current?.focus();
    }
    const max = box === 'y' ? 4 : 2;
    const digits = raw.replace(/\D/g, '').slice(0, max);
    const before = box === 'd' ? day : box === 'm' ? month : year;
    if (box === 'd') update(digits, month, year);
    else if (box === 'm') update(day, digits, year);
    else update(day, month, digits);
    if (box === 'y' || digits.length <= before.length) return; // deleting, or the last box
    const done = digits.length === 2 || (digits.length === 1 && Number(digits) > (box === 'd' ? 3 : 1)) || (digits && /\D$/.test(raw));
    if (done) (box === 'd' ? monthBox : yearBox).current?.focus();
  };

  const box = (v: string, which: 'd' | 'm' | 'y', ref: RefObject<ComponentRef<typeof TextInput> | null> | undefined, placeholder: string, width: number, a11y: string) => (
    <TextInput
      ref={ref}
      testID={testID ? `${testID}-${placeholder}` : undefined}
      accessibilityLabel={`${label}: ${a11y}`}
      value={v}
      onChangeText={(t) => typed(which, t)}
      placeholder={placeholder}
      placeholderTextColor={palette.ink3}
      keyboardType="number-pad"
      maxFontSizeMultiplier={2}
      onFocus={() => setFocus(placeholder)}
      onBlur={() => setFocus((f) => (f === placeholder ? undefined : f))}
      style={[
        styles.dateBox,
        { width, borderColor: focus === placeholder ? palette.accent : palette.line, backgroundColor: palette.surface, color: palette.ink, fontFamily: fonts.medium },
        textScale !== 1 ? { fontSize: Math.round(18 * textScale) } : null,
        focus === placeholder ? focusRing(palette.accentSoft) : null,
        NO_OUTLINE,
      ]}
    />
  );
  return (
    <View style={styles.field}>
      <T variant="smallStrong" color="ink2">
        {label}
        {required ? <T variant="smallStrong" color="sindoor"> *</T> : null}
      </T>
      <View style={styles.dateRow}>
        {box(d, 'd', undefined, 'DD', 64, 'day')}
        {box(m, 'm', monthBox, 'MM', 64, 'month')}
        {box(y, 'y', yearBox, 'YYYY', 92, 'year')}
        {d || m || y ? (
          <Pressable onPress={() => update('', '', '')} accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={10}>
            <Icon name="X" size={18} color="ink3" />
          </Pressable>
        ) : null}
      </View>
      {problem ? (
        <T variant="small" color="sindoor" testID={testID ? `${testID}-problem` : undefined}>{problem}</T>
      ) : unfinished ? (
        <T variant="small" color="haldi">{notWhole}</T>
      ) : helper ? (
        <T variant="small" color="ink3">{helper}</T>
      ) : null}
    </View>
  );
}

export function Segmented<V extends string>({
  options, value, onChange, testID,
}: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void; testID?: string }) {
  const { palette } = useTheme();
  const tap = useLargeTap();
  return (
    <View style={[styles.segmented, { backgroundColor: palette.surfaceAlt }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            testID={testID ? `${testID}-${o.value}` : undefined}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            style={[styles.segment, tap, selected ? { backgroundColor: palette.surface, borderColor: palette.line } : null]}
          >
            <T variant="smallStrong" color={selected ? 'ink' : 'ink2'} align="center">{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ToggleRow({ title, subtitle, value, onValueChange, testID }: { title: string; subtitle?: string; value: boolean; onValueChange: (v: boolean) => void; testID?: string }) {
  const { palette } = useTheme();
  // The whole row flips the switch: people tap the words, not the small knob.
  return (
    <Pressable
      style={styles.toggleRow}
      onPress={() => onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      testID={testID ? `${testID}-row` : undefined}
    >
      <View style={styles.flex}>
        <T variant="bodyStrong">{title}</T>
        {subtitle ? <T variant="small" color="ink2">{subtitle}</T> : null}
      </View>
      {/* Taps go to the row, so the switch never gets the same tap twice. */}
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Switch
          testID={testID}
          value={value}
          onValueChange={onValueChange}
          trackColor={{ true: palette.accent, false: palette.line }}
          thumbColor={palette.surface}
          // react-native-web colours the knob separately when on
          {...({ activeThumbColor: palette.surface } as object)}
        />
      </View>
    </Pressable>
  );
}

/** A wrap of chips, single choice. */
export function ChipChoice<V extends string>({
  options, value, onChange, testID,
}: { options: { value: V; label: string }[]; value: V | undefined; onChange: (v: V) => void; testID?: string }) {
  return (
    <View style={styles.chips}>
      {options.map((o) => (
        <Chip key={o.value} testID={testID ? `${testID}-${o.value}` : undefined} label={o.label} selected={o.value === value} onPress={() => onChange(o.value)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  field: { gap: 6, marginBottom: space.lg },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  inputWrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.2, borderRadius: radius.md, paddingHorizontal: space.md },
  input: { flex: 1, fontSize: 17, minHeight: 52, paddingVertical: space.sm },
  multiline: { minHeight: 96, textAlignVertical: 'top', paddingTop: space.md },
  eye: { padding: 6 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dateBox: { height: 52, borderWidth: 1.2, borderRadius: radius.md, textAlign: 'center', fontSize: 18 },
  segmented: { flexDirection: 'row', borderRadius: radius.pill, padding: 4, gap: 4 },
  segment: { flex: 1, minHeight: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: 'transparent' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs, minHeight: 52 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
