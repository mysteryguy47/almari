import type { Family } from '@/domain/types';

import { clearAtStart } from '../paper-cache';
import { bringDraftBack, claimDraft, draftFor, draftWaiting, dropDraft, photoTaken, takeLate, withDraft } from '../paper-draft';
import type { PickResult } from '../pick';

const mockKept = new Map<string, string>();
let mockFull = false;
let mockSlow: Promise<void> | undefined;
jest.mock('@/store/kv', () => ({
  kv: {
    getItem: async (name: string) => mockKept.get(name) ?? null,
    setItem: async (name: string, value: string) => {
      if (mockFull) throw new Error('no space left');
      await mockSlow;
      mockKept.set(name, value);
    },
    removeItem: async (name: string) => void mockKept.delete(name),
  },
}));

/** The app's cache: file address to size and age. */
const mockFiles = new Map<string, { size: number; lastModified: number }>();
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(address: string) { this.uri = address; }
    get name() { return this.uri.split('/').pop()!; }
    get exists() { return mockFiles.has(this.uri); }
    get size() { return mockFiles.get(this.uri)?.size ?? null; }
    get lastModified() { return mockFiles.get(this.uri)?.lastModified ?? null; }
    delete() { mockFiles.delete(this.uri); }
  }
  class Directory {
    uri: string;
    constructor(parent: { uri: string }, name?: string) { this.uri = name ? `${parent.uri}/${name}` : parent.uri; }
    private get mine() { return [...mockFiles.keys()].filter((f) => f.startsWith(`${this.uri}/`)); }
    get exists() { return this.mine.length > 0; }
    list() { return this.mine.filter((f) => !f.slice(this.uri.length + 1).includes('/')).map((f) => new File(f)); }
    delete() { this.mine.forEach((f) => mockFiles.delete(f)); }
  }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: (uri: string) => ({
      renderAsync: async () => ({
        saveAsync: async () => {
          const saved = `file:///cache/ImageManipulator/from-${uri.split('/').pop()}`;
          mockFiles.set(saved, { size: 900_000, lastModified: 9 });
          return { uri: saved };
        },
      }),
    }),
  },
}));
jest.mock('expo-image', () => ({ Image: { clearDiskCache: async () => true } }));

const family = { id: 'f1', documents: [{ id: 'd1' }, { id: 'd2', deletedAt: 5 }] } as unknown as Family;
const here = { family, viewerId: 'me' };
const form = { title: 'My PAN', number: 'ABCDE1234F' };
const draft = (more = {}) => ({ camera: true, familyId: 'f1', viewerId: 'me', params: { template: 'pan' }, form, ...more });
const yes = () => true;
const tick = () => new Promise((r) => setImmediate(r));
const file = { uri: 'file:///cache/DocumentPicker/a.pdf', name: 'a.pdf', mime: 'application/pdf', size: 9 };
/** Android closes Almari while the picker is open: that form is gone, and nobody ever gets its answer. */
const closedBehind = async (d = draft()) => {
  let gone = false;
  void withDraft(d, () => !gone, () => new Promise(() => undefined));
  await tick();
  gone = true;
};
/** The same, with a picker that answers the page Android has built anew (Files). */
const thrownAway = async () => {
  let gone = false;
  let answer!: (r: PickResult) => void;
  const old = withDraft(draft({ camera: false }), () => !gone, () => new Promise<PickResult>((r) => (answer = r)));
  await tick();
  gone = true;
  return { old, answer };
};

beforeEach(async () => {
  await dropDraft();
  mockKept.clear();
  mockFiles.clear();
  mockFull = false;
  mockSlow = undefined;
});

describe('a form is written down while a picker is in front (23 Dec 2026)', () => {
  it('and put away once the picker answers, whatever the answer', async () => {
    let during: unknown;
    const picked = await withDraft(draft(), yes, async () => {
      during = (await draftWaiting())?.form;
      return { files: [file] };
    });
    expect(during).toEqual(form);
    expect(picked).toEqual({ files: [file] });
    expect(mockKept.size).toBe(0);
    await expect(withDraft(draft(), yes, async () => { throw new Error('no camera'); })).rejects.toThrow('no camera');
    expect(mockKept.size).toBe(0);
  });

  it('or once the person is back in the form, with the answer still to come', async () => {
    let answer!: (r: PickResult) => void;
    let back!: () => void;
    const picked = withDraft(draft(), yes, (onBack) => {
      back = onBack;
      return new Promise<PickResult>((r) => (answer = r));
    });
    await tick();
    expect(mockKept.size).toBe(1);
    back();
    expect(mockKept.size).toBe(0);
    answer({ files: [file] });
    expect(await picked).toEqual({ files: [file] });
  });

  it('a second tap before the picker is up opens nothing, and leaves the first alone', async () => {
    void withDraft(draft(), yes, () => new Promise(() => undefined));
    const again = jest.fn();
    expect(await withDraft(draft({ camera: false }), yes, again)).toBeNull();
    expect(again).not.toHaveBeenCalled();
    expect((await draftWaiting())?.camera).toBe(true);
  });

  it('the picker opens even if nothing can be written', async () => {
    mockFull = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await withDraft(draft(), yes, async () => ({ files: [file] }))).toEqual({ files: [file] });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('or while a very busy phone is still writing, and then nothing stays behind', async () => {
    let written!: () => void;
    mockSlow = new Promise((r) => (written = r));
    const started = Date.now();
    expect(await withDraft(draft(), yes, async () => ({ files: [file] }))).toEqual({ files: [file] });
    expect(Date.now() - started).toBeLessThan(1500);
    written();
    await tick();
    expect(mockKept.size).toBe(0);
  });

  it('comes back after Android closed Almari, as it was opened, with what it held', async () => {
    await closedBehind();
    const open = jest.fn();
    await bringDraftBack(here, open);
    expect(open).toHaveBeenCalledWith({ template: 'pan', draft: expect.stringMatching(/^\d+$/) });
    const back = draftFor(open.mock.calls[0][0].draft)!;
    expect(back.form).toEqual(form);
    // Only that page gets it, not another paper added later.
    expect(draftFor(undefined)).toBeUndefined();
    expect(draftFor('1')).toBeUndefined();
    // Until its photo is in, it stays written down: Android may close Almari again.
    expect(mockKept.size).toBe(1);
    // Brought in once, however often the page draws itself anew.
    expect([claimDraft(back), claimDraft(back)]).toEqual([true, false]);
  });

  it('waits for the router, which may not be there yet when Android has just built the page anew', async () => {
    await closedBehind();
    const open = jest.fn().mockImplementationOnce(() => { throw new Error('no router yet'); });
    await bringDraftBack(here, open);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['for someone else', { family, viewerId: 'other' }, draft()],
    ['in another family', { family: { ...family, id: 'f2' }, viewerId: 'me' }, draft()],
    ['with nobody signed in', undefined, draft()],
    ['for a paper deleted meanwhile', here, draft({ params: { id: 'd2' } })],
  ])('not %s: it is thrown away', async (_, who, d) => {
    await closedBehind(d);
    const open = jest.fn();
    await bringDraftBack(who, open);
    expect(open).not.toHaveBeenCalled();
    expect(mockKept.size).toBe(0);
  });

  it('for an edited paper that is still there', async () => {
    await closedBehind(draft({ params: { id: 'd1' } }));
    const open = jest.fn();
    await bringDraftBack(here, open);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
  });

  it('for an hour, also when the clock was set back a little', async () => {
    await closedBehind();
    expect(await draftWaiting(Date.now() + 59 * 60_000)).toBeDefined();
    expect(await draftWaiting(Date.now() - 10 * 60_000)).toBeDefined();
    expect(await draftWaiting(Date.now() + 61 * 60_000)).toBeUndefined();
    expect(mockKept.size).toBe(0);
  });
});

describe('files that come after Android has thrown the asking form away', () => {
  it.each([['before', true], ['after', false]])('go to the form in its place, %s it has opened', async (_, early) => {
    const { old, answer } = await thrownAway();
    if (early) answer({ files: [file] });
    if (early) await tick();
    const open = jest.fn();
    await bringDraftBack(here, open);
    const take = jest.fn();
    const stop = takeLate(draftFor(open.mock.calls[0][0].draft)!, take);
    if (!early) {
      expect(take).not.toHaveBeenCalled();
      answer({ files: [file] });
    }
    // The old form gets nothing: it would throw the file away.
    expect(await old).toBeNull();
    expect(take.mock.calls).toEqual([[[file]]]);
    stop();
  });

  it('are handed back when nobody waits for them: that form was left', async () => {
    let gone = false;
    let answer!: (r: PickResult) => void;
    const old = withDraft(draft(), () => !gone, (onBack) => {
      onBack();
      return new Promise<PickResult>((r) => (answer = r));
    });
    await tick();
    gone = true;
    answer({ files: [file] });
    expect(await old).toEqual({ files: [file] });
  });

  it('the form that opened again can open the next picker', async () => {
    await thrownAway();
    const pick = jest.fn(async () => null);
    await withDraft(draft(), yes, pick);
    expect(pick).toHaveBeenCalledTimes(1);
  });
});

describe('the photo taken while Almari was closed', () => {
  const at = async () => (await draftWaiting())!;

  it('is the new one in the camera folder, handed over upright', async () => {
    mockFiles.set('file:///cache/ImagePicker/before.jpeg', { size: 5, lastModified: 50 });
    await closedBehind();
    mockFiles.set('file:///cache/ImagePicker/new.jpeg', { size: 4_000_000, lastModified: 20 });
    const photo = await photoTaken(await at());
    expect(photo).toEqual({ uri: 'file:///cache/ImageManipulator/from-new.jpeg', name: expect.stringMatching(/^photo-\d{8}-\d{6}\.jpg$/), mime: 'image/jpeg', size: 900_000 });
    // The big original does not stay behind.
    expect([...mockFiles.keys()]).toEqual(['file:///cache/ImagePicker/before.jpeg', 'file:///cache/ImageManipulator/from-new.jpeg']);
  });

  it('is none when the camera was closed without one, or another picker was open', async () => {
    await closedBehind();
    mockFiles.set('file:///cache/ImagePicker/empty.jpeg', { size: 0, lastModified: 20 });
    expect(await photoTaken(await at())).toBeUndefined();
    await dropDraft();
    await closedBehind(draft({ camera: false }));
    mockFiles.set('file:///cache/ImagePicker/other.jpeg', { size: 9, lastModified: 30 });
    expect(await photoTaken(await at())).toBeUndefined();
  });

  it('and the pages picked before it are not cleared at that start, but at the next', async () => {
    const pages = ['file:///cache/ImagePicker/new.jpeg', 'file:///cache/DocumentPicker/a.pdf', 'file:///cache/ImageManipulator/cut.jpg'];
    await closedBehind();
    for (const uri of [...pages, 'file:///cache/open/pan.jpg', 'file:///cache/share/pan.pdf', 'file:///cache/old.pdf']) mockFiles.set(uri, { size: 1, lastModified: 1 });
    await clearAtStart();
    expect([...mockFiles.keys()]).toEqual(pages);
    await dropDraft();
    await clearAtStart();
    expect(mockFiles.size).toBe(0);
  });
});
