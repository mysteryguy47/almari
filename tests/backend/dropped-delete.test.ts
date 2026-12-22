/** Deleting a family and deleting the account with the connection cut at every call to the server. See dropped.ts. */
import { filesIn, ownFamily, same, server, settled, sharedFamily, signedIn, start, tellStory, type Story } from './dropped';
import { admin, cleanUp } from './harness';

jest.setTimeout(600_000);
beforeAll(() => void jest.spyOn(console, 'warn').mockImplementation(() => undefined));
afterAll(cleanUp);

tellStory({
  name: 'deleting a family as the only one in it',
  setUp: (lane) => ownFamily(lane),
  act: ({ me, familyId }) => me.app.actions.leaveFamily(familyId, true),
  async done({ me, familyId }) {
    settled(me);
    same('families on the phone', Object.keys(me.state.families), []);
    same('on the server', await server.exists(familyId), false);
    same('files on the server', await server.files(familyId), []);
  },
  async untouched({ me, familyId }) {
    settled(me);
    same('papers on the phone', me.papers(familyId), ['Lease', 'Passport']);
    same('files on the server', await server.files(familyId), filesIn(me, familyId));
  },
});

const account: Story = {
  name: 'deleting the account, in a shared family and one of their own',
  async setUp(lane) {
    const me = await signedIn('riya');
    const scene = await sharedFamily(lane, me);
    const own = await start(me.phone, 'Riya’s', 'Riya Dekho');
    me.phone.addPaper('Lease');
    await me.phone.app.runtime.syncNow();
    return { ...scene, extra: { own } };
  },
  act: ({ me }) => me.app.actions.deleteAccount(),
  async done({ me, other, user, familyId, extra }) {
    same('the account on this phone', me.state.cloud, undefined);
    same('families on the phone', Object.keys(me.state.families), []);
    const { data } = await admin().auth.admin.getUserById(user.id);
    same('the account on the server', data.user?.id, undefined);
    same('their own family on the server', [await server.exists(extra!.own), ...(await server.files(extra!.own))], [false]);
    same('members on Papa’s phone', other!.family(familyId).members.map((m) => m.fullName), ['Papa Dekho']);
    same('papers on Papa’s phone', other!.papers(familyId), ['House papers', 'Papa PAN', 'Ration card']);
    same('files on the server', await server.files(familyId), filesIn(other!, familyId));
  },
  // It may be under way: the app says so, and to do it again to finish. What Papa has must never suffer.
  async untouched({ user, other, familyId }) {
    const { data } = await admin().auth.admin.getUserById(user.id);
    if (!data.user) throw new Error('the account is gone, and this phone still has its papers');
    const papers = other!.papers(familyId).filter((p) => p !== 'Riya PAN');
    same('papers on Papa’s phone', papers, ['House papers', 'Papa PAN', 'Ration card']);
    const files = await server.files(familyId);
    const missing = filesIn(other!, familyId).filter((f) => !files.includes(f));
    same('files gone from the server', missing, []);
  },
};
tellStory(account);
