/** Beginnings with the connection cut at every call to the server: signing in for the first time, starting a family, joining one. See dropped.ts. */
import { filesIn, invite, same, server, settled, start, tellStory } from './dropped';
import { admin, cleanUp, newUser } from './harness';
import { Phone } from './phone';

jest.setTimeout(600_000);
beforeAll(() => void jest.spyOn(console, 'warn').mockImplementation(() => undefined));
afterAll(cleanUp);

tellStory({
  name: 'signing in for the first time',
  async setUp() {
    const user = await newUser('new', { vault: false });
    return { me: await new Phone('new').open(), user, familyId: '' };
  },
  async act({ me, user }) {
    const result = await me.app.account.signIn(user.email, user.password).catch((e: Error) => ({ status: 'error' as const, message: e.message }));
    return result.status === 'ok' ? { ok: true } : { ok: false, error: JSON.stringify(result) };
  },
  async done({ me, user }) {
    if (!me.app.runtime.deviceReady()) throw new Error(`this phone is not set up: ${JSON.stringify(me.app.account.useDeviceSetup.get()?.status)}`);
    same('the next screen', me.app.account.nextRoute(), '/start/you');
    const { data } = await admin().from('user_keys').select('version').eq('user_id', user.id);
    same('the account’s keys', data, [{ version: 1 }]);
    const familyId = await start(me, 'Dekho', 'Riya Dekho');
    await me.catchUp();
    settled(me);
    same('its first family', await server.members(familyId), [user.id]);
  },
  untouched: async () => undefined, // signing in again is all that is asked of them
});

tellStory({
  name: 'starting a family',
  async setUp(lane) {
    return { me: await lane.phone(), user: lane.riya, familyId: '' };
  },
  async act(scene) {
    const result = await scene.me.app.actions.createFamily('Dekho', { fullName: 'Riya Dekho' });
    if (result.ok) scene.familyId = result.value;
    await scene.me.app.runtime.syncNow();
    return result;
  },
  async done({ me, user, familyId, lane }) {
    settled(me);
    same('families on the phone', Object.keys(me.state.families), [familyId]);
    same('families on the server', await server.familiesOf(user.id), [familyId]);
    const other = await lane!.fresh();
    same('on another phone', [other.family(familyId)?.name, other.family(familyId)?.members.map((m) => m.fullName)], ['Dekho', ['Riya Dekho']]);
  },
  async untouched({ me, user }) {
    same('families on the phone', Object.keys(me.state.families), []);
    same('families on the server', await server.familiesOf(user.id), []);
  },
});

tellStory({
  name: 'joining a family by its invite',
  async setUp(lane) {
    const [me, papa] = await Promise.all([lane.phone(), lane.papasPhone()]);
    const familyId = await start(papa, 'Dekho', 'Papa Dekho');
    papa.addPaper('Ration card');
    const link = await invite(papa, familyId, lane.riya.email);
    return { me, other: papa, user: lane.riya, familyId, extra: { invite: link.id, secret: link.secret } };
  },
  act: ({ me, extra }) => me.app.actions.acceptInvite(extra!.invite, extra!.secret),
  async done({ me, other, user, familyId }) {
    settled(me);
    same('papers on Riya’s phone', me.papers(familyId), ['Ration card']);
    for (const phone of [me, other!]) {
      same(`members on ${phone.name}’s phone`, phone.family(familyId).members.map((m) => [m.fullName, m.status]), [['Papa Dekho', 'active'], ['Riya Dekho', 'active']]);
    }
    same('files on Riya’s phone', filesIn(me, familyId).filter((f) => !me.files.has(f)), []);
    if (!(await server.members(familyId)).includes(user.id)) throw new Error('the server does not have Riya in the family');
  },
  async untouched({ me, user, familyId }) {
    same('families on the phone', Object.keys(me.state.families), []);
    if ((await server.members(familyId)).includes(user.id)) throw new Error('the server has Riya in the family');
  },
});
