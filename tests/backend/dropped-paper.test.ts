/** Papers with the connection cut at every call to the server: adding one, changing one, and one whose 30 days in Recently deleted are over. See dropped.ts. */
import type { DocItem } from '@/domain/types';

import { filesIn, same, server, settled, start, tellStory, type Lane, type Scene } from './dropped';
import { cleanUp } from './harness';
import type { Phone } from './phone';

jest.setTimeout(600_000);
beforeAll(() => void jest.spyOn(console, 'warn').mockImplementation(() => undefined));
afterAll(cleanUp);

/** Riya's family with a lease of two pages, all of it on the server. */
async function withLease(lane: Lane): Promise<Scene> {
  const me = await lane.phone();
  const familyId = await start(me, 'Riya’s', 'Riya Dekho');
  me.addPaper('Deed');
  me.addPaper('Lease');
  me.addPaper('Lease', { id: paper(me, familyId, 'Lease')!.id, files: [...paper(me, familyId, 'Lease')!.files, ...paper(me, familyId, 'Deed')!.files.map((f) => ({ ...f, id: `${f.id}-2` }))] });
  for (const f of paper(me, familyId, 'Deed')!.files) me.files.set(`${f.id}-2`, me.files.get(f.id)!);
  await me.app.runtime.syncNow();
  await me.app.saves.flushSaves();
  settled(me);
  return { me, user: lane.riya, familyId };
}
const paper = (phone: Phone, familyId: string, title: string): DocItem | undefined => phone.family(familyId)?.documents.find((d) => d.title === title);

/** What the sync line would say: all of it is up to date, or not yet. */
async function sent(me: Phone): Promise<{ ok: boolean; error?: string }> {
  await me.app.runtime.syncNow();
  const { state, message } = me.app.runtime.useSyncStatus.getState();
  return state === 'idle' ? { ok: true } : { ok: false, error: message };
}

/** The same papers and files on this phone, on the server, and on another phone. */
async function everywhere({ me, familyId, lane }: Scene, titles: string[], files: number): Promise<void> {
  settled(me);
  same('papers on the phone', me.papers(familyId), titles);
  const other = await lane!.fresh();
  same('papers on another phone', other.papers(familyId), titles);
  same('files in them', filesIn(other, familyId).length, files);
  same('files in them on the phone', filesIn(me, familyId), filesIn(other, familyId));
  same('files on the server', await server.files(familyId), filesIn(other, familyId));
  for (const f of filesIn(me, familyId)) if (!me.files.has(f)) throw new Error(`a page of the phone’s own is no longer on it: ${f}`);
}

tellStory({
  name: 'adding a paper',
  setUp: withLease,
  async act({ me, familyId }) {
    if (!paper(me, familyId, 'Passport')) me.addPaper('Passport');
    return sent(me);
  },
  done: (scene) => everywhere(scene, ['Deed', 'Lease', 'Passport'], 4),
  untouched: (scene) => everywhere(scene, ['Deed', 'Lease'], 3),
});

tellStory({
  name: 'renaming a paper and taking a page out of it',
  setUp: withLease,
  async act({ me, familyId }) {
    const lease = paper(me, familyId, 'Lease');
    if (lease) me.state.saveDocument({ ...lease, title: 'Lease 2027', files: lease.files.slice(0, 1) } as never);
    return sent(me);
  },
  done: (scene) => everywhere(scene, ['Deed', 'Lease 2027'], 2),
  untouched: (scene) => everywhere(scene, ['Deed', 'Lease'], 3),
});

tellStory({
  name: 'a paper whose 30 days in Recently deleted are over',
  setUp: withLease,
  async act({ me, familyId }) {
    const lease = paper(me, familyId, 'Lease');
    if (lease) me.state.deleteItem('documents', lease.id);
    me.state.purgeDeleted(Date.now() + 31 * 86_400_000);
    return sent(me);
  },
  done: (scene) => everywhere(scene, ['Deed'], 1),
  untouched: (scene) => everywhere(scene, ['Deed', 'Lease'], 3),
});
