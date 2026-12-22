/**
 * A device whose sign-in has ended can no longer ask who it is, and must still hear two things: that
 * it was removed, and that its account was deleted. The app tells someone whose phone is lost to change
 * the password and remove the phone; the first of the two ended the lost phone's sign-in, so it was
 * never wiped, whatever the Devices page promised (22 Dec 2026).
 */
import { signedIn, start } from './dropped';
import { admin, anonClient, cleanUp, type TestUser } from './harness';
import { Phone } from './phone';

jest.setTimeout(120_000);
beforeAll(() => void jest.spyOn(console, 'warn').mockImplementation(() => undefined));
afterAll(cleanUp);

/** Another phone of the same person, signed in by itself and let in with the first one's keys. */
async function secondPhone(first: Phone, user: TestUser, name: string): Promise<Phone> {
  const phone = await new Phone(name).open();
  const result = await phone.app.account.signIn(user.email, user.password);
  if (result.status !== 'ok') throw new Error(JSON.stringify(result));
  const mine = first.state.cloud!;
  phone.app.store.setState((s) => ({ cloud: { ...s.cloud!, keyring: mine.keyring, currentVersion: mine.currentVersion } }));
  await phone.catchUp();
  return phone;
}

/** What Almari still has on a phone, once it has had a moment to clear itself. */
async function left(phone: Phone) {
  for (let i = 0; i < 40 && phone.state.cloud; i++) await new Promise((r) => setTimeout(r, 50));
  return { account: !!phone.state.cloud, families: Object.values(phone.state.families).map((f) => f.name), files: phone.files.size };
}
const NOTHING = { account: false, families: [], files: 0 };

async function twoPhones(name: string) {
  const { user, phone: mine } = await signedIn(name);
  const familyId = await start(mine, 'Dekho', 'Riya Dekho');
  mine.addPaper('Passport');
  await mine.app.runtime.syncNow();
  const lost = await secondPhone(mine, user, `${name}-lost`);
  expect(lost.papers(familyId)).toEqual(['Passport']);
  expect(lost.files.size).toBe(1);
  return { user, mine, lost, familyId };
}

async function saidOn(phone: Phone): Promise<string> {
  const said = () => phone.app.ui.getState().toast?.text ?? '';
  for (let i = 0; i < 40 && !said(); i++) await new Promise((r) => setTimeout(r, 50));
  return said();
}

describe('a removed device', () => {
  it('is wiped the next time it connects', async () => {
    const { mine, lost } = await twoPhones('removed');
    expect(await mine.app.actions.removeDevice(lost.state.device.deviceId)).toEqual({ ok: true, value: undefined });
    await lost.catchUp();
    expect(await left(lost)).toEqual(NOTHING);
  });

  it('is wiped also after a password change signed it out, hours later', async () => {
    const { mine, lost, familyId } = await twoPhones('lost');
    expect(await mine.app.account.changePassword('Naya-Tala-2026')).toBeNull();
    expect((await mine.app.actions.removeDevice(lost.state.device.deviceId)).ok).toBe(true);
    lost.hoursLater();
    await lost.catchUp();
    expect(await left(lost)).toEqual(NOTHING);
    expect(mine.papers(familyId)).toEqual(['Passport']);
  });

  it('that is only signed out keeps its papers, and says so', async () => {
    const { mine, lost, familyId } = await twoPhones('signedout');
    expect(await mine.app.account.changePassword('Naya-Tala-2026')).toBeNull();
    lost.hoursLater();
    await lost.catchUp();
    expect(lost.app.runtime.useSyncStatus.getState().state).toBe('signed-out');
    expect(lost.papers(familyId)).toEqual(['Passport']);
  });

  it('is not cleared by a server that merely does not know it', async () => {
    const { lost, familyId } = await twoPhones('restored');
    await admin().from('devices').delete().eq('id', lost.state.device.deviceId);
    await admin().from('gone_devices').delete().eq('id', lost.state.device.deviceId); // as after a restored backup
    await lost.catchUp();
    expect(lost.papers(familyId)).toEqual(['Passport']);
  });
});

describe('another phone of a deleted account', () => {
  it.each([['at once', false], ['hours later', true]])('clears itself %s', async (_when, later) => {
    const { mine, lost: other } = await twoPhones('deleted');
    expect((await mine.app.actions.deleteAccount()).ok).toBe(true);
    if (later) other.hoursLater();
    await other.catchUp();
    expect(await left(other)).toEqual(NOTHING);
    expect(await saidOn(other)).toBe('Your Almari account was deleted, so its papers have left this device.');
  });

  it('keeps a family that is on that phone only', async () => {
    const { mine, lost: other } = await twoPhones('only-there');
    const local = other.state.createLocalFamily('Dukaan', { fullName: 'Riya Dekho' });
    if (!local.ok) throw new Error(local.error);
    other.addPaper('Shop lease');
    const before = other.state.device.deviceId;
    expect((await mine.app.actions.deleteAccount()).ok).toBe(true);
    await other.catchUp();
    expect(await left(other)).toEqual({ account: false, families: ['Dukaan'], files: 1 });
    expect(other.papers(local.value)).toEqual(['Shop lease']);
    expect(other.state.session.familyId).toBe(local.value);
    expect(other.state.device).toMatchObject({ noAccount: true });
    expect(other.state.device.deviceId).not.toBe(before);
    expect(await saidOn(other)).toContain('Dukaan stays: it is kept on this phone only.');
    // And it is still there, and nothing else, when Almari next opens.
    await other.close();
    await other.open();
    expect(await left(other)).toEqual({ account: false, families: ['Dukaan'], files: 1 });
  });
});

describe('the phone an account is deleted on, when only the last answer is lost', () => {
  it('finds the account gone and clears itself, with the family kept on it only, as its person was told', async () => {
    const { user, mine } = await twoPhones('answer');
    const local = mine.state.createLocalFamily('Dukaan', { fullName: 'Riya Dekho' });
    if (!local.ok) throw new Error(local.error);
    mine.line.loseAnswerTo('/rpc/delete_my_account');
    const result = await mine.app.actions.deleteAccount();
    expect(result).toEqual({ ok: false, error: 'The internet dropped before everything was deleted. Connect to the internet, then do this again to finish.' });
    expect(mine.state.cloud).toBeDefined();
    expect((await admin().auth.admin.getUserById(user.id)).data.user).toBeNull();
    expect(await left(mine)).toEqual(NOTHING); // nobody did anything again
  });
});

describe('what the server says about a device', () => {
  const ask = async (id: string) => {
    const { data, error } = await anonClient().rpc('device_gone', { p_device_id: id });
    if (error) throw error;
    return data as string | null;
  };

  it('is one word, to anyone who has its number, and nothing more', async () => {
    const { user, mine, lost } = await twoPhones('server');
    const [a, b] = [mine.state.device.deviceId, lost.state.device.deviceId];
    expect(await ask(a)).toBeNull();
    expect(await ask('00000000-0000-4000-8000-000000000000')).toBeNull();
    await mine.app.actions.removeDevice(b);
    expect([await ask(a), await ask(b)]).toEqual([null, 'removed']);
    // The account goes; a phone it had removed is still a removed one.
    await admin().auth.admin.deleteUser(user.id);
    expect([await ask(a), await ask(b)]).toEqual(['deleted', 'removed']);
    // Used by another account since: in use.
    const { user: next, phone } = await signedIn('next');
    phone.app.store.setState((s) => ({ device: { ...s.device, deviceId: a } }));
    await phone.catchUp();
    expect(await ask(a)).toBeNull();
    await admin().auth.admin.deleteUser(next.id);
    expect(await ask(a)).toBe('deleted');
  });

  it('keeps its list of numbers to itself', async () => {
    const { data, error } = await anonClient().from('gone_devices').select('*').limit(1);
    expect(data).toBeNull();
    expect(error?.code).toBe('42501');
  });
});
