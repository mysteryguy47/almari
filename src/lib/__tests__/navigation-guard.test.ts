/**
 * The crash a tester hit after setting text to 200%: a tap while Android
 * rebuilt the screen threw "The imperative router is unavailable before the
 * first render has finished." and closed the app.
 */
const mockReload = jest.fn(() => Promise.resolve());
const mockCanGoBack = jest.fn(() => true);
jest.mock('expo', () => ({ reloadAppAsync: mockReload }));
jest.mock('expo-router', () => ({ router: { canGoBack: mockCanGoBack } }));

type Handler = (error: unknown, isFatal?: boolean) => void;
const GONE = new Error('The imperative router is unavailable before the first render has finished.');

function setUp() {
  const crash = jest.fn();
  let handler: Handler = crash;
  (globalThis as { ErrorUtils?: unknown }).ErrorUtils = {
    getGlobalHandler: () => handler,
    setGlobalHandler: (h: Handler) => {
      handler = h;
    },
  };
  jest.isolateModules(() => {
    // A fresh copy each time, so each test installs the guard on its own handler.
    jest.requireActual<typeof import('../navigation-guard')>('../navigation-guard').guardNavigation();
  });
  return { crash, raise: (e: unknown) => handler(e, true) };
}

describe('navigation guard', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockReload.mockClear();
    mockCanGoBack.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('drops the tap instead of closing the app, and does nothing more once the router is back', () => {
    const { crash, raise } = setUp();
    mockCanGoBack.mockReturnValue(true);
    raise(GONE);
    jest.advanceTimersByTime(2000);
    expect(crash).not.toHaveBeenCalled();
    expect(mockReload).not.toHaveBeenCalled();
  });

  it('reloads the app when the router stays off', () => {
    const { crash, raise } = setUp();
    mockCanGoBack.mockImplementation(() => {
      throw GONE;
    });
    raise(GONE);
    raise(GONE); // a second tap in the same moment waits for the same check
    jest.advanceTimersByTime(2000);
    expect(crash).not.toHaveBeenCalled();
    expect(mockReload).toHaveBeenCalledTimes(1);
  });

  it('passes every other error on as before', () => {
    const { crash, raise } = setUp();
    const other = new Error('Something else broke');
    raise(other);
    expect(crash).toHaveBeenCalledWith(other, true);
    expect(mockReload).not.toHaveBeenCalled();
  });
});
