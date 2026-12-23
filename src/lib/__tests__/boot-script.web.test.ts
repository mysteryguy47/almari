/** @jest-environment node */
import { readFileSync } from 'fs';
import { join } from 'path';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- comes with jest-expo, without types
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string, options: object) => { window: Page } };

type Page = Window & typeof globalThis & { eval: (code: string) => void };

const NEW = '/_expo/static/js/web/entry-new.js';
const OLD = '/_expo/static/js/web/entry-old.js';
const source = readFileSync(join(__dirname, '../../../public/boot.js'), 'utf8');

const js = () => ({ ok: true, headers: { get: () => 'application/javascript' }, blob: async () => ({}), text: async () => '' });
const page = (entry: string) => ({ ok: true, headers: { get: () => 'text/html' }, blob: async () => ({}), text: async () => `<script src="${entry}" defer></script>` });

/** What the server answers for the script, oldest first; then "dropped". */
let answers: (() => unknown)[];
const asked = jest.fn();
let saved: Record<string, unknown>;
let w: Page;

const words = () => w.document.querySelector('#boot [role=status]')?.textContent;
const scripts = () => [...w.document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src'));
const fail = () => w.document.querySelector('script[src]')!.dispatchEvent(new w.Event('error'));
const settle = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms);
};

// The page's main script, when it does not come (23 Dec 2026): the opening picture stayed for ever, without a word.
describe('public/boot.js, when the main script does not come', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    answers = [];
    saved = {};
    asked.mockClear();
    w = new JSDOM(`<div id="boot"></div><div id="root"></div><script src="${NEW}"></script>`, { url: 'https://almari.blackmonkey.in/', runScripts: 'outside-only' }).window;
    Object.assign(w, {
      setTimeout,
      clearTimeout,
      caches: { match: async (key: string) => saved[key] },
      fetch: async (url: string, init: { cache: string }) => {
        asked(url, init.cache);
        if (url === '/') return page(NEW);
        const next = answers.shift();
        if (!next) throw new TypeError('Failed to fetch');
        return next();
      },
    });
    w.eval(source);
  });
  afterEach(() => jest.useRealTimers());

  it('asks for it again after a second, past the browser’s own copy, and runs it', async () => {
    answers = [js];
    fail();
    expect(words()).toBe('');
    await settle(1000);
    expect(asked).toHaveBeenCalledWith(NEW, 'reload');
    expect(scripts()).toEqual([NEW]);
    expect(words()).toBe('');
  });

  it('takes a page sent in its place for a failure, says so, and goes on trying until it comes', async () => {
    answers = [() => page(NEW), () => ({ ...js(), ok: false }), js];
    fail();
    await settle(1000);
    expect(words()).toBe('Almari is not loading. Check the internet. It keeps trying by itself.');
    await settle(3000 + 6000);
    expect(words()).toBe('');
    expect(asked.mock.calls.filter(([url]) => url === NEW)).toHaveLength(3);
  });

  it('opens the release saved in this browser when the new one does not come', async () => {
    saved = { '/': page(OLD), [OLD]: js() };
    fail();
    await settle(1000);
    expect(scripts()).toEqual([OLD]);
    expect(words()).toBe('');
  });

  it('does not open a saved release whose script is gone', async () => {
    saved = { '/': page(OLD) };
    fail();
    await settle(1000);
    expect(scripts()).toEqual([NEW]);
    expect(words()).toMatch(/^Almari is not loading/);
  });

  it('says so when the browser cannot read the script, and when nothing comes at all', async () => {
    await settle(20_000);
    expect(words()).toBe('This takes longer than usual. If it goes on, reload the page.');
    w.dispatchEvent(new w.ErrorEvent('error', { message: "Uncaught SyntaxError: Unexpected token '?'", filename: `https://almari.blackmonkey.in${NEW}` }));
    expect(words()).toBe('This browser is too old for Almari. Update it, or open this page in another one.');
  });
});
