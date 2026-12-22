/**
 * A phone in the server tests: the app's own store, sync and actions, with storage that outlives a
 * restart and a connection to the local server that can be cut at any one call. Each phone runs its
 * own copy of the app's modules, as each real one does.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import * as realSupabase from '@supabase/supabase-js';

import type { DocItem, FileRef, ID } from '@/domain/types';
import * as sharedCrypto from '@/lib/crypto';

import { localSupabase } from './harness';

const { url, publishableKey } = localSupabase();
process.env.EXPO_PUBLIC_SUPABASE_URL = url;
process.env.EXPO_PUBLIC_SUPABASE_KEY = publishableKey;

/** Which call to the server is lost, on its way there or back, and what comes after it. */
export interface Trouble {
  at: number;
  /**
   * body: cut off after the start of the answer, which Android hands over as a whole one, empty.
   * silence: no answer and no error, for as long as anyone waits. (Both: src/sync/fetch.ts.)
   */
  lost: 'request' | 'answer' | 'body' | 'silence';
  /** back: only that call. gone: no internet from then on. closed: the app stops there, with or without its last save. */
  then: 'back' | 'gone' | 'closed' | 'closed-unsaved';
}

/** One run of the app: its line to the server, until it is closed. */
class Line {
  alive = true;
  down = false;
  calls: string[] = [];
  trouble?: Trouble;
  /** Told when the trouble closes the app. */
  onClose?: (saved: boolean) => Promise<void>;
  /** How long the app waits for an answer (src/sync/fetch.ts). */
  patience?: { silence: number };
  private loseNext?: string;
  private counting = false;

  watch(trouble?: Trouble) {
    this.counting = true;
    this.calls = [];
    this.trouble = trouble;
  }

  /** The next call to this address gets there, and its answer does not come back. */
  loseAnswerTo(path: string) {
    this.loseNext = path;
  }

  async send(input: RequestInfo | URL, init: RequestInit | undefined, send: typeof fetch): Promise<Response> {
    const never = new Promise<Response>(() => undefined);
    if (!this.alive) return never;
    if (this.down) throw new TypeError('fetch failed: Unable to resolve host "example.test": No address associated with hostname'); // as Android says it
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (this.counting) this.calls.push(`${init?.method ?? 'GET'} ${href.slice(url.length).split('?')[0]}`);
    const hit = this.trouble && this.counting && this.calls.length === this.trouble.at ? this.trouble : undefined;
    if (this.loseNext && href.includes(this.loseNext)) {
      this.loseNext = undefined;
      await send(input, init);
      throw new TypeError('fetch failed: Software caused connection abort');
    }
    if (!hit) {
      const response = await send(input, init);
      return this.alive ? response : never;
    }
    if (hit.lost === 'silence' && this.patience) {
      // This call alone is given up soon. On a busy computer the others can be slow, and are not lost.
      const { patience } = this;
      const usual = patience.silence;
      patience.silence = 2000;
      queueMicrotask(() => (patience.silence = usual));
    }
    if (hit.then === 'gone') this.down = true;
    const answer = hit.lost === 'request' ? undefined : await send(input, init);
    await answer?.arrayBuffer();
    if (hit.then === 'closed' || hit.then === 'closed-unsaved') {
      await this.onClose?.(hit.then === 'closed');
      return never;
    }
    if (hit.lost === 'silence') return never;
    if (answer && hit.lost === 'body' && /json/.test(answer.headers.get('content-type') ?? '')) return new Response('', { status: answer.status, headers: answer.headers });
    throw new TypeError('fetch failed: Software caused connection abort');
  }
}

export interface Disk {
  saved: Map<string, string>;
  files: Map<string, Uint8Array>;
}
const copyOf = (d: Disk): Disk => ({ saved: new Map(d.saved), files: new Map(d.files) });

/* The app's modules, loaded afresh for each run of the app. The stand-ins below read which run is being loaded. */
let loading: { line: Line; disk: Disk } | null = null;
function current() {
  if (!loading) throw new Error('A module of the app was loaded outside of a phone');
  return loading;
}

function standIns() {
  jest.doMock('expo', () => ({ requireOptionalNativeModule: () => null }));
  jest.doMock('expo/virtual/env', () => ({ env: process.env }));
  jest.doMock('expo-crypto', () => ({ randomUUID, getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }));
  jest.doMock('expo-linking', () => ({}));
  jest.doMock('expo-web-browser', () => ({}));
  jest.doMock('expo-router', () => ({}));
  jest.doMock('@/lib/crypto', () => sharedCrypto);
  jest.doMock('@/store/kv', () => {
    const { line, disk } = current();
    return {
      kv: {
        getItem: async (k: string) => disk.saved.get(k) ?? null,
        setItem: async (k: string, v: string) => void (line.alive && disk.saved.set(k, v)),
        removeItem: async (k: string) => void (line.alive && disk.saved.delete(k)),
      },
    };
  });
  jest.doMock('@/store/files', () => {
    const { line, disk } = current();
    const forget = async (id: string) => void (line.alive && disk.files.delete(id));
    return {
      cipherStore: {
        read: async (id: string) => disk.files.get(id) ?? null,
        write: async (id: string, bytes: Uint8Array) => void (line.alive && disk.files.set(id, bytes)),
        has: async (id: string) => disk.files.has(id),
        forget,
      },
      removeFile: (f: { id: string }) => forget(f.id),
      setFileRemote: () => undefined,
      setFileKeepPolicy: () => undefined,
    };
  });
  jest.doMock('@/sync/fetch', () => {
    const { line } = current();
    const real = jest.requireActual<typeof import('@/sync/fetch')>('@/sync/fetch');
    line.patience = real.patience;
    const overLine = (input: RequestInfo | URL, init?: RequestInit) => line.send(input, init, fetch);
    return { ...real, serverFetch: real.carefulFetch(overLine as typeof fetch) };
  });
  jest.doMock('@supabase/supabase-js', () => {
    return {
      ...realSupabase,
      createClient: (at: string, key: string, opts: { auth?: object; global?: { fetch?: typeof fetch } } = {}) => {
        if (!opts.global?.fetch) throw new Error('A client without the app’s own fetch (src/sync/fetch.ts)');
        const client = realSupabase.createClient(at, key, { ...opts, auth: { ...opts.auth, autoRefreshToken: false } });
        // No live channel: the tests say when each phone syncs.
        const channel = { on: () => channel, subscribe: () => channel };
        return Object.assign(client, { channel: () => channel, removeChannel: async () => 'ok' });
      },
    };
  });
}

/* eslint-disable @typescript-eslint/no-require-imports -- loaded afresh for each run of the app */
function loadApp() {
  return {
    store: (require('@/store/app-store') as typeof import('@/store/app-store')).useApp,
    ui: (require('@/store/ui-store') as typeof import('@/store/ui-store')).useUi,
    saves: require('@/store/persist-storage') as typeof import('@/store/persist-storage'),
    runtime: require('@/sync/runtime') as typeof import('@/sync/runtime'),
    actions: require('@/sync/actions') as typeof import('@/sync/actions'),
    account: require('@/sync/account') as typeof import('@/sync/account'),
  };
}
/* eslint-enable @typescript-eslint/no-require-imports */
type App = ReturnType<typeof loadApp>;

export class Phone {
  app!: App;
  line!: Line;
  /** Settles when the trouble closes the app. */
  closed!: Promise<'closed'>;

  constructor(readonly name: string, private disk: Disk = { saved: new Map(), files: new Map() }) {}

  /** Opens the app, as after a tap on its icon. */
  async open(): Promise<this> {
    const line = new Line();
    this.line = line;
    let app: App | undefined;
    const everyMinute = global.setInterval;
    jest.isolateModules(() => {
      loading = { line, disk: this.disk };
      standIns();
      app = loadApp();
      loading = null;
    });
    if (!app) throw new Error('The app did not load');
    this.app = app;
    const { saves } = app;
    this.closed = new Promise((resolve) => {
      line.onClose = async (saved) => {
        if (saved) await saves.flushSaves();
        line.alive = false;
        resolve('closed');
      };
    });
    while (!app.store.getState().hydrated) await new Promise((r) => setTimeout(r, 1));
    // The app's own start-up (src/app/_layout.tsx), without its every-minute sync.
    global.setInterval = (() => 0) as unknown as typeof setInterval;
    app.runtime.startCloud();
    global.setInterval = everyMinute;
    await app.account.resumeSession();
    return this;
  }

  async close(saved = true): Promise<void> {
    await this.line.onClose?.(saved);
  }

  /** The same phone as it is now, to start another story from. */
  async copy(name = this.name): Promise<Phone> {
    await this.app.saves.flushSaves();
    return new Phone(name, copyOf(this.disk));
  }

  get state() {
    return this.app.store.getState();
  }

  get files(): Map<string, Uint8Array> {
    return this.disk.files;
  }

  /** Hours later: its sign-in has to be renewed before the server answers anything else. */
  hoursLater(): void {
    const key = [...this.disk.saved.keys()].find((k) => /^auth:.*-auth-token$/.test(k));
    if (!key) throw new Error('Not signed in on this phone');
    const session = JSON.parse(this.disk.saved.get(key) as string) as { expires_at: number };
    this.disk.saved.set(key, JSON.stringify({ ...session, expires_at: Math.floor(Date.now() / 1000) - 7200 }));
  }

  /** The internet is back, and the app has had time to catch up. */
  async catchUp(): Promise<void> {
    this.line.down = false;
    this.line.trouble = undefined;
    await this.app.runtime.syncNow();
    await this.app.runtime.syncNow();
  }

  family(id: ID) {
    return this.state.families[id];
  }

  /** Paper titles in a family, as this phone shows them. */
  papers(id: ID): string[] {
    return (this.family(id)?.documents ?? []).map((d) => d.title).sort();
  }

  /** Adds a paper with one page to the open family. */
  addPaper(title: string, input: Partial<DocItem> = {}): ID {
    const familyId = this.state.session.familyId as ID;
    const page: FileRef = { id: randomUUID(), name: `${title}.jpg`, mime: 'image/jpeg', size: 64, kind: 'image', key: randomBytes(32).toString('base64'), familyId };
    this.files.set(page.id, new Uint8Array(randomBytes(64)));
    return this.state.saveDocument({ templateId: 'other', title, scope: 'family', onlyMe: false, files: [page], ...input } as never);
  }
}
