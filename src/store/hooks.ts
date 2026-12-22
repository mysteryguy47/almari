/**
 * Hooks that read the current family. Selectors return stored objects (stable
 * references), never fresh arrays, so screens re-render only on real changes.
 */
import { useMemo } from 'react';

import { findMember } from '@/domain/access';
import type { Account, Family, ID, Member } from '@/domain/types';

import { useApp, viewerIdOf } from './app-store';
import { useUi } from './ui-store';

export function useFamily(): Family | undefined {
  return useApp((s) => (s.session.familyId ? s.families[s.session.familyId] : undefined));
}

export function useViewerId(): ID | undefined {
  return useApp(viewerIdOf);
}

/** The signed-in person, or undefined when signed out. */
export function useAccount(): Account | undefined {
  const cloud = useApp((s) => s.cloud);
  return useMemo(
    () =>
      cloud
        ? { id: cloud.userId, email: cloud.email, name: cloud.name, google: cloud.google, hasPassword: cloud.hasPassword, familyIds: Object.keys(cloud.memberships) }
        : undefined,
    [cloud],
  );
}

/**
 * The families on this device the person can open and switch between: their account's, and any
 * kept on this phone only (re-test N7: the switcher listed only account families, so a phone-only
 * person with two families saw none). Never the sample family.
 */
export function useMyFamilies(): Family[] {
  const cloud = useApp((s) => s.cloud);
  const families = useApp((s) => s.families);
  return useMemo(() => {
    // Not one this person is leaving: their papers are on their way out of it.
    const ids = Object.keys(cloud?.memberships ?? {}).filter((id) => !cloud?.leaving?.includes(id));
    const fromAccount = ids.map((id) => families[id]).filter((f): f is Family => !!f && !f.isSample);
    const local = Object.values(families).filter((f) => f.storage === 'local' && !f.isSample && !ids.includes(f.id));
    return [...fromAccount, ...local];
  }, [cloud, families]);
}

/** This device holds the account's current key, so it can open and sync the family. */
export function useDeviceReady(): boolean {
  return useApp((s) => !!s.cloud && s.cloud.currentVersion > 0 && s.cloud.keyring.some((k) => k.version === s.cloud?.currentVersion));
}

export interface Ctx {
  family: Family;
  viewerId: ID;
  viewer: Member;
}

/** The open family and who is looking, or undefined when there is none (screens then redirect home). */
export function useCtx(): Ctx | undefined {
  const family = useFamily();
  const viewerId = useViewerId();
  const viewer = family && viewerId ? findMember(family, viewerId) : undefined;
  if (!family || !viewerId || !viewer) return undefined;
  return { family, viewerId, viewer };
}

/** This device has a family of its own (not only the sample). */
export function useHasRealFamily(): boolean {
  return useApp((s) => Object.values(s.families).some((f) => !f.isSample));
}

/** Whether the PIN screen is covering the app right now. */
export function useAppLockShowing(): boolean {
  const pinSet = useApp((s) => !!s.device.pinHash);
  const hasReal = useHasRealFamily();
  const locked = useUi((s) => s.locked);
  return pinSet && hasReal && locked;
}
