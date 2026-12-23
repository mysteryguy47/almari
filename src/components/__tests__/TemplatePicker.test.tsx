import { act, render, screen } from '@testing-library/react-native';

import { doc, family } from '@/domain/__tests__/factory';

import { TemplatePicker } from '../TemplatePicker';

const mockCtx = { family: family({ documents: ['aadhaar', 'passport-photo', 'pan', 'signature', 'voter-id'].map((templateId) => doc(templateId, { templateId, ownerId: 'papa' })) }), viewerId: 'papa' };
jest.mock('@/store/hooks', () => ({ useCtx: () => mockCtx }));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: { View }, FadeIn: { duration: () => undefined } };
});
jest.mock('../Button', () => ({ Button: () => null }));
jest.mock('../Fields', () => ({ TextField: () => null }));
jest.mock('../Marks', () => ({ CategoryMark: () => null, DocMark: () => null }));
jest.mock('../Pressy', () => ({ Pressy: () => null }));
jest.mock('../Layout', () => {
  const { Pressable, Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Card: View,
    Section: View,
    Row: ({ title, onPress }: { title: string; onPress?: () => void }) => <Pressable testID={title} onPress={onPress}><Text>{title}</Text></Pressable>,
  };
});
jest.mock('@/lib/device', () => ({ haptic: { tap: jest.fn() } }));
jest.mock('@/lib/motion', () => ({ useMotion: () => false, useFades: () => false }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false, textScale: 1 }), useLargeTap: () => null, useRoomyText: () => false };
});

it('"Mummy’s PAN card" is picked for Mummy, not for the person holding the phone (23 Dec 2026)', async () => {
  const picked = jest.fn();
  // No owner: a family paper was picked first, then "Change what you are adding". Everyone's gaps show.
  await render(<TemplatePicker onPick={picked} />);
  const row = screen.getByTestId('Mummy’s PAN card');
  await act(async () => (row.props as { onClick: (e: object) => void }).onClick({}));
  expect(picked).toHaveBeenCalledWith(expect.objectContaining({ id: 'pan' }), 'mummy');
});
