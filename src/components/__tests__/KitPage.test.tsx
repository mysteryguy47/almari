/**
 * 23 Dec 2026: "Make a new kit" on the web, with the connection dropping just as the PDF code was
 * fetched. The older kit was already cancelled, the 24 words were never shown, and every device said
 * "Made": a kit that nobody had.
 *
 * And someone let back in by their family could cancel, with "Make a new kit", the only kit that opens
 * their Only me papers from before, without a word.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import RecoveryKit from '@/app/settings/kit';

const mockMake = jest.fn();
const mockKeep = jest.fn();
const mockBuild = jest.fn();
const mockShare = jest.fn();
const mockToast = jest.fn();
const mockHeld = jest.fn();
const mockPush = jest.fn();
let mockCloud: object;
jest.mock('@/sync/actions', () => ({ makeRecoveryKit: () => mockMake(), keepRecoveryKit: () => mockKeep() }));
jest.mock('@/lib/pdf-lazy', () => ({ buildKitPdf: () => mockBuild() }));
jest.mock('@/store/files', () => ({ shareBytes: () => mockShare() }));
jest.mock('@/lib/reauth', () => ({ ensureReauth: async () => true }));
jest.mock('@/lib/doc-sources', () => ({ todayLabel: () => '23 Dec 2026' }));
jest.mock('@/store/ui-store', () => ({ toast: (...args: unknown[]) => mockToast(...args) }));
jest.mock('@/store/app-store', () => ({ useApp: (pick: (s: object) => unknown) => pick({ cloud: mockCloud }) }));
jest.mock('expo-router', () => ({
  Redirect: () => null,
  router: { push: (to: string) => mockPush(to) },
  usePreventRemove: (held: boolean) => {
    mockHeld(held);
    return () => undefined;
  },
}));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light }), useLargeTap: () => null, useRoomyText: () => false };
});
jest.mock('../Qr', () => ({ Qr: () => null }));
jest.mock('../Bits', () => ({ Stamp: () => null }));
jest.mock('../Sheet', () => ({ Sheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null) }));
jest.mock('../Layout', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { Screen: View, Card: View };
});
jest.mock('../Button', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Button: ({ label, onPress, loading, testID }: { label: string; onPress: () => void; loading?: boolean; testID: string }) => (
      <Pressable testID={testID} onPress={onPress} disabled={loading}>
        <Text>{loading ? 'busy' : label}</Text>
      </Pressable>
    ),
  };
});

const WORDS = Array.from({ length: 24 }, (_, i) => `word${i + 1}`);
const held = () => mockHeld.mock.lastCall?.[0] as boolean;
const press = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)));

/** Let in by the family: a second key, and something locked with the first, which only the kit holds. */
const letIn = { keyring: [{ version: 2, amk: 'b' }], currentVersion: 2, familyKeys: { raos: { 1: 'k' } }, memberships: { raos: { memberId: 'm' } }, sync: { raos: { locked: { n1: 'note' } } } };
const account = { email: 'riya@example.test', keyring: [{ version: 1, amk: 'a' }], currentVersion: 1, familyKeys: {}, memberships: {}, sync: {} };

beforeEach(async () => {
  jest.clearAllMocks();
  mockCloud = account;
  mockMake.mockResolvedValue({ ok: true, value: { words: WORDS, qr: 'almari-kit:1' } });
  mockKeep.mockResolvedValue({ ok: true });
  mockBuild.mockResolvedValue(new Uint8Array([1]));
  mockShare.mockResolvedValue(true);
});

describe('making a Recovery Kit', () => {
  beforeEach(async () => {
    await render(<RecoveryKit />);
  });

  it('shows the words at once, also while the PDF is still being made and when it cannot be', async () => {
    let arrives: (why: Error) => void = () => undefined;
    mockBuild.mockReturnValueOnce(new Promise((_, reject) => (arrives = reject)));
    await press('make-kit');
    for (const w of WORDS) expect(screen.getByText(w)).toBeTruthy();
    await act(async () => arrives(new Error('part of Almari did not load')));
    for (const w of WORDS) expect(screen.getByText(w)).toBeTruthy();
    expect(screen.getByTestId('kit-pdf-failed')).toBeTruthy();
    // And the PDF can be made again.
    await press('kit-pdf');
    await waitFor(() => expect(screen.getByText('Save or print the PDF')).toBeTruthy());
    expect(mockShare).not.toHaveBeenCalled();
  });

  it('counts as made only when the person has it, and holds the page until then', async () => {
    expect(held()).toBe(false);
    await press('make-kit');
    expect(mockKeep).not.toHaveBeenCalled();
    expect(held()).toBe(true);
    await press('kit-done');
    expect(mockKeep).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('word1')).toBeNull();
    expect(held()).toBe(false);
  });

  it('keeps the words on the screen when that could not be noted', async () => {
    mockKeep.mockResolvedValueOnce({ ok: false, error: 'No internet' });
    await press('make-kit');
    await press('kit-done');
    expect(mockToast).toHaveBeenCalledWith('No internet', { tone: 'warn' });
    expect(screen.getByText('word24')).toBeTruthy();
    await press('kit-done');
    expect(screen.queryByText('word24')).toBeNull();
  });

  it('on a phone, the share sheet alone is not proof that it is on paper', async () => {
    await press('make-kit');
    await press('kit-pdf');
    expect(mockShare).toHaveBeenCalledTimes(1);
    expect(mockKeep).not.toHaveBeenCalled();
    expect(screen.getByText('Done, it is safe')).toBeTruthy();
    expect(held()).toBe(true);
  });
});

describe('the kit someone already has', () => {
  it('is used first when papers here are locked: a new one cancels it only after a second yes', async () => {
    mockCloud = { ...account, ...letIn, hasKit: true, kitCreatedAt: '2026-12-18T01:30:00Z' };
    await render(<RecoveryKit />);
    expect(screen.getByTestId('kit-locked')).toBeTruthy();
    await press('make-kit');
    expect(mockMake).not.toHaveBeenCalled();
    await press('kit-use-first');
    expect(mockPush).toHaveBeenCalledWith('/setup/kit');
    expect(mockMake).not.toHaveBeenCalled();
    await press('make-kit');
    await press('kit-make-anyway');
    expect(mockMake).toHaveBeenCalledTimes(1);
    expect(screen.getByText('word1')).toBeTruthy();
  });

  it('may be on paper though nobody said so: it can be used, or made again', async () => {
    mockCloud = { ...account, hasKit: true };
    await render(<RecoveryKit />);
    expect(screen.getByTestId('kit-unsaid')).toBeTruthy();
    expect(screen.queryByTestId('kit-locked')).toBeNull();
    await press('use-kit-here');
    expect(mockPush).toHaveBeenCalledWith('/setup/kit');
    await press('make-kit');
    expect(mockMake).toHaveBeenCalledTimes(1);
  });

  it('is not spoken of when there is none', async () => {
    mockCloud = { ...account, ...letIn };
    await render(<RecoveryKit />);
    expect(screen.queryByTestId('kit-locked')).toBeNull();
    expect(screen.queryByTestId('use-kit-here')).toBeNull();
    expect(screen.getByText('Make my Recovery Kit')).toBeTruthy();
  });
});
