/**
 * 23 Dec 2026, played on a local server: Riya lost her phone, Papa let her new one in, and Home said
 * "All clear" while her Only me note was locked. "Make a new kit" then cancelled the kit on paper,
 * the one thing that could open it, without a word.
 */
import { kitCouldOpenMore, kitThere, lacksOlderKey, lockedForGood, noteKit } from '../kit';
import { emptySync, type CloudState } from '../types';

const key = (version: number) => ({ version, amk: `key ${version}` });

/** Riya after Papa let her in: a second key, the family's key, and one note locked with her first. */
function letIn(change: Partial<CloudState> = {}): CloudState {
  return {
    userId: 'riya', email: 'riya@example.test', name: 'Riya', google: false, hasPassword: true,
    keyring: [key(2)], currentVersion: 2,
    familyKeys: { raos: { 1: 'the family key' } }, memberships: { raos: { memberId: 'm2' } },
    sync: { raos: { ...emptySync(), locked: { n1: 'note' } } },
    hasKit: true, kitCreatedAt: '2026-12-18T01:30:00Z',
    ...change,
  };
}

describe('what only the Recovery Kit can open', () => {
  it('is said while something is locked with a key this device does not have', () => {
    expect(kitCouldOpenMore(letIn())).toBe(true);
    // Also when nobody said that the words are on paper: they may be.
    expect(kitCouldOpenMore(letIn({ kitCreatedAt: undefined }))).toBe(true);
    // A family only she was in: its key is locked too.
    expect(kitCouldOpenMore(letIn({ memberships: { solo: { memberId: 'm1' } }, sync: { solo: emptySync() } }))).toBe(true);
  });

  it('is not said when there is nothing to open, or nothing to open it with', () => {
    expect(kitCouldOpenMore(undefined)).toBe(false);
    expect(kitCouldOpenMore(letIn({ sync: { raos: emptySync() } }))).toBe(false);
    expect(kitCouldOpenMore(letIn({ hasKit: undefined, kitCreatedAt: undefined }))).toBe(false);
    // The kit was used: both keys are here. What is locked now waits for the family.
    expect(kitCouldOpenMore(letIn({ keyring: [key(1), key(2)] }))).toBe(false);
    // An account with its first key: locked papers wait for the family's key, which comes by itself.
    expect(kitCouldOpenMore(letIn({ keyring: [key(1)], currentVersion: 1 }))).toBe(false);
    // The person chose to make a new kit without it: nothing opens them any more, and no card says so.
    expect(kitCouldOpenMore(letIn({ olderKeyGone: true }))).toBe(false);
  });

  it('says so when a kit was used and could not open them', () => {
    expect(lockedForGood(letIn({ olderKeyGone: true }))).toBe(true);
    expect(lockedForGood(letIn())).toBe(false);
    // Started fresh: the older keys are gone, and so is everything they locked.
    expect(lockedForGood(letIn({ olderKeyGone: true, sync: { raos: emptySync() } }))).toBe(false);
  });

  it('counts an account key by key, from the first', () => {
    expect(lacksOlderKey({ keyring: [], currentVersion: 0 })).toBe(false);
    expect(lacksOlderKey({ keyring: [key(1)], currentVersion: 1 })).toBe(false);
    expect(lacksOlderKey({ keyring: [key(1), key(3)], currentVersion: 3 })).toBe(true);
    expect(lacksOlderKey({ keyring: [key(1), key(2), key(3)], currentVersion: 3 })).toBe(false);
  });

  it('knows a kit nobody has spoken for from no kit at all', () => {
    const cloud = letIn();
    noteKit(cloud, { hasKit: true, kitCreatedAt: null });
    expect([cloud.kitCreatedAt, kitThere(cloud)]).toEqual([undefined, true]);
    noteKit(cloud, { hasKit: false, kitCreatedAt: null });
    expect(kitThere(cloud)).toBe(false);
    // Saved by an older version of the app, which knew only the date.
    expect(kitThere({ ...cloud, kitCreatedAt: '2026-12-18T01:30:00Z' })).toBe(true);
  });
});
