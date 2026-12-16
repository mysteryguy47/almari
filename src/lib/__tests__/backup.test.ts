import { buildSampleFamily } from '@/domain/sample';
import type { Family } from '@/domain/types';
import { backupFileKey, initCrypto, newRecoveryWords, toB64 } from '@/lib/crypto';

const mockFiles = new Map<string, Uint8Array>();
jest.mock('@/store/files', () => ({
  cipherStore: {
    read: async (id: string) => mockFiles?.get(id) ?? null,
    write: async (id: string, bytes: Uint8Array) => void mockFiles.set(id, bytes),
    has: async (id: string) => mockFiles.has(id),
  },
}));

// eslint-disable-next-line import/first
import { backupFamilies, makeBackup, readBackup, restoreFiles } from '../backup';

function localFamily(): Family {
  const sample = buildSampleFamily();
  const f: Family = { ...sample, id: 'fam-local', name: 'Iyer', isSample: undefined, storage: 'local', localViewerId: sample.members[0].id };
  f.documents = [{ ...f.documents[0], files: [{ id: 'file-1', name: 'pan.jpg', mime: 'image/jpeg', size: 4, kind: 'image' }] }, ...f.documents.slice(1).map((d) => ({ ...d, files: [] }))];
  return f;
}

const WORDS = newRecoveryWords(new Uint8Array(16).fill(7)).join(' ');
let key: string;

beforeAll(async () => {
  await initCrypto();
  key = toB64(backupFileKey(WORDS.split(' '))!);
});
beforeEach(() => mockFiles.clear());

describe('backup files of phone-only families', () => {
  it('covers only families kept on this device, never the sample or cloud ones', () => {
    const sample = buildSampleFamily();
    const cloud = { ...localFamily(), id: 'fam-cloud', storage: undefined };
    expect(backupFamilies({ a: localFamily(), b: sample, c: cloud }).map((f) => f.id)).toEqual(['fam-local']);
  });

  it('round trip: everything comes back, photos included, with the recovery words typed any old way', async () => {
    mockFiles.set('file-1', new Uint8Array([1, 2, 3, 4]));
    const family = localFamily();
    const { text, missing } = await makeBackup([family], key, 1000);
    expect(missing).toBe(0);
    mockFiles.clear();
    const read = await readBackup(text, '  ' + WORDS.toUpperCase().split(' ').join('\n') + ' ');
    if (!read.ok) throw new Error(read.reason);
    expect(read.createdAt).toBe(1000);
    expect(read.families).toEqual([family]);
    await restoreFiles(read.files);
    expect([...mockFiles.get('file-1')!]).toEqual([1, 2, 3, 4]);
  });

  it('nothing of the family can be read from the file without the words', async () => {
    const family = localFamily();
    const { text } = await makeBackup([family], key);
    expect(text).not.toContain(family.name);
    expect(text).not.toContain(family.members[0].fullName);
    expect(text).not.toContain('pan.jpg');
  });

  it('refuses the wrong words, too few words, other files and newer versions, changing nothing', async () => {
    const { text } = await makeBackup([localFamily()], key);
    const other = newRecoveryWords(new Uint8Array(16).fill(9)).join(' ');
    expect(await readBackup(text, other)).toEqual({ ok: false, reason: 'wrong-words' });
    expect(await readBackup(text, WORDS.split(' ').slice(0, 11).join(' '))).toEqual({ ok: false, reason: 'words' });
    expect(await readBackup('{"hello":1}', WORDS)).toEqual({ ok: false, reason: 'not-backup' });
    expect(await readBackup('%PDF-1.4', WORDS)).toEqual({ ok: false, reason: 'not-backup' });
    const newer = JSON.stringify({ ...JSON.parse(text), version: 2 });
    expect(await readBackup(newer, WORDS)).toEqual({ ok: false, reason: 'newer' });
    const parsed = JSON.parse(text);
    const damaged = JSON.stringify({ ...parsed, box: parsed.box.slice(0, -12) + 'AAAAAAAAAAAA' });
    expect((await readBackup(damaged, WORDS)).ok).toBe(false);
    expect(mockFiles.size).toBe(0);
  });

  it('counts photos this device no longer has, instead of failing', async () => {
    const { missing } = await makeBackup([localFamily()], key);
    expect(missing).toBe(1);
  });

  it('restoring keeps a file this device already has', async () => {
    mockFiles.set('file-1', new Uint8Array([9]));
    await restoreFiles({ 'file-1': toB64(new Uint8Array([1])) });
    expect([...mockFiles.get('file-1')!]).toEqual([9]);
  });
});
