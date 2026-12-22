import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Text } from 'react-native';

import { member } from '@/domain/__tests__/factory';

import { MemberPicker } from '../MemberPicker';

jest.mock('../Bits', () => ({ Avatar: () => null }));
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../Pressy', () => ({ Pressy: jest.requireActual<typeof import('react-native')>('react-native').Pressable }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false }), useLargeTap: () => null, useRoomyText: () => false };
});

const people = [member('papa'), member('mummy'), member('kabir')];
function Who() {
  const [value, setValue] = useState<string[]>([]);
  return (
    <>
      <MemberPicker members={people} value={value} onChange={setValue} multiple allowFamily testID="who" />
      <Text testID="picked">{value.join(' ')}</Text>
    </>
  );
}
const picked = () => screen.getByTestId('picked').props.children as string;
const tap = (id: string) => fireEvent.press(screen.getByTestId(`who-${id}`));
/** Taps the phone hands over together: nothing is drawn again in between. */
const together = (...ids: string[]) =>
  act(async () => {
    for (const id of ids) (screen.getByTestId(`who-${id}`).props as { onClick: (e: object) => void }).onClick({});
  });

describe('picking people for a to-do', () => {
  beforeEach(async () => void (await render(<Who />)));

  it('one after the other, and off again', async () => {
    await tap('papa');
    await tap('mummy');
    expect(picked()).toBe('papa mummy');
    await tap('papa');
    expect(picked()).toBe('mummy');
    await tap('family');
    expect(picked()).toBe('');
  });

  it('two taps while the page is still opening both count (23 Dec 2026)', async () => {
    await together('papa', 'mummy');
    expect(picked()).toBe('papa mummy');
    await together('papa', 'kabir');
    expect(picked()).toBe('mummy kabir');
  });
});
