import { knownNumber, refill, sameWords } from '../filled-in';
import { getTemplate } from '../templates';
import type { BankAccount, Vehicle } from '../types';

import { family, member } from './factory';

describe('refill', () => {
  it('fills an empty field', () => {
    expect(refill('', '', 'DL 3C AB 1234')).toBe('DL 3C AB 1234');
    expect(refill('  ', undefined, 'DL 3C AB 1234')).toBe('DL 3C AB 1234');
  });

  it('replaces what the form had filled in, or takes it back', () => {
    expect(refill('DL 3C AB 1234', 'DL 3C AB 1234', 'DL 8S CD 5678')).toBe('DL 8S CD 5678');
    expect(refill('dl3cab1234', 'DL 3C AB 1234', 'DL 8S CD 5678')).toBe('DL 8S CD 5678');
    expect(refill('Andheri', 'Andheri', undefined)).toBe('');
  });

  it('leaves what was typed', () => {
    expect(refill('My own words', 'Andheri', 'Karol Bagh')).toBe('My own words');
    expect(refill('My own words', undefined, 'Karol Bagh')).toBe('My own words');
    expect(refill('My own words', 'Andheri', undefined)).toBe('My own words');
  });
});

it('spaces and capitals make no other number', () => {
  expect(sameWords('ABCPE 1234F', 'abcpe1234f')).toBe(true);
  expect(sameWords(undefined, ' ')).toBe(true);
  expect(sameWords('1234', '12345')).toBe(false);
});

describe('knownNumber', () => {
  const account = (id: string, accountNumber: string, extra: Partial<BankAccount> = {}): BankAccount =>
    ({ id, ownerId: 'papa', bank: 'HDFC Bank', type: 'savings', accountNumber, onlyMe: false, createdBy: 'papa', createdAt: 0, updatedAt: 0, ...extra }) as BankAccount;
  const vehicle = (id: string, number?: string): Vehicle => ({ id, name: id, kind: 'car', number, createdBy: 'papa', createdAt: 0, updatedAt: 0 }) as Vehicle;
  const f = family({
    members: [member('papa', { ids: { pan: 'ABCPE1234F', voter: 'ABC1234567' } }), member('mummy')],
    bankAccounts: [account('a1', '123456789012'), account('a2', '987654321098'), account('gone', '5550001112', { deletedAt: 1 })],
    vehicles: [vehicle('alto', 'DL3CAB1234'), vehicle('scooty', 'DL8SCD5678'), vehicle('cycle')],
  });
  const of = (id: string) => getTemplate(id);

  it('is the person’s own for a PAN card, a voter ID…', () => {
    expect(knownNumber(f, { template: of('pan'), ownerId: 'papa' })).toBe('ABCPE1234F');
    expect(knownNumber(f, { template: of('voter-id'), ownerId: 'papa' })).toBe('ABC1234567');
    expect(knownNumber(f, { template: of('driving-licence'), ownerId: 'papa' })).toBe('');
    expect(knownNumber(f, { template: of('pan'), ownerId: 'mummy' })).toBe('');
    expect(knownNumber(f, { template: of('pan') })).toBe('');
  });

  it('is the account’s for a cheque or a passbook', () => {
    expect(knownNumber(f, { template: of('cancelled-cheque'), ownerId: 'papa', accountId: 'a1' })).toBe('123456789012');
    expect(knownNumber(f, { template: of('passbook'), ownerId: 'papa', accountId: 'a2' })).toBe('987654321098');
    expect(knownNumber(f, { template: of('cancelled-cheque'), ownerId: 'papa', accountId: 'gone' })).toBe('');
    expect(knownNumber(f, { template: of('cancelled-cheque'), ownerId: 'papa' })).toBe('');
  });

  it('is the plate for an RC, and for no other paper of the vehicle', () => {
    expect(knownNumber(f, { template: of('rc'), vehicleId: 'alto' })).toBe('DL 3C AB 1234');
    expect(knownNumber(f, { template: of('rc'), vehicleId: 'scooty' })).toBe('DL 8S CD 5678');
    expect(knownNumber(f, { template: of('rc'), vehicleId: 'cycle' })).toBe('');
    expect(knownNumber(f, { template: of('puc'), vehicleId: 'alto' })).toBe('');
  });

  it('is nothing for a paper without a number, or before its kind is picked', () => {
    expect(knownNumber(f, { template: of('rent-agreement'), ownerId: 'papa', accountId: 'a1', vehicleId: 'alto' })).toBe('');
    expect(knownNumber(f, { ownerId: 'papa', accountId: 'a1', vehicleId: 'alto' })).toBe('');
  });
});
