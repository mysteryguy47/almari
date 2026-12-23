/** 23 Dec 2026: code fetched on first use did not arrive, and "Loading module https://… failed" was shown for three seconds. */
import { arrive, NOT_ARRIVED, patience } from '../arrive';

beforeAll(() => {
  patience.again = 5;
});

describe('code that comes over the internet on first use', () => {
  it('is simply there when it arrives', async () => {
    const load = jest.fn(async () => 'the PDF code');
    await expect(arrive(load)).resolves.toBe('the PDF code');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('is asked for once more when the connection dropped just then', async () => {
    const load = jest.fn<Promise<string>, []>().mockRejectedValueOnce(new Error('Loading module https://x/pdf-1.js failed')).mockResolvedValueOnce('the PDF code');
    await expect(arrive(load)).resolves.toBe('the PDF code');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('is then said in words, never as a script’s address', async () => {
    const load = jest.fn(async () => {
      throw new Error('Loading module https://almari.blackmonkey.in/_expo/static/js/web/pdf-1.js failed');
    });
    await expect(arrive(load)).rejects.toThrow(NOT_ARRIVED);
    expect(load).toHaveBeenCalledTimes(2);
    expect(NOT_ARRIVED).not.toMatch(/http|module/i);
  });
});
