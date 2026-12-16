import { wordlist } from '@scure/bip39/wordlists/english.js';

import { secureIndex, suggestPassword } from '../password';

describe('suggested passwords (report M10)', () => {
  it('are four words from 2,048 and three digits, about 54 bits', () => {
    const pw = suggestPassword();
    expect(pw).toMatch(/^[A-Z][a-z]+-[a-z]+-[a-z]+-[a-z]+-\d{3}$/);
    const words = pw.split('-').slice(0, 4).map((w) => w.toLowerCase());
    for (const w of words) expect(wordlist).toContain(w);
    expect(wordlist.length).toBe(2048);
    expect(4 * Math.log2(2048) + Math.log2(1000)).toBeGreaterThan(53);
  });

  it('come from the secure random source, never Math.random', () => {
    const spy = jest.spyOn(Math, 'random');
    const fill = jest.spyOn(globalThis.crypto, 'getRandomValues');
    suggestPassword();
    expect(spy).not.toHaveBeenCalled();
    expect(fill).toHaveBeenCalled();
    spy.mockRestore();
    fill.mockRestore();
  });

  it('pick without bias: values past the last whole multiple are drawn again', () => {
    const draws = [0xffff_ffff, 4100];
    const fill = (a: Uint32Array) => { a[0] = draws.shift()!; return a; };
    expect(secureIndex(2048 * 3 + 5, fill)).toBe(4100 % (2048 * 3 + 5));
    expect(draws).toHaveLength(0);
  });

  it('differ every time', () => {
    const seen = new Set(Array.from({ length: 200 }, () => suggestPassword()));
    expect(seen.size).toBe(200);
  });
});
