import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { IconName } from '@/domain/icons';
import type { Tint } from '@/domain/templates';
import { useAfterDrawing } from '@/lib/after-drawing';
import { askBeforeLeaving } from '@/lib/leave-ask';
import { useFades } from '@/lib/motion';
import { useTheme, useLargeTap } from '@/theme/ThemeProvider';
import { MAX_WIDTH, radius, space } from '@/theme/tokens';

import { Icon } from './Icon';
import { IconTile } from './Bits';
import { Pressy } from './Pressy';
import { T } from './Text';

export function goBack() {
  if (router.canGoBack()) router.back();
  // Nothing to go back to (opened from a link, or after a reload on the web): Home, but a form
  // with unsaved changes asks first (re-test N27).
  else if (!askBeforeLeaving(() => router.replace('/'))) router.replace('/');
}

/**
 * Home with nothing under it, for the end of a flow (setup, signing in, joining, switching or
 * leaving a family). Back must not reopen the flow's steps: after setup it showed "Step 4 of 4"
 * again. On Android, Back on Home then leaves the app.
 */
export function goHome() {
  if (router.canDismiss()) router.dismissAll();
  router.replace('/');
}

/** On to a flow's next step (`nextRoute()`); arriving at Home clears the flow, as goHome does. */
export function goOn(href: Href) {
  if (href === '/') goHome();
  else router.replace(href);
}

export interface ScreenProps {
  title?: string;
  /** A large serif title for top-level screens, in the fixed header; the subtitle then leads the page. */
  large?: boolean;
  /** Shown in the fixed header in place of the title: the home screen's family nameplate. */
  heading?: ReactNode;
  subtitle?: string;
  /** A logo or mark before the title: a paper's issuer, an account's bank. */
  mark?: ReactNode;
  back?: boolean;
  right?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Extra space at the bottom (above the tab bar). */
  bottomInset?: number;
  scroll?: boolean;
  testID?: string;
}

/** Soft depth for cards in the light theme; the dark theme stays flat (shadows read as dirt on dark). */
export function useLift(): ViewStyle | null {
  const { scheme } = useTheme();
  return scheme === 'light' ? ({ boxShadow: '0 1px 2px rgba(51, 36, 15, 0.04), 0 6px 20px rgba(51, 36, 15, 0.05)' } as ViewStyle) : null;
}

export function Screen({ title, large, heading, subtitle, mark, back = true, right, children, footer, bottomInset = 0, scroll = true, testID }: ScreenProps) {
  const tap = useLargeTap(true);
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  // Once the page scrolls, the header gets a hairline edge so it reads as sitting above the content.
  const [scrolled, setScrolled] = useState(false);
  const fades = useFades();
  // Whether to ask first ("Discard your changes?") depends on what was typed: the arrow waits for the last letters.
  const goBackOnce = useAfterDrawing(goBack);
  const body = (
    <Animated.View entering={fades ? FadeIn.duration(240) : undefined} style={styles.column}>
      {large && subtitle ? <T variant="body" color="ink2" style={styles.lead}>{subtitle}</T> : null}
      {children}
    </Animated.View>
  );
  return (
    <KeyboardAvoidingView
      testID={testID}
      style={[styles.fill, { backgroundColor: palette.bg }]}
      // Android too: the app draws edge to edge, so the system no longer shrinks the window when the
      // keyboard opens, and without this the footer's Save or Continue sat under the keyboard.
      behavior="padding"
    >
      <View style={[styles.header, { paddingTop: insets.top + space.sm, borderBottomColor: scrolled ? palette.line : 'transparent', backgroundColor: palette.bg }]}>
        <View style={styles.headerInner}>
          {back ? (
            <Pressable
              onPress={goBackOnce}
              accessibilityRole="button"
              accessibilityLabel="Back"
              hitSlop={12}
              style={[styles.back, tap, { backgroundColor: palette.surface, borderColor: palette.line }]}
            >
              <Icon name="ChevronLeft" size={22} />
            </Pressable>
          ) : null}
          {mark}
          <View style={styles.headerTitle}>
            {heading ?? (title ? <T variant={large ? 'display' : 'heading'} numberOfLines={1} accessibilityRole="header">{title}</T> : null)}
            {!large && !heading && subtitle ? <T variant="small" color="ink2" numberOfLines={1}>{subtitle}</T> : null}
          </View>
          {right}
        </View>
      </View>
      {scroll ? (
        <ScrollView
          style={styles.fill}
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + space.huge + bottomInset }]}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={32}
          onScroll={(e) => {
            const past = e.nativeEvent.contentOffset.y > 4;
            if (past !== scrolled) setScrolled(past);
          }}
        >
          {body}
        </ScrollView>
      ) : (
        <View style={[styles.fill, styles.scroll]}>{body}</View>
      )}
      {footer ? (
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, borderTopColor: palette.line, backgroundColor: palette.bg }]}>
          <View style={styles.column}>{footer}</View>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const { palette } = useTheme();
  const lift = useLift();
  return (
    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.line }, lift, padded ? styles.cardPad : null, style]}>
      {children}
    </View>
  );
}

export function Section({ title, action, children, style, required }: { title?: string; action?: ReactNode; children: ReactNode; style?: ViewStyle; required?: boolean }) {
  return (
    <View style={[styles.section, style]}>
      {title || action ? (
        <View style={styles.sectionHead}>
          {title ? (
            <T variant="label" color="ink2" accessibilityRole="header">
              {title}
              {required ? <T variant="label" color="sindoor"> *</T> : null}
            </T>
          ) : <View />}
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export interface RowProps {
  title: string;
  subtitle?: string;
  icon?: IconName;
  tint?: Tint;
  left?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  divider?: boolean;
  testID?: string;
  danger?: boolean;
  /** `right` is a button of its own (Call): it sits beside the row's tap area, not inside it. */
  rightIsAction?: boolean;
}

/** One line in a list: icon, words, and what happens on tap. Rows are at least 56 tall. */
export function Row({ title, subtitle, icon, tint = 'almari', left, right, onPress, chevron = !!onPress, divider = false, testID, danger, rightIsAction }: RowProps) {
  const { palette } = useTheme();
  const edge = divider ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line } : null;
  const words = (
    <>
      {left ?? (icon ? <IconTile icon={icon} tint={danger ? 'sindoor' : tint} size={40} /> : null)}
      <View style={styles.rowText}>
        <T variant="bodyStrong" color={danger ? 'sindoor' : 'ink'} numberOfLines={2}>{title}</T>
        {subtitle ? <T variant="small" color="ink2" numberOfLines={2}>{subtitle}</T> : null}
      </View>
    </>
  );
  const label = subtitle ? `${title}, ${subtitle}` : title;
  if (onPress && rightIsAction) {
    // A button inside a button is invalid on the web and confuses screen readers: keep them side by side.
    return (
      <View style={[styles.rowSplit, edge]}>
        <Pressy testID={testID} onPress={onPress} scaleTo={0.985} accessibilityLabel={label} outerStyle={styles.rowSplitMain} style={[styles.row, styles.rowSplitInner]}>
          {words}
          {chevron ? <Icon name="ChevronRight" size={20} color="ink3" /> : null}
        </Pressy>
        {right}
      </View>
    );
  }
  const content = (
    <View style={[styles.row, edge]}>
      {words}
      {right}
      {chevron ? <Icon name="ChevronRight" size={20} color="ink3" /> : null}
    </View>
  );
  if (!onPress) return <View testID={testID}>{content}</View>;
  return (
    <Pressy testID={testID} onPress={onPress} scaleTo={0.985} accessibilityLabel={label}>
      {content}
    </Pressy>
  );
}

export function EmptyState({ icon, title, line, action }: { icon: IconName; title: string; line: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <IconTile icon={icon} tint="lifafa" size={64} />
      <T variant="heading" align="center">{title}</T>
      <T variant="body" color="ink2" align="center">{line}</T>
      {action}
    </View>
  );
}

export function OrDivider() {
  const { palette } = useTheme();
  return (
    <View style={styles.or}>
      <View style={[styles.orLine, { backgroundColor: palette.line }]} />
      <T variant="small" color="ink3">or</T>
      <View style={[styles.orLine, { backgroundColor: palette.line }]} />
    </View>
  );
}

export function Gap({ size = space.lg }: { size?: number }) {
  return <View style={{ height: size }} />;
}

export function Divider() {
  const { palette } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: palette.line, marginVertical: space.sm }} />;
}

export function Tile({ icon, mark, label, tint, onPress, testID, badge }: { icon: IconName; mark?: ReactNode; label: string; tint: Tint; onPress: () => void; testID?: string; badge?: string }) {
  const { palette } = useTheme();
  const lift = useLift();
  return (
    <Pressy testID={testID} onPress={onPress} outerStyle={styles.tileOuter} style={[styles.tile, { backgroundColor: palette.surface, borderColor: palette.line }, lift]} accessibilityLabel={label}>
      {mark ?? <IconTile icon={icon} tint={tint} size={44} />}
      <T variant="smallStrong" numberOfLines={2}>{label}</T>
      {badge ? <T variant="small" color="ink2">{badge}</T> : null}
    </Pressy>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  column: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingHorizontal: space.xl },
  scroll: { paddingTop: space.sm },
  header: { width: '100%', borderBottomWidth: StyleSheet.hairlineWidth, zIndex: 2 },
  headerInner: {
    width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingHorizontal: space.xl, paddingBottom: space.sm,
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52,
  },
  headerTitle: { flex: 1 },
  back: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  lead: { marginBottom: space.lg },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  // Content stays inside the rounded corners; the soft shadow is drawn outside and is not clipped.
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardPad: { padding: space.lg },
  section: { marginBottom: space.xxl, gap: space.sm },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2, minHeight: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.lg, minHeight: 64 },
  rowText: { flex: 1, gap: 1 },
  rowSplit: { flexDirection: 'row', alignItems: 'center', paddingRight: space.lg },
  rowSplitMain: { flex: 1 },
  rowSplitInner: { paddingRight: space.sm },
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: space.xxxl, paddingHorizontal: space.lg },
  or: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginVertical: space.xl },
  orLine: { flex: 1, height: StyleSheet.hairlineWidth },
  tileOuter: { width: '47.5%', flexGrow: 1 },
  tile: { flex: 1, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm, minHeight: 112 },
});
