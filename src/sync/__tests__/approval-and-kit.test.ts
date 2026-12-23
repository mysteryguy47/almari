/**
 * Found on production with three phones, 18 Dec 2026:
 * - a device waiting for approval never said "declined" or "You are in": the answer was dropped;
 * - someone let in by a family member, with no Recovery Kit, was told their Only me items open with it;
 * - that device opened a family only they were in, which has no key there, instead of one it can open;
 * - the kit's date from the server and the device's own copy are the same moment written two ways.
 */
import { approvalMessage, wrongAccount } from '../actions';
import { familyToOpen, sameMoment } from '../runtime';

const ready = (byFamily: boolean, kitCreatedAt: string | null, hasKit = !!kitCreatedAt) => ({ status: 'ready' as const, keyring: [], currentVersion: 2, byFamily, hasKit, kitCreatedAt });

describe('what a device waiting for approval says when it is answered', () => {
  it('says nothing while it still waits', () => {
    expect(approvalMessage(null)).toBeNull();
    expect(approvalMessage({ status: 'waiting' })).toBeNull();
  });

  it('says when the request was declined or expired', () => {
    expect(approvalMessage({ status: 'declined' })).toEqual({ text: 'The request was declined.', tone: 'warn' });
    expect(approvalMessage({ status: 'expired' })).toEqual({ text: 'The request expired. Ask again.', tone: 'info' });
  });

  it('welcomes back someone let in by their own other device', () => {
    expect(approvalMessage(ready(false, '2026-12-18T01:30:00Z'))).toEqual({ text: 'You are in. Welcome back.', tone: 'success' });
    expect(approvalMessage(ready(false, null))).toEqual({ text: 'You are in. Welcome back.', tone: 'success' });
  });

  it('points someone let in by the family to their kit only when they have one', () => {
    expect(approvalMessage(ready(true, '2026-12-18T01:30:00Z'))).toMatchObject({ text: expect.stringContaining('open with your Recovery Kit'), useKit: true });
    // Made, but nobody said its words are on paper: they may well be (23 Dec 2026).
    expect(approvalMessage(ready(true, null, true))).toMatchObject({ text: expect.stringContaining('open with your Recovery Kit'), useKit: true });
    const noKit = approvalMessage(ready(true, null));
    expect(noKit?.text).toMatch(/stay locked.*none was made/);
    expect(noKit?.useKit).toBeUndefined();
  });
});

describe('the family a device opens first', () => {
  const server = [{ family_id: 'solo' }, { family_id: 'shared' }];

  it('is one it has the key for', () => {
    expect(familyToOpen(server, { shared: { '1': 'key' } })).toBe('shared');
  });

  it('is the first one when it has no key for any yet (they are still coming)', () => {
    expect(familyToOpen(server, {})).toBe('solo');
    expect(familyToOpen(server, { solo: {} })).toBe('solo');
  });

  it('is none when there is no family', () => {
    expect(familyToOpen([], {})).toBeUndefined();
  });
});

describe('the Recovery Kit date from the server', () => {
  it('is the same moment however it is written', () => {
    expect(sameMoment('2026-12-18T01:30:00.123+00:00', '2026-12-18T01:30:00.123Z')).toBe(true);
    expect(sameMoment(undefined, undefined)).toBe(true);
  });

  it('differs when a kit was made, made again, or is gone', () => {
    expect(sameMoment('2026-12-18T01:30:00Z', undefined)).toBe(false);
    expect(sameMoment(undefined, '2026-12-18T01:30:00Z')).toBe(false);
    expect(sameMoment('2026-12-18T01:30:00Z', '2026-12-19T09:00:00Z')).toBe(false);
  });
});

describe('which invite errors offer to sign in with another email', () => {
  // 18 Dec 2026: every invite error offered it, a cancelled or used link too, where signing out does not help.
  it('offers it only when the invite is for another email', () => {
    expect(wrongAccount('This invite is for another email, or has run out. Sign in with the email it was sent to, or ask for a new one.')).toBe(true);
    expect(wrongAccount('This invite is for riya@example.com. Sign in with that email.')).toBe(true);
    expect(wrongAccount('This invite was cancelled. Ask for a new one.')).toBe(false);
    expect(wrongAccount('This invite has already been used.')).toBe(false);
    expect(wrongAccount('This invite has expired. Ask for a new one.')).toBe(false);
  });
});
