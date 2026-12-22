/**
 * Stories for the dropped-connection tests. Each runs once as it should, which counts its calls to
 * the server, and then again for every one of those calls with that call lost: the request on its way
 * there, or the server's answer on its way back, followed by a working connection, none at all, or
 * the app being closed. Afterwards the internet is back and the person does what a person would: if
 * it is not done, they do it again. By then everything must be as if nothing had happened, and at no
 * point may anyone be left half way (22 Dec 2026: a family moved to one phone was lost, here and there).
 */
import { admin, newUser, type TestUser } from './harness';
import { Phone, type Trouble } from './phone';

export interface Scene {
  me: Phone;
  /** The other person in the family, if there is one. */
  other?: Phone;
  user: TestUser;
  familyId: string;
  extra?: Record<string, string>;
  /** Whose phones these are (set by the run): "another phone" of theirs shows what the server has. */
  lane?: Lane;
}

export interface Story {
  name: string;
  setUp(lane: Lane): Promise<Scene>;
  /** What the person does. An error is what the app told them. */
  act(scene: Scene): Promise<{ ok: boolean; error?: string }>;
  /** All of it is done, everywhere: throws saying what is not. */
  done(scene: Scene): Promise<void>;
  /** Nothing has changed, anywhere: throws saying what has. */
  untouched(scene: Scene): Promise<void>;
}

const TROUBLES: Omit<Trouble, 'at'>[] = [
  ...(['answer', 'request'] as const).flatMap((lost) => (['back', 'gone', 'closed', 'closed-unsaved'] as const).map((then) => ({ lost, then }))),
  { lost: 'body', then: 'back' },
  { lost: 'body', then: 'gone' },
  { lost: 'silence', then: 'back' },
];
/**
 * The three that found every fault in the stories; DROPS=all runs all eleven, and DROPS="body back,silence back"
 * those. CALLS=26,27 loses only these calls. More than about four stories' worth of LANES at once only makes the
 * local server slow.
 */
const TELLING = 'answer back,answer closed-unsaved,request gone';
const chosen = process.env.DROPS || TELLING;
const troubles = TROUBLES.filter((t) => chosen === 'all' || chosen.split(',').includes(`${t.lost} ${t.then}`));

// ---------------------------------------------------------------- the server, as it is

export const server = {
  async members(familyId: string): Promise<string[]> {
    const { data, error } = await admin().from('family_members').select('user_id').eq('family_id', familyId);
    if (error) throw error;
    return data.map((r) => r.user_id as string).sort();
  },
  async exists(familyId: string): Promise<boolean> {
    const { data, error } = await admin().from('families').select('id').eq('id', familyId);
    if (error) throw error;
    return data.length > 0;
  },
  async files(familyId: string): Promise<string[]> {
    const { data, error } = await admin().storage.from('family-files').list(familyId, { limit: 1000 });
    if (error) throw error;
    return data.map((f) => f.name).sort();
  },
  async familiesOf(userId: string): Promise<string[]> {
    const { data, error } = await admin().from('family_members').select('family_id').eq('user_id', userId);
    if (error) throw error;
    return data.map((r) => r.family_id as string);
  },
  async wipe(familyIds: string[]): Promise<void> {
    for (const id of familyIds) {
      const files = await server.files(id);
      if (files.length) await admin().storage.from('family-files').remove(files.map((f) => `${id}/${f}`));
    }
    if (familyIds.length) await admin().from('families').delete().in('id', familyIds);
  },
};

export function same(what: string, got: unknown, want: unknown): void {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}

/** Files of the papers a phone shows in a family. */
export const filesIn = (phone: Phone, familyId: string) => (phone.family(familyId)?.documents ?? []).flatMap((d) => d.files.map((f) => f.id)).sort();

/** Nothing on this phone still waits for the server, and no family is half open. */
export function settled(phone: Phone): void {
  const { cloud, families } = phone.state;
  if (!cloud) return;
  same('still to tell the server', [...(cloud.starting ?? []), ...(cloud.leaving ?? [])], []);
  for (const [id, { memberId }] of Object.entries(cloud.memberships)) {
    same(`waiting to be sent in ${families[id]?.name}`, Object.values(cloud.sync[id]?.outbox ?? {}).map((e) => e.kind), []);
    same(`files waiting in ${families[id]?.name}`, [...(cloud.sync[id]?.pendingUploads ?? []), ...(cloud.sync[id]?.pendingRemovals ?? [])], []);
    if (!families[id]?.members.some((m) => m.id === memberId)) throw new Error(`stuck on "Opening ${families[id]?.name || 'your family'}": in it on the server, with no member card`);
  }
}

// ---------------------------------------------------------------- people to run them with

/** Someone new, on a new phone, signed in for the first time. */
export async function signedIn(name: string): Promise<{ user: TestUser; phone: Phone }> {
  const user = await newUser(name, { vault: false });
  const phone = await new Phone(name).open();
  const result = await phone.app.account.signIn(user.email, user.password);
  if (result.status !== 'ok') throw new Error(`Could not sign in: ${JSON.stringify(result)}`);
  await phone.app.saves.flushSaves();
  return { user, phone };
}

/** Two people whose phones are signed in, used for one run after another. */
export class Lane {
  private constructor(readonly riya: TestUser, readonly papa: TestUser, private readonly riyaPhone: Phone, private readonly papaPhone: Phone) {}

  static async make(): Promise<Lane> {
    const [riya, papa] = [await signedIn('riya'), await signedIn('papa')];
    return new Lane(riya.user, papa.user, riya.phone, papa.phone);
  }

  /** Riya's phone, signed in, with no family on it. */
  phone = async () => (await this.riyaPhone.copy()).open();
  papasPhone = async () => (await this.papaPhone.copy()).open();

  /** A phone of Riya's that has never heard of the story: it shows what the server has. */
  fresh = async () => {
    const phone = await this.phone();
    await phone.catchUp();
    return phone;
  };

  async cleanUp(): Promise<void> {
    await server.wipe([...(await server.familiesOf(this.riya.id)), ...(await server.familiesOf(this.papa.id))]);
  }
}

export async function start(phone: Phone, name: string, fullName: string): Promise<string> {
  const made = await phone.app.actions.createFamily(name, { fullName });
  if (!made.ok) throw new Error(made.error);
  return made.value;
}

/** Papa's family with Riya in it, and papers of both. */
export async function sharedFamily(lane: Lane, me?: { phone: Phone; user: TestUser }): Promise<Scene & { other: Phone }> {
  const user = me?.user ?? lane.riya;
  const [riya, papa] = await Promise.all([me?.phone ?? lane.phone(), lane.papasPhone()]);
  const familyId = await start(papa, 'Dekho', 'Papa Dekho');
  papa.addPaper('Ration card');
  papa.addPaper('Papa PAN', { scope: 'personal', ownerId: papa.state.cloud?.memberships[familyId].memberId });
  await papa.app.runtime.syncNow();
  const link = await invite(papa, familyId, user.email);
  const joined = await riya.app.actions.acceptInvite(link.id, link.secret);
  if (!joined.ok) throw new Error(joined.error);
  const mine = riya.state.cloud?.memberships[familyId].memberId;
  riya.addPaper('Riya PAN', { scope: 'personal', ownerId: mine });
  riya.addPaper('Riya diary', { scope: 'personal', ownerId: mine, onlyMe: true });
  riya.addPaper('House papers');
  await riya.app.runtime.syncNow();
  await papa.app.runtime.syncNow();
  return { me: riya, other: papa, user, familyId };
}

export async function invite(by: Phone, familyId: string, email: string): Promise<{ id: string; secret: string }> {
  const member = by.state.saveMember({ kind: 'account', fullName: 'Riya Dekho', email, ids: {} } as never);
  if (!member.ok) throw new Error(member.error);
  const link = await by.app.actions.inviteMember(member.value, familyId);
  if (!link.ok) throw new Error(link.error);
  await by.app.runtime.syncNow();
  const [, id, secret] = /\/join\/([^#]+)#(.+)$/.exec(link.value) ?? [];
  return { id, secret };
}

/** Riya's own family with papers, nobody else in it, and an invite still open. */
export async function ownFamily(lane: Lane): Promise<Scene> {
  const me = await lane.phone();
  const familyId = await start(me, 'Riya’s', 'Riya Dekho');
  me.addPaper('Lease');
  me.addPaper('Passport');
  await me.app.runtime.syncNow();
  const link = await invite(me, familyId, lane.papa.email);
  return { me, user: lane.riya, familyId, extra: { invite: link.id, secret: link.secret } };
}

// ---------------------------------------------------------------- running them

const attempt = async (check: () => Promise<void>): Promise<string | null> => {
  try {
    await check();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

/** One run. Returns what went wrong, or null. */
async function run(story: Story, lane: Lane, trouble?: Trouble): Promise<{ problem: string | null; calls: string[] }> {
  const scene = { ...(await story.setUp(lane)), lane };
  const first = scene.me.line;
  first.watch(trouble);
  const outcome = await Promise.race([story.act(scene), scene.me.closed]);
  const calls = [...first.calls];
  if (outcome === 'closed') await scene.me.open();
  await scene.me.catchUp();
  await scene.other?.catchUp();
  await scene.me.catchUp();
  // Before anyone tries again: all done, or nothing done.
  const notDone = await attempt(() => story.done(scene));
  let problem: string | null = null;
  if (notDone) {
    const changed = await attempt(() => story.untouched(scene));
    if (outcome !== 'closed' && outcome.ok) problem = `the app said it was done; ${notDone}`;
    else if (changed) problem = `half way (${outcome === 'closed' ? 'closed' : outcome.error}): ${notDone}; and ${changed}`;
    else {
      const again = await story.act(scene);
      await scene.me.catchUp();
      await scene.other?.catchUp();
      const still = await attempt(() => story.done(scene));
      if (still) problem = `trying again did not finish it (${again.ok ? 'it said it had' : again.error}): ${still}`;
    }
  }
  first.alive = false;
  scene.me.line.alive = false;
  if (scene.other) scene.other.line.alive = false;
  await lane.cleanUp();
  return { problem, calls };
}

/** Runs a story with every one of its calls lost in turn, and says which runs went wrong. */
export function tellStory(story: Story): void {
  it(story.name, async () => {
    const from = Date.now();
    const { runs, problems } = await everyCall(story);
    process.stdout.write(`${story.name}: ${runs} runs in ${Math.round((Date.now() - from) / 1000)} s, ${problems.length} wrong\n`);
    expect(problems).toEqual([]);
  });
}

async function everyCall(story: Story): Promise<{ runs: number; problems: string[] }> {
  const lanes = await Promise.all(Array.from({ length: Number(process.env.LANES ?? 4) }, () => Lane.make()));
  const clean = await run(story, lanes[0]);
  if (clean.problem) return { runs: 1, problems: [`with nothing lost: ${clean.problem}`] };
  const only = process.env.CALLS?.split(',').map(Number);
  const jobs = clean.calls.flatMap((_, i) => (only && !only.includes(i + 1) ? [] : troubles.map((t): Trouble => ({ at: i + 1, ...t }))));
  const problems: { at: number; text: string }[] = [];
  let next = 0;
  await Promise.all(lanes.map(async (lane) => {
    for (;;) {
      const job = jobs[next++];
      if (!job) return;
      const call = clean.calls[job.at - 1].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id');
      const from = Date.now();
      const result = await run(story, lane, job).catch(async (e) => {
        await lane.cleanUp().catch(() => undefined);
        return { problem: `broke: ${(e as Error).message}` };
      });
      if (process.env.TIMES) process.stdout.write(`  call ${job.at}, ${call}, ${job.lost} lost, then ${job.then}: ${((Date.now() - from) / 1000).toFixed(1)} s\n`);
      if (result.problem) problems.push({ at: job.at, text: `call ${job.at}, ${call}, ${job.lost} lost, then ${job.then}: ${result.problem}` });
    }
  }));
  return { runs: jobs.length + 1, problems: problems.sort((a, b) => a.at - b.at).map((p) => p.text) };
}
