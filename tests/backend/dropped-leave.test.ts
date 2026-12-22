/** Leaving a family with the connection cut at every call to the server. See dropped.ts. */
import { filesIn, same, server, settled, sharedFamily, tellStory, type Story } from './dropped';
import { cleanUp } from './harness';

jest.setTimeout(600_000);
beforeAll(() => void jest.spyOn(console, 'warn').mockImplementation(() => undefined));
afterAll(cleanUp);

const leave: Story = {
  name: 'leaving a family others are in',
  setUp: (lane) => sharedFamily(lane),
  act: ({ me, familyId }) => me.app.actions.leaveFamily(familyId, false),
  async done({ me, other, user, familyId }) {
    settled(me);
    same('Riya’s families', Object.keys(me.state.families), []);
    if ((await server.members(familyId)).includes(user.id)) throw new Error('the server still has Riya in the family');
    same('members on Papa’s phone', other!.family(familyId).members.map((m) => m.fullName), ['Papa Dekho']);
    same('papers on Papa’s phone', other!.papers(familyId), ['House papers', 'Papa PAN', 'Ration card']);
    same('files on the server', await server.files(familyId), filesIn(other!, familyId));
    if (!other!.family(familyId).activity.some((a) => a.text === 'left the family')) throw new Error('nobody was told that Riya left');
  },
  async untouched({ me, other, user, familyId }) {
    settled(me);
    same('papers on Riya’s phone', me.papers(familyId), ['House papers', 'Papa PAN', 'Ration card', 'Riya PAN', 'Riya diary']);
    same('papers on Papa’s phone', other!.papers(familyId), ['House papers', 'Papa PAN', 'Ration card', 'Riya PAN']);
    if (!(await server.members(familyId)).includes(user.id)) throw new Error('the server has Riya out of the family');
    same('files on the server', await server.files(familyId), filesIn(me, familyId));
  },
};

tellStory(leave);
