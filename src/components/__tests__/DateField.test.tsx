import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';

import { DateField, type HalfDate } from '../Fields';

// The field's looks: the light colours, no icons, no animation, and nothing read from the phone.
jest.mock('../Icon', () => ({ Icon: () => null }));
jest.mock('../Bits', () => ({ Chip: () => null }));
jest.mock('@/theme/ThemeProvider', () => {
  const { light } = jest.requireActual<typeof import('@/theme/tokens')>('@/theme/tokens');
  return { useTheme: () => ({ palette: light, dark: false, textScale: 1 }), useLargeTap: () => null, useRoomyText: () => false };
});

const said = jest.fn();
beforeEach(() => said.mockClear());

/** A form whose date sits under "More", which can be closed, and which saves only a whole date. */
function Form({ start, required }: { start?: string; required?: boolean }) {
  const [open, setOpen] = useState(true);
  const [date, setDate] = useState(start);
  const [half, setHalf] = useState<HalfDate>();
  return (
    <>
      <Pressable testID="more" onPress={() => setOpen((o) => !o)} />
      {open ? <DateField label="Valid till" value={date} onChange={setDate} half={half} onHalf={setHalf} required={required} testID="till" /> : null}
      <Pressable testID="save" onPress={() => said(half ? half.why : (date ?? 'no date'))} />
      <Text>end</Text>
    </>
  );
}
const type = (box: 'DD' | 'MM' | 'YYYY', text: string) => fireEvent.changeText(screen.getByTestId(`till-${box}`), text);
const boxes = () => ['DD', 'MM', 'YYYY'].map((b) => screen.getByTestId(`till-${b}`).props.value as string);
const tap = (id: string) => fireEvent.press(screen.getByTestId(id));

describe('a date typed into boxes', () => {
  it('a whole date is told, and shown again after More was closed', async () => {
    await render(<Form />);
    await type('DD', '15');
    await type('MM', '8');
    await type('YYYY', '2027');
    await tap('more');
    await tap('more');
    expect(boxes()).toEqual(['15', '8', '2027']);
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('2027-08-15');
  });

  it('half a date is said, and still there after More was closed (23 Dec 2026)', async () => {
    await render(<Form />);
    await type('DD', '15');
    await tap('more');
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('Add the day, month and year');
    await tap('more');
    expect(boxes()).toEqual(['15', '', '']);
    expect(screen.getByText('Add the day, month and year')).toBeTruthy();
    await type('DD', '');
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('no date');
  });

  it('a day that month does not have is said, before and after', async () => {
    await render(<Form />);
    await type('DD', '31');
    await type('MM', '2');
    await type('YYYY', '2027');
    await tap('more');
    await tap('more');
    expect(screen.getByTestId('till-problem')).toHaveTextContent('There is no 31 Feb in 2027');
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('There is no 31 Feb in 2027');
  });

  it('a date that must be there: emptied or half typed, the one before it is not taken for it', async () => {
    await render(<Form start="2026-12-24" required />);
    expect(boxes()).toEqual(['24', '12', '2026']);
    expect(screen.queryByText('Add the day, month and year')).toBeNull();
    await type('YYYY', '');
    expect(screen.getByText('Add the day, month and year')).toBeTruthy();
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('Add the day, month and year');
    await type('DD', '');
    await type('MM', '');
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('Add the day, month and year');
    await type('DD', '28');
    await type('MM', '12');
    await type('YYYY', '2026');
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('2026-12-28');
  });

  it('boxes filled in the same moment, before they are drawn again, all count (23 Dec 2026)', async () => {
    await render(<Form />);
    await act(async () => {
      for (const [box, text] of [['DD', '15'], ['MM', '8'], ['YYYY', '2027']]) (screen.getByTestId(`till-${box}`).props as { onChangeText: (t: string) => void }).onChangeText(text);
    });
    expect(boxes()).toEqual(['15', '8', '2027']);
    await tap('save');
    expect(said).toHaveBeenLastCalledWith('2027-08-15');
  });
});
