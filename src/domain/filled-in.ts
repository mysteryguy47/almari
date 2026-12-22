/**
 * What a form fills in by itself: the number plate of the vehicle an RC is filed under, a PAN from
 * the profile, the branch of an IFSC. Such a value belongs to what it came from and goes with it;
 * what a person typed stays, whatever changes around it.
 *
 * Before 23 Dec 2026 each form filled a field only while it was empty, so whatever came first
 * stayed: an RC moved to the second vehicle kept the first one's plate, a cheque of the second
 * account the first one's number, a corrected IFSC the branch of the mistyped one.
 */
import { findMember } from './access';
import type { Template } from './templates';
import type { Family, ID } from './types';
import { findVehicle, formatPlate } from './vehicles';

const plain = (text: string | undefined) => (text ?? '').replace(/\s+/g, '').toUpperCase();

/** The same number or name, however it is spaced or in capitals: "DL3CAB1234" and "DL 3C AB 1234". */
export const sameWords = (a: string | undefined, b: string | undefined) => plain(a) === plain(b);

/** What a field holds once its source changes: the new value while it is empty or still what the form had filled in, otherwise what was typed. */
export function refill(current: string, filledBefore: string | undefined, now: string | undefined): string {
  return !plain(current) || sameWords(current, filledBefore) ? now ?? '' : current;
}

/** What a paper's number can come from. A new paper's owner counts; one saved before keeps its own number when it is moved to someone else. */
export interface NumberSource {
  template?: Template;
  ownerId?: ID;
  accountId?: ID;
  vehicleId?: ID;
}

/** The number already known for a paper: the account's for a cheque, the number plate for an RC, the person's own from their profile (PAN, Aadhaar). */
export function knownNumber(family: Family, { template, ownerId, accountId, vehicleId }: NumberSource): string {
  if (!template?.number) return '';
  if (template.perAccount) return family.bankAccounts.find((a) => a.id === accountId && !a.deletedAt)?.accountNumber ?? '';
  if (template.number.kind === 'vehicle') return formatPlate(findVehicle(family, vehicleId)?.number);
  return (template.profileId && ownerId ? findMember(family, ownerId)?.ids[template.profileId] : undefined) ?? '';
}
