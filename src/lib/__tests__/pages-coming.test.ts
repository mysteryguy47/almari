import { act, renderHook } from '@testing-library/react-native';

import { usePagesComing } from '../pages-coming';

describe('a page on its way into the form', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('is waited for at once, and shown a moment later', async () => {
    const { result } = await renderHook(() => usePagesComing());
    let page!: symbol;
    await act(async () => {
      page = result.current.expect();
      result.current.begin(page);
    });
    expect(result.current.any()).toBe(true);
    expect(result.current.waiting).toBe(false);
    await act(async () => jest.advanceTimersByTime(200));
    expect(result.current.waiting).toBe(true);
    await act(async () => result.current.end(page));
    expect(result.current.any()).toBe(false);
    expect(result.current.waiting).toBe(false);
  });

  it('a picker that is only open holds nothing up: a browser may never say it was closed', async () => {
    const { result } = await renderHook(() => usePagesComing());
    await act(async () => {
      result.current.expect();
      jest.advanceTimersByTime(60_000);
    });
    expect(result.current.any()).toBe(false);
    expect(result.current.waiting).toBe(false);
  });

  it('nothing chosen: the wait is over before it shows', async () => {
    const { result } = await renderHook(() => usePagesComing());
    await act(async () => {
      const page = result.current.expect();
      result.current.begin(page);
      jest.advanceTimersByTime(50);
      result.current.end(page);
      jest.advanceTimersByTime(1000);
    });
    expect(result.current.waiting).toBe(false);
  });

  it('given up: the form is free again, and what comes after all is not wanted', async () => {
    const { result } = await renderHook(() => usePagesComing());
    let page!: symbol;
    await act(async () => {
      page = result.current.expect();
      result.current.begin(page);
      jest.advanceTimersByTime(200);
    });
    await act(async () => result.current.drop());
    expect(result.current.any()).toBe(false);
    expect(result.current.waiting).toBe(false);
    expect(result.current.wanted(page)).toBe(false);
    await act(async () => {
      result.current.begin(page);
      jest.advanceTimersByTime(1000);
    });
    expect(result.current.waiting).toBe(false);
  });

  it('two at once: the form waits for the last', async () => {
    const { result } = await renderHook(() => usePagesComing());
    let first!: symbol;
    let second!: symbol;
    await act(async () => {
      first = result.current.expect();
      second = result.current.expect();
      result.current.begin(first);
      result.current.begin(second);
      jest.advanceTimersByTime(200);
      result.current.end(first);
    });
    expect(result.current.waiting).toBe(true);
    await act(async () => result.current.end(second));
    expect(result.current.waiting).toBe(false);
  });

  it('the form left: nobody waits any more', async () => {
    const { result, unmount } = await renderHook(() => usePagesComing());
    const { expect: open, wanted } = result.current;
    const page = open();
    expect(wanted(page)).toBe(true);
    await unmount();
    expect(wanted(page)).toBe(false);
  });
});
