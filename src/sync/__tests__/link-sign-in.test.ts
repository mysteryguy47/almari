/**
 * Re-test N16: a sign-in link is checked before this device's own sign-in is touched.
 * - An email link (anyone can make one for their own account) is opened on a separate client;
 *   the app's client gets its session only when it is this device's account, or the person
 *   says it is theirs. A link for another account ends that sign-in and changes nothing here.
 * - A Google or email-confirmation code (PKCE) is finished on the app's client while family data
 *   waits; another account's sign-in is ended and this device's own put back.
 */
type Session = { access_token: string; refresh_token: string; user: { id: string; email: string } };
const session = (user: string): Session => ({ access_token: `at-${user}`, refresh_token: `rt-${user}`, user: { id: user, email: `${user}@example.test` } });

const mockApp = {
  current: null as Session | null,
  checking: 0,
  calls: [] as string[],
  /** What the server, or the missing connection, answers to a code. */
  problem: undefined as string | undefined,
};
const mockSeparate = {
  verify: jest.fn(),
  signOut: jest.fn(async () => ({ error: null })),
};

jest.mock('../runtime', () => ({
  api: jest.fn(),
  deviceReady: () => false,
  setGoneHandler: jest.fn(),
  stopRealtime: jest.fn(),
  syncNow: jest.fn(async () => undefined),
  separateClient: () => ({ auth: { verifyOtp: mockSeparate.verify, signOut: mockSeparate.signOut } }),
  whileCheckingSignIn: async <T,>(work: () => Promise<T>) => {
    mockApp.checking++;
    try {
      return await work();
    } finally {
      mockApp.checking--;
    }
  },
  supabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: mockApp.current } }),
      setSession: async ({ access_token }: { access_token: string }) => {
        mockApp.calls.push(`setSession ${access_token}`);
        mockApp.current = session(access_token.replace('at-', ''));
        return { error: null };
      },
      exchangeCodeForSession: async (code: string) => {
        mockApp.calls.push(`exchange ${code} (holding: ${mockApp.checking > 0})`);
        if (mockApp.problem) return { data: { session: null, user: null }, error: { message: mockApp.problem } };
        mockApp.current = session(code.replace('code-', ''));
        return { data: { session: mockApp.current, user: mockApp.current.user }, error: null };
      },
      signOut: async () => {
        mockApp.calls.push(`signOut ${mockApp.current?.access_token}`);
        mockApp.current = null;
        return { error: null };
      },
    },
  }),
}));

// eslint-disable-next-line import/first -- after the mock above
import { Platform } from 'react-native';
// eslint-disable-next-line import/first -- after the mock above
import { acceptLinkSignIn, declineLinkSignIn, finishRedirect } from '../account';

beforeEach(() => {
  mockApp.current = null;
  mockApp.calls = [];
  mockApp.problem = undefined;
  mockSeparate.verify.mockReset();
  mockSeparate.signOut.mockClear();
});

const verifies = (user: string) => mockSeparate.verify.mockResolvedValue({ data: { session: session(user), user: session(user).user }, error: null });

describe('an email link (token_hash)', () => {
  it("for another account: the app's sign-in is never touched, and that sign-in is ended", async () => {
    mockApp.current = session('asha');
    verifies('mallory');
    const result = await finishRedirect({ token_hash: 'th', type: 'magiclink' }, 'asha');
    expect(result).toEqual({ status: 'other-account' });
    expect(mockSeparate.verify).toHaveBeenCalledWith({ token_hash: 'th', type: 'magiclink' });
    expect(mockSeparate.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockApp.calls).toEqual([]);
    expect(mockApp.current?.user.id).toBe('asha');
  });

  it("for this device's account: the session moves to the app", async () => {
    mockApp.current = session('asha');
    verifies('asha');
    expect(await finishRedirect({ token_hash: 'th', type: 'recovery' }, 'asha')).toEqual({ status: 'ok', recovery: true });
    expect(mockApp.calls).toEqual(['setSession at-asha']);
    expect(mockSeparate.signOut).not.toHaveBeenCalled(); // it would end the session the app now uses
  });

  it('with no account here yet: asks first; Yes moves the session, No ends it', async () => {
    verifies('bina');
    expect(await finishRedirect({ token_hash: 'th', type: 'email' })).toEqual({ status: 'ask', email: 'bina@example.test', recovery: false });
    expect(mockApp.calls).toEqual([]);
    await acceptLinkSignIn();
    expect(mockApp.calls).toEqual(['setSession at-bina']);

    mockApp.calls = [];
    verifies('mallory');
    expect((await finishRedirect({ token_hash: 'th2', type: 'email' })).status).toBe('ask');
    await declineLinkSignIn();
    expect(mockSeparate.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(mockApp.calls).toEqual([]);
    await expect(acceptLinkSignIn()).rejects.toThrow('run out');
  });

  it('expired or already used: says so, and nothing changes', async () => {
    mockApp.current = session('asha');
    mockSeparate.verify.mockResolvedValue({ data: { session: null, user: null }, error: { message: 'Token has expired or is invalid' } });
    expect(await finishRedirect({ token_hash: 'old', type: 'email' }, 'asha')).toEqual({ status: 'error', message: 'This link has expired or was already used. Ask for a new one.' });
    expect(mockApp.calls).toEqual([]);
  });
});

describe('a Google or confirmation code (PKCE)', () => {
  it("for another account: finished while family data waits, ended, and this device's own sign-in put back", async () => {
    mockApp.current = session('asha');
    expect(await finishRedirect({ code: 'code-mallory' }, 'asha')).toEqual({ status: 'other-account' });
    expect(mockApp.calls).toEqual(['exchange code-mallory (holding: true)', 'signOut at-mallory', 'setSession at-asha']);
    expect(mockApp.current?.user.id).toBe('asha');
    expect(mockApp.checking).toBe(0);
  });

  it("for this device's account: kept", async () => {
    mockApp.current = session('asha');
    expect(await finishRedirect({ code: 'code-asha' }, 'asha')).toEqual({ status: 'ok', recovery: false });
    expect(mockApp.calls).toEqual(['exchange code-asha (holding: true)']);
  });

  it('that this device did not ask for: a confirmed email in a browser, a sign-in to repeat on a phone', async () => {
    mockApp.problem = 'both auth code and code verifier should be non-empty';
    expect(await finishRedirect({ code: 'code-asha' })).toEqual({ status: 'error', message: 'The sign-in did not finish. Try again.' });
    const web = jest.replaceProperty(Platform, 'OS', 'web');
    expect(await finishRedirect({ code: 'code-asha' })).toEqual({ status: 'error', message: 'Done. Now sign in on this device.', confirmed: true });
    web.restore();
  });

  it('while there is no connection: says that, not that the link has expired', async () => {
    mockApp.problem = 'Network request failed';
    expect(await finishRedirect({ code: 'code-asha' })).toEqual({ status: 'error', message: 'No internet. Connect and try again.' });
    mockApp.problem = 'invalid request: code challenge';
    expect(await finishRedirect({ code: 'code-asha' })).toEqual({ status: 'error', message: 'This link has expired or was already used. Ask for a new one.' });
  });
});
