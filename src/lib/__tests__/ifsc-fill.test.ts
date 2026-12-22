import { act, renderHook } from '@testing-library/react-native';
import { useState } from 'react';

import { lookupIfsc, type IfscLookup } from '../ifsc';
import { useIfscFill } from '../ifsc-fill';

jest.mock('../ifsc', () => ({ lookupIfsc: jest.fn() }));

/** Each lookup waits here until the test answers it. */
let answers: Record<string, (r: IfscLookup) => void>;
beforeEach(() => {
  answers = {};
  jest.mocked(lookupIfsc).mockReset().mockImplementation((code) => new Promise((resolve) => (answers[code] = resolve)));
});
const found = (code: string, bank: string, branch: string) => act(async () => answers[code]({ status: 'found', info: { bank, branch, city: 'Mumbai' } }));

type Saved = { ifsc?: string; bank: string; branch?: string };
async function form(saved?: Saved) {
  const { result } = await renderHook(() => {
    const [bank, setBank] = useState(saved?.bank ?? '');
    const [branch, setBranch] = useState(saved?.branch ?? '');
    return { bank, branch, setBank, setBranch, ...useIfscFill({ saved, setBank, setBranch }) };
  });
  const now = () => [result.current.bank, result.current.branch];
  return { now, info: () => result.current.info, ifsc: (code: string) => act(async () => result.current.onIfsc(code)), bank: (v: string) => act(async () => result.current.setBank(v)), branch: (v: string) => act(async () => result.current.setBranch(v)) };
}

const ANDHERI = 'HDFC0000011';
const KAROL_BAGH = 'HDFC0000012';
const T_NAGAR = 'ICIC0000022';

describe('the bank and branch an IFSC fills in', () => {
  it('the bank with its first letters, the branch once it is looked up', async () => {
    const f = await form();
    await f.ifsc('HDFC');
    expect(f.now()).toEqual(['HDFC Bank', '']);
    await f.ifsc(ANDHERI);
    expect(f.info()).toEqual({ status: 'looking' });
    await found(ANDHERI, 'HDFC Bank', 'Andheri');
    expect(f.now()).toEqual(['HDFC Bank', 'Andheri']);
    expect(f.info()).toEqual({ status: 'found', text: 'HDFC Bank · Andheri · Mumbai' });
  });

  it('both change when it is corrected (23 Dec 2026)', async () => {
    const f = await form();
    await f.ifsc(ANDHERI);
    await found(ANDHERI, 'HDFC Bank', 'Andheri');
    await f.ifsc('HDFC000001');
    expect(f.now()).toEqual(['HDFC Bank', '']);
    await f.ifsc(KAROL_BAGH);
    await found(KAROL_BAGH, 'HDFC Bank', 'Karol Bagh');
    expect(f.now()).toEqual(['HDFC Bank', 'Karol Bagh']);
    await f.ifsc(T_NAGAR);
    expect(f.now()).toEqual(['ICICI Bank', '']);
    await found(T_NAGAR, 'ICICI Bank', 'T Nagar');
    expect(f.now()).toEqual(['ICICI Bank', 'T Nagar']);
  });

  it('an answer that comes after a correction is not used', async () => {
    const f = await form();
    await f.ifsc(ANDHERI);
    await f.ifsc(KAROL_BAGH);
    await found(KAROL_BAGH, 'HDFC Bank', 'Karol Bagh');
    await found(ANDHERI, 'HDFC Bank', 'Andheri');
    expect(f.now()).toEqual(['HDFC Bank', 'Karol Bagh']);
    expect(f.info()).toMatchObject({ text: 'HDFC Bank · Karol Bagh · Mumbai' });
  });

  it('what was typed by hand stays, also when typed while it was looking', async () => {
    const f = await form();
    await f.ifsc(ANDHERI);
    await f.bank('HDFC, near the temple');
    await f.branch('My own words');
    await found(ANDHERI, 'HDFC Bank', 'Andheri');
    expect(f.now()).toEqual(['HDFC, near the temple', 'My own words']);
    await f.ifsc(T_NAGAR);
    await found(T_NAGAR, 'ICICI Bank', 'T Nagar');
    expect(f.now()).toEqual(['HDFC, near the temple', 'My own words']);
  });

  it('spaces and small letters are the same IFSC', async () => {
    const f = await form();
    await f.ifsc(ANDHERI);
    await found(ANDHERI, 'HDFC Bank', 'Andheri');
    await f.ifsc('hdfc 0000 011');
    expect(f.now()).toEqual(['HDFC Bank', 'Andheri']);
    expect(lookupIfsc).toHaveBeenCalledTimes(1);
  });

  it('not found, or no internet: the wrong branch is gone all the same', async () => {
    const f = await form();
    await f.ifsc(ANDHERI);
    await found(ANDHERI, 'HDFC Bank', 'Andheri');
    await f.ifsc('HDFC0009999');
    await act(async () => answers.HDFC0009999({ status: 'offline' }));
    expect(f.now()).toEqual(['HDFC Bank', '']);
    expect(f.info()).toEqual({ status: 'offline' });
  });

  it('a saved account: a corrected IFSC takes the branch along, the old one brings it back', async () => {
    const f = await form({ ifsc: ANDHERI, bank: 'HDFC Bank', branch: 'Andheri, first floor' });
    await f.ifsc(KAROL_BAGH);
    await found(KAROL_BAGH, 'HDFC Bank', 'Karol Bagh');
    expect(f.now()).toEqual(['HDFC Bank', 'Karol Bagh']);
    await f.ifsc(ANDHERI);
    expect(f.now()).toEqual(['HDFC Bank', 'Andheri, first floor']);
    await found(ANDHERI, 'HDFC Bank', 'Andheri');
    expect(f.now()).toEqual(['HDFC Bank', 'Andheri, first floor']);
  });

  it('a branch saved without an IFSC was typed: adding the IFSC leaves it', async () => {
    const f = await form({ bank: 'HDFC Bank', branch: 'Andheri, first floor' });
    await f.ifsc(KAROL_BAGH);
    await found(KAROL_BAGH, 'HDFC Bank', 'Karol Bagh');
    expect(f.now()).toEqual(['HDFC Bank', 'Andheri, first floor']);
  });
});
