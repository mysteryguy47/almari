import { act, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import type { Credential } from '@/domain/types';

import { CredentialsEditor } from '../Credentials';

// The looks need a phone; what is tested is which boxes keep what was typed.
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: { View }, FadeIn: {}, LinearTransition: {}, useAnimatedStyle: () => ({}), useSharedValue: () => ({ get: () => 0, set: () => undefined }), withSpring: () => 0 };
});
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../Layout', () => ({ Card: () => null, Section: () => null }));
jest.mock('../Secret', () => ({ ValueRow: () => null }));
jest.mock('@/lib/device', () => ({ haptic: { tap: jest.fn(), press: jest.fn() } }));
jest.mock('@/lib/motion', () => ({ useMotion: () => false, useFades: () => false }));
jest.mock('@/store/secrets', () => {
  let n = 0;
  return { newId: () => `id-${(n += 1)}` };
});
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false, textScale: 1 }), useLargeTap: () => null, useRoomyText: () => false };
});

const kept = jest.fn<void, [Credential[]]>();
function Form({ start }: { start: Credential[] }) {
  const [value, setValue] = useState(start);
  return (
    <CredentialsEditor
      value={value}
      onChange={(next) => {
        kept(next);
        setValue(next);
      }}
    />
  );
}
const now = () => kept.mock.lastCall?.[0] ?? [];
const props = (id: string) => screen.getByTestId(id).props as { onClick: (e: object) => void; onChangeText: (t: string) => void };
const type = (id: string, text: string) => () => props(id).onChangeText(text);
const tap = (id: string) => () => props(id).onClick({});
/** What a busy phone hands over in one go: nothing is drawn in between. */
const together = (...events: (() => void)[]) =>
  act(async () => {
    for (const e of events) e();
  });
const net = (): Credential => ({ id: 'net', label: 'Net banking', username: '', secrets: [{ id: 's1', label: 'Login password', value: '' }] });
const brief = () => now().map((c) => [c.label, c.username, ...c.secrets.map((s) => `${s.label}: ${s.value}`)].join(', '));

describe('the logins of an account', () => {
  it('user ID and password filled in the same moment both stay (23 Dec 2026)', async () => {
    await render(<Form start={[net()]} />);
    await together(type('cred-0-user', 'nani47'), type('cred-0-secret-value-0', 'test-pass'));
    expect(brief()).toEqual(['Net banking, nani47, Login password: test-pass']);
  });

  it('typing in one login, and in another one right after, keeps both', async () => {
    await render(<Form start={[net(), { ...net(), id: 'app', label: 'Mobile app' }]} />);
    await together(type('cred-0-user', 'nani47'), type('cred-1-user', '98-test'));
    expect(now().map((c) => c.username)).toEqual(['nani47', '98-test']);
  });

  it('a kind of login picked right after typing keeps what was typed, and names an empty password its way', async () => {
    await render(<Form start={[net()]} />);
    await together(type('cred-0-user', 'nani47'), tap('cred-0-kind-Mobile app'));
    expect(brief()).toEqual(['Mobile app, nani47, MPIN: ']);
  });
});
