/**
 * What this device knows of the account's Recovery Kit, and when only the kit can help.
 *
 * Someone who lost their phone can be let back in by their family. That gives the account a new key,
 * and the older one is then in the Recovery Kit alone. Found 23 Dec 2026: once the line that said so
 * had gone from the screen, nothing told them that their Only me papers from before were locked, and
 * "Make a new kit" cancelled the one thing that could open them without a word.
 */
import type { CloudState } from './types';

/** The kit as the server knows it. */
export interface KitState {
  /** There is one: its words open the account. */
  hasKit: boolean;
  /** Since when the person has it on paper; null while nobody has said so. */
  kitCreatedAt: string | null;
}

export function noteKit(cloud: CloudState, kit: KitState): void {
  cloud.hasKit = kit.hasKit || undefined;
  cloud.kitCreatedAt = kit.kitCreatedAt ?? undefined;
}

/** There is a kit whose words can be typed in, whether or not anyone has said they have it on paper. */
export function kitThere(cloud: CloudState | undefined): boolean {
  return !!cloud && (!!cloud.hasKit || !!cloud.kitCreatedAt);
}

/** This device does not hold every key the account has had: versions are counted from 1. */
export function lacksOlderKey(cloud: Pick<CloudState, 'keyring' | 'currentVersion'>): boolean {
  const held = new Set(cloud.keyring.map((k) => k.version));
  for (let v = 1; v < cloud.currentVersion; v++) if (!held.has(v)) return true;
  return false;
}

function somethingLocked(cloud: CloudState): boolean {
  return Object.keys(cloud.memberships).some(
    (id) => !Object.keys(cloud.familyKeys[id] ?? {}).length || Object.keys(cloud.sync[id]?.locked ?? {}).length > 0,
  );
}

/** Papers of this person are locked here, and the kit they have may open them: a new kit would cancel it. */
export function kitCouldOpenMore(cloud: CloudState | undefined): boolean {
  return !!cloud && !cloud.olderKeyGone && kitThere(cloud) && lacksOlderKey(cloud) && somethingLocked(cloud);
}

/** Papers are locked here with a key that no kit holds. */
export function lockedForGood(cloud: CloudState | undefined): boolean {
  return !!cloud?.olderKeyGone && somethingLocked(cloud);
}
