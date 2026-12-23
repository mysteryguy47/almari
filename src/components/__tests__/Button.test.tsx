import { act, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';

import { Button } from '../Button';
import { TextField } from '../Fields';

// The looks need a phone; what is tested is what a press works with.
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: { View }, useAnimatedStyle: () => ({}), useSharedValue: () => ({ get: () => 0, set: () => undefined }), withSpring: () => 0 };
});
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../Bits', () => ({ Chip: () => null }));
jest.mock('@/lib/device', () => ({ haptic: { press: jest.fn() } }));
jest.mock('@/lib/motion', () => ({ useMotion: () => false, useFades: () => false }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false, textScale: 1 }), useLargeTap: () => null, useRoomyText: () => false };
});

const said = jest.fn();
beforeEach(() => said.mockClear());

const props = (id: string) => screen.getByTestId(id).props as { onClick: (e: object) => void; onChangeText: (t: string) => void; onSubmitEditing: () => void };
const type = (text: string) => () => props('title').onChangeText(text);
const press = (id: string) => () => props(id).onClick({});
/** What a busy phone hands over in one go: nothing is drawn in between. */
const together = (...events: (() => void)[]) =>
  act(async () => {
    for (const e of events) e();
  });

function Form() {
  const [title, setTitle] = useState('');
  const [state, setState] = useState<'open' | 'sent' | 'waiting'>('open');
  return (
    <>
      <TextField label="Title" value={title} onChangeText={setTitle} onSubmitEditing={() => said(`Done: ${title}`)} testID="title" />
      <Button label="Save" onPress={() => said(`Save: ${title}`)} disabled={state === 'waiting'} testID="save" />
      {state === 'sent' ? <Button label="Share" onPress={() => said('Share')} testID="next" /> : <Button label="Make" onPress={() => said('Make')} testID="next" />}
      <Button label="Sent" onPress={() => setState('sent')} testID="sent" />
      <TextField label="Wait" value="" onChangeText={() => setState('waiting')} testID="wait" />
      <TextField label="Send" value="" onChangeText={() => setState('sent')} testID="send" />
    </>
  );
}

describe('a press while the phone is busy', () => {
  it('Save knows the letters typed just before it (23 Dec 2026)', async () => {
    await render(<Form />);
    await together(type('Ren'));
    await together(type('Renew the'), type('Renew the gas booking'), press('save'));
    expect(said.mock.calls).toEqual([['Save: Renew the gas booking']]);
  });

  it('so does the keyboard’s own Done', async () => {
    await render(<Form />);
    await together(type('Ren'));
    await together(type('Renew the gas booking'), () => props('title').onSubmitEditing());
    expect(said.mock.calls).toEqual([['Done: Renew the gas booking']]);
  });

  it('two taps in one moment count once', async () => {
    await render(<Form />);
    await together(press('save'), press('save'));
    expect(said).toHaveBeenCalledTimes(1);
  });

  it('is left out when the button has gone grey by then', async () => {
    await render(<Form />);
    await together(() => props('wait').onChangeText('x'), press('save'));
    expect(said).not.toHaveBeenCalled();
  });

  it('means the button that was tapped, also when another one has taken its place', async () => {
    await render(<Form />);
    await together(() => props('send').onChangeText('x'), press('next'));
    expect(screen.getByText('Share')).toBeTruthy();
    expect(said.mock.calls).toEqual([['Make']]);
  });

  it('in a browser it runs within the click itself, where sharing is allowed', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'web');
    await render(<Form />);
    await together(press('save'), () => expect(said.mock.calls).toEqual([['Save: ']]));
    expect(said).toHaveBeenCalledTimes(1);
    os.restore();
  });
});
