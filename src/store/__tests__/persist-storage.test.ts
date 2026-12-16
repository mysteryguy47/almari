import { batchedStorage, flushSaves, setWritesAllowed, useSaveHealth } from '../persist-storage';

function memoryKv(opts: { failRead?: boolean } = {}) {
  const data = new Map<string, string>();
  let failWrites = 0;
  return {
    data,
    failNextWrites(n: number) {
      failWrites = n;
    },
    kv: {
      getItem: async (k: string) => {
        if (opts.failRead) throw new Error('cannot read');
        return data.get(k) ?? null;
      },
      setItem: async (k: string, v: string) => {
        if (failWrites > 0) {
          failWrites--;
          throw new Error('disk full');
        }
        data.set(k, v);
      },
      removeItem: async (k: string) => void data.delete(k),
    },
  };
}

const value = (n: number) => ({ state: { n }, version: 1 });

beforeEach(() => {
  useSaveHealth.setState({ loadFailed: false, writeFailing: false });
  setWritesAllowed(true);
});

describe('saving on this device', () => {
  it('writes nothing before the saved data was read: that state is the empty start', async () => {
    const m = memoryKv();
    m.data.set('s', JSON.stringify(value(7)));
    const storage = batchedStorage<{ n: number }>(m.kv, 0);
    storage.setItem('s', value(0));
    await flushSaves();
    expect(JSON.parse(m.data.get('s')!).state.n).toBe(7);
    expect(await storage.getItem('s')).toEqual(value(7));
    storage.setItem('s', value(8));
    await flushSaves();
    expect(JSON.parse(m.data.get('s')!).state.n).toBe(8);
  });

  it('never writes after a failed read, and says the read failed', async () => {
    const m = memoryKv({ failRead: true });
    m.data.set('s', JSON.stringify(value(7)));
    const storage = batchedStorage<{ n: number }>(m.kv, 0);
    await expect(storage.getItem('s')).rejects.toThrow('cannot read');
    expect(useSaveHealth.getState().loadFailed).toBe(true);
    storage.setItem('s', value(0));
    await flushSaves();
    expect(JSON.parse(m.data.get('s')!).state.n).toBe(7);
  });

  it('treats unreadable saved text as a failed read, not as nothing saved', async () => {
    const m = memoryKv();
    m.data.set('s', '{not json');
    const storage = batchedStorage<{ n: number }>(m.kv, 0);
    await expect(storage.getItem('s')).rejects.toThrow();
    expect(useSaveHealth.getState().loadFailed).toBe(true);
    storage.setItem('s', value(0));
    await flushSaves();
    expect(m.data.get('s')).toBe('{not json');
  });

  it('keeps a failed write, says so, and saves it on the next try', async () => {
    jest.useFakeTimers();
    try {
      const m = memoryKv();
      const storage = batchedStorage<{ n: number }>(m.kv, 0);
      await storage.getItem('s');
      m.failNextWrites(1);
      storage.setItem('s', value(1));
      await flushSaves();
      expect(m.data.has('s')).toBe(false);
      expect(useSaveHealth.getState().writeFailing).toBe(true);
      await flushSaves(); // the retry (also runs on its own after a few seconds)
      expect(JSON.parse(m.data.get('s')!).state.n).toBe(1);
      expect(useSaveHealth.getState().writeFailing).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a failed write never replaces a newer change waiting to be saved', async () => {
    const m = memoryKv();
    const storage = batchedStorage<{ n: number }>(m.kv, 1000);
    await storage.getItem('s');
    m.failNextWrites(1);
    storage.setItem('s', value(1));
    const first = flushSaves();
    storage.setItem('s', value(2));
    await first;
    await flushSaves();
    expect(JSON.parse(m.data.get('s')!).state.n).toBe(2);
  });

  it('with writing switched off (another tab saves), drops changes instead of writing them', async () => {
    const m = memoryKv();
    m.data.set('s', JSON.stringify(value(7)));
    const storage = batchedStorage<{ n: number }>(m.kv, 1000);
    await storage.getItem('s');
    storage.setItem('s', value(1));
    setWritesAllowed(false);
    await flushSaves();
    storage.setItem('s', value(2));
    await flushSaves();
    expect(JSON.parse(m.data.get('s')!).state.n).toBe(7);
    setWritesAllowed(true);
    storage.setItem('s', value(3));
    await flushSaves();
    expect(JSON.parse(m.data.get('s')!).state.n).toBe(3);
  });
});
