/**
 * 23 Dec 2026: Almari opened without its PIN when the phone's clock was set back while it was away, and
 * when Android had thrown its page away meanwhile. How long it was away is now the phone's to say. And the
 * first picture on the return was still the old page, or the sheet that was open: the phone keeps Almari blank
 * until what is to be seen is drawn.
 */
import { AppState, type AppStateStatus } from 'react-native';

const MINUTE = 60_000;
let mockNative: object | null = null;
jest.mock('expo', () => ({ NativeModule: class {}, requireOptionalNativeModule: () => mockNative }));

/** A fresh copy: it looks for the phone's clock when it loads. */
function load(native: object | null): typeof import('../away') {
  mockNative = native;
  let away!: typeof import('../away');
  jest.isolateModules(() => {
    away = jest.requireActual<typeof import('../away')>('../away');
  });
  return away;
}

describe('on Android', () => {
  /** What modules/almari-clock does: keeps the longest time away until asked, says when Almari is back, and is blank until told. */
  function phone() {
    let longest = 0;
    let hideAfter: number | null = null;
    const listeners = new Set<() => void>();
    const p = {
      blank: false,
      takeAway: () => {
        const ms = longest;
        longest = 0;
        return ms;
      },
      hideAfter: (ms: number | null) => void (hideAfter = ms),
      show: () => void (p.blank = false),
      addListener: (_: string, l: () => void) => {
        listeners.add(l);
        return { remove: () => listeners.delete(l) };
      },
      backAfter(ms: number) {
        longest = Math.max(longest, ms);
        p.blank = hideAfter !== null && ms > hideAfter;
        listeners.forEach((l) => l());
      },
    };
    return p;
  }
  const drawn = () => new Promise((done) => requestAnimationFrame(done));

  it('tells each time away once, as the phone measured it', () => {
    const p = phone();
    const told = jest.fn();
    const stop = load(p).onBack(told, MINUTE);
    expect(told).not.toHaveBeenCalled();
    p.backAfter(2 * MINUTE);
    p.backAfter(5_000);
    expect(told.mock.calls).toEqual([[2 * MINUTE], [5_000]]);
    stop();
    p.backAfter(MINUTE);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('tells at once of a time away that ended while the page was not there', () => {
    const p = phone();
    p.backAfter(77_000);
    const told = jest.fn();
    load(p).onBack(told, MINUTE);
    expect(told.mock.calls).toEqual([[77_000]]);
  });

  it('can be asked before the page is drawn, and then does not tell again', () => {
    const p = phone();
    p.backAfter(77_000);
    const away = load(p);
    const told = jest.fn();
    expect(away.timeAway()).toBe(77_000);
    away.onBack(told, MINUTE);
    expect(told).not.toHaveBeenCalled();
  });

  it('keeps Almari blank until the PIN screen is decided on and drawn', async () => {
    const p = phone();
    const seen: string[] = [];
    load(p).onBack((ms) => seen.push(`${ms}, blank: ${p.blank}`), MINUTE);
    await drawn();
    p.backAfter(MINUTE); // not longer than a minute: nothing is hidden
    await drawn();
    p.backAfter(MINUTE + 1);
    expect(p.blank).toBe(true); // decided, not yet drawn
    await drawn();
    expect(p.blank).toBe(false);
    expect(seen).toEqual(['60000, blank: false', '60001, blank: true']);
  });

  it('is never blank for good: also when deciding fails, or nobody listens any more', async () => {
    const p = phone();
    const away = load(p);
    const stopOld = away.onBack(() => {
      throw new Error('no');
    }, MINUTE);
    expect(() => p.backAfter(2 * MINUTE)).toThrow('no');
    await drawn();
    expect(p.blank).toBe(false);
    const stopNew = away.onBack(jest.fn(), MINUTE); // Android builds a new page while the old one goes
    stopOld();
    p.backAfter(2 * MINUTE);
    expect(p.blank).toBe(true);
    await drawn();
    expect(p.blank).toBe(false);
    stopNew();
    p.backAfter(2 * MINUTE);
    expect(p.blank).toBe(false);
  });
});

describe('where the phone cannot say (the website)', () => {
  let change: (state: AppStateStatus) => void;
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-23T13:00:00+05:30') });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, l) => {
      change = l as typeof change;
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('tells how long it was, and nothing at the start', () => {
    const told = jest.fn();
    load(null).onBack(told, MINUTE);
    change('active');
    expect(told).not.toHaveBeenCalled();
    change('background');
    jest.advanceTimersByTime(61_000);
    change('active');
    expect(told.mock.calls).toEqual([[61_000]]);
  });

  it('a clock set back meanwhile counts as a long time', () => {
    const told = jest.fn();
    load(null).onBack(told, MINUTE);
    change('background');
    jest.setSystemTime(Date.now() - 10 * MINUTE);
    change('active');
    expect(told.mock.calls).toEqual([[Infinity]]);
  });
});

describe('the clocks of a web page', () => {
  const { msSince } = jest.requireActual<typeof import('../steady-clock.web')>('../steady-clock.web');
  const steady = (ms: number) => jest.spyOn(performance, 'now').mockReturnValue(ms);
  const wall = (ms: number) => jest.spyOn(Date, 'now').mockReturnValue(ms);
  afterEach(() => jest.restoreAllMocks());

  it('takes the longer one: the steady clock stops while the computer sleeps', () => {
    steady(5_000);
    wall(2 * 60 * MINUTE);
    expect(msSince({ steady: 0, wall: 0 })).toBe(2 * 60 * MINUTE);
  });

  it('a date set back does not shorten it, and one that moves by itself does not matter', () => {
    steady(3 * MINUTE);
    wall(50 * MINUTE);
    expect(msSince({ steady: 0, wall: 60 * MINUTE })).toBe(Infinity);
    steady(400);
    wall(60 * MINUTE - 300);
    expect(msSince({ steady: 0, wall: 60 * MINUTE })).toBe(400);
  });
});
