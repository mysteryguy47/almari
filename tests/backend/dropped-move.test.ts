/** Moving a family between the cloud and one phone with the connection cut at every call to the server. See dropped.ts. */
import { filesIn, ownFamily, same, server, settled, tellStory, type Scene } from './dropped';
import { cleanUp } from './harness';

jest.setTimeout(600_000);
beforeAll(() => void jest.spyOn(console, 'warn').mockImplementation(() => undefined));
afterAll(cleanUp);

const allOnPhone = ({ me, familyId }: Scene) => same('files on the phone', filesIn(me, familyId).filter((f) => !me.files.has(f)), []);

tellStory({
  name: 'keeping a family on this phone only',
  async setUp(lane) {
    const scene = await ownFamily(lane);
    scene.me.files.delete(filesIn(scene.me, scene.familyId)[0]); // one page has not come to this phone yet
    return scene;
  },
  act: ({ me, familyId }) => me.app.actions.keepOnThisPhoneOnly(familyId),
  async done(scene) {
    const { me, familyId } = scene;
    settled(me);
    same('where it is kept', me.family(familyId)?.storage, 'local');
    same('papers on the phone', me.papers(familyId), ['Lease', 'Passport']);
    allOnPhone(scene);
    same('families in the cloud on the phone', Object.keys(me.state.cloud!.memberships), []);
    same('on the server', [await server.exists(familyId), ...(await server.files(familyId))], [false]);
  },
  async untouched({ me, familyId }) {
    settled(me);
    same('where it is kept', me.family(familyId)?.storage, undefined);
    same('papers on the phone', me.papers(familyId), ['Lease', 'Passport']);
    same('files on the server', await server.files(familyId), filesIn(me, familyId));
  },
});

tellStory({
  name: 'moving a family to the cloud',
  async setUp(lane) {
    const me = await lane.phone();
    const made = me.state.createLocalFamily('Riya’s', { fullName: 'Riya Dekho' });
    if (!made.ok) throw new Error(made.error);
    me.addPaper('Lease');
    me.addPaper('Passport');
    await me.app.saves.flushSaves();
    return { me, user: lane.riya, familyId: made.value };
  },
  act: ({ me, familyId }) => me.app.actions.moveToCloud(familyId),
  async done(scene) {
    const { me, familyId } = scene;
    settled(me);
    same('where it is kept', me.family(familyId)?.storage, undefined);
    same('files on the server', await server.files(familyId), filesIn(me, familyId));
    allOnPhone(scene);
    const other = await scene.lane!.fresh();
    same('on another phone', [other.papers(familyId), other.family(familyId)?.name, other.family(familyId)?.members.map((m) => [m.fullName, m.status])], [['Lease', 'Passport'], 'Riya’s', [['Riya Dekho', 'active']]]);
  },
  async untouched(scene) {
    const { me, familyId } = scene;
    settled(me);
    same('where it is kept', me.family(familyId)?.storage, 'local');
    same('papers on the phone', me.papers(familyId), ['Lease', 'Passport']);
    allOnPhone(scene);
    same('on the server', await server.exists(familyId), false);
  },
});
