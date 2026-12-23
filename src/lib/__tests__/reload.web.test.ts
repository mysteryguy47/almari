/**
 * @jest-environment node
 *
 * 23 Dec 2026: Almari locks in the browser by reloading its page. With a half-typed form the browser
 * asked "Reload site?" first, and Cancel there left Almari open without the PIN.
 */
type Listener = { run: (e: Event) => void; capture: boolean };

/** A window that asks "Reload site?" when a listener wants it to, as browsers do; the person presses Cancel. */
function browser() {
  const listeners: Listener[] = [];
  let reloaded = false;
  const askedBeforeGoing = () => {
    let stopped = false;
    let asked = false;
    const event = { preventDefault: () => (asked = true), stopImmediatePropagation: () => (stopped = true) } as unknown as Event;
    for (const l of [...listeners.filter((x) => x.capture), ...listeners.filter((x) => !x.capture)]) {
      if (!stopped) l.run(event);
    }
    return asked;
  };
  const reload = () => {
    if (!askedBeforeGoing()) reloaded = true; // Cancel keeps the page
  };
  const window = { addEventListener: (type: string, run: Listener['run'], options?: { capture?: boolean }) => type === 'beforeunload' && listeners.push({ run, capture: !!options?.capture }) };
  Object.assign(globalThis, { window, location: { reload } });
  return { form: () => window.addEventListener('beforeunload', (e) => e.preventDefault()), reload, wasReloaded: () => reloaded };
}

afterEach(() => {
  jest.resetModules();
  Reflect.deleteProperty(globalThis, 'window');
});

describe('when Almari reloads its own page', () => {
  it('a form with unsaved text does not hold it open', () => {
    const page = browser();
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the module looks at the window as it loads
    const { reloadNow } = require('../reload.web') as typeof import('../reload.web');
    page.form();
    reloadNow();
    expect(page.wasReloaded()).toBe(true);
  });

  it('the person’s own reload is still asked about', () => {
    const page = browser();
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the module looks at the window as it loads
    require('../reload.web');
    page.form();
    page.reload();
    expect(page.wasReloaded()).toBe(false);
  });
});
