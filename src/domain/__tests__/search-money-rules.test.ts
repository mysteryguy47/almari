import {
  afterWrongPin, canApproveRemoval, canCancelRemoval, canJoinAnotherFamily, checkRemoval, isAccountGone,
  eAadhaarPasswordGuess, eldestBirthYear, establishedYear, familyNameSuggestions, idNumbers, normaliseIdNumber,
  carryPinWait, pinWaitLeft, pinWaitRemaining, readiness, startPinWait, weakPinReason,
} from '../family-rules';
import {
  bankFromIfsc, detectNetwork, formatRupees, groupCardNumber, maskAadhaar, ordinal, shareAccountText,
} from '../money';
import { buildIndex, editDistance, searchEntries, templateEntries } from '../search';
import { CATEGORIES, TEMPLATES, getTemplate, templateForIdKind } from '../templates';
import { ID_KINDS, type BankAccount } from '../types';
import { doc, family, member, task } from './factory';

describe('search', () => {
  const entries = templateEntries(TEMPLATES);
  const top = (q: string) => searchEntries(q, entries)[0]?.id;

  it('forgives typos and Hinglish', () => {
    expect(top('pen card')).toBe('pan');
    expect(top('adhar')).toBe('aadhaar');
    expect(top('aadhar card')).toBe('aadhaar');
    expect(top('registry')).toBe('sale-deed');
    expect(top('bijli')).toBe('electricity');
    expect(searchEntries('gaadi', entries).map((h) => h.id)).toEqual(expect.arrayContaining(['rc', 'vehicle-insurance', 'puc']));
    expect(searchEntries('bima', entries).map((h) => h.id)).toEqual(expect.arrayContaining(['life-insurance', 'family-floater']));
  });

  it('understands Hindi, with or without the nukta (report L8)', () => {
    expect(top('आधार')).toBe('aadhaar');
    expect(top('पैन कार्ड')).toBe('pan');
    expect(top('बिजली बिल')).toBe('electricity');
    expect(top('वीजा')).toBe('visa');
    expect(top('वीज़ा')).toBe('visa');
    expect(top('वसीयत')).toBe('will');
    expect(top('रजिस्ट्री')).toBe('sale-deed');
    expect(searchEntries('बीमा', entries).map((h) => h.id)).toEqual(expect.arrayContaining(['life-insurance', 'vehicle-insurance']));
    expect(searchEntries('ज़मीन', entries).map((h) => h.id)).toContain('land-record');
    // A saved paper is found by its kind's Hindi name.
    const f = family({ documents: [doc('mine', { title: 'My Aadhaar', templateId: 'aadhaar', ownerId: 'ananya' })] });
    expect(searchEntries('आधार', buildIndex(f, 'ananya')).map((h) => h.id)).toContain('mine');
  });

  it('shows a repeating task once, not every finished time round (report L8)', () => {
    const f = family({
      tasks: [
        task('t1', { title: 'Link PAN with Aadhaar', repeat: 'monthly', done: true, nextTaskId: 't2' }),
        task('t2', { title: 'Link PAN with Aadhaar', repeat: 'monthly', done: true, nextTaskId: 't3' }),
        task('t3', { title: 'Link PAN with Aadhaar', repeat: 'monthly', done: true, nextTaskId: 't4' }),
        task('t4', { title: 'Link PAN with Aadhaar', repeat: 'monthly' }),
        task('gone', { title: 'Renew PAN', done: true, nextTaskId: 'deleted' }),
        task('deleted', { title: 'Renew PAN', deletedAt: 1 }),
      ],
    });
    const hits = searchEntries('pan', buildIndex(f, 'ananya')).filter((h) => h.kind === 'task').map((h) => h.id);
    expect(hits.sort()).toEqual(['gone', 't4']);
  });

  it('needs every word to match something', () => {
    expect(searchEntries('pan zebra', entries)).toEqual([]);
    expect(searchEntries('   ', entries)).toEqual([]);
  });

  it('measures edit distance with an early exit', () => {
    expect(editDistance('adhar', 'aadhaar', 2)).toBe(2);
    expect(editDistance('pan', 'pen', 1)).toBe(1);
    expect(editDistance('abc', 'xyzxyz', 1)).toBe(2);
  });

  it('finds documents by number and owner, but never someone else’s private papers', () => {
    const f = family({
      personalSharing: 'private',
      documents: [
        doc('d1', { title: "Papa's licence", templateId: 'driving-licence', ownerId: 'papa', createdBy: 'papa', number: 'DL0420110012345' }),
        doc('d2', { title: 'Car RC', templateId: 'rc', scope: 'common', number: 'DL 3C AB 1234' }),
      ],
    });
    expect(searchEntries('DL3CAB1234', buildIndex(f, 'ananya')).map((h) => h.id)).toEqual(['d2']);
    expect(searchEntries('licence', buildIndex(f, 'ananya')).filter((h) => h.kind === 'doc')).toEqual([]);
    expect(searchEntries('licence', buildIndex(f, 'papa')).map((h) => h.id)).toContain('d1');
  });
});

describe('money', () => {
  it('detects card networks from the first digits', () => {
    expect(detectNetwork('4111111111111111')).toBe('visa');
    expect(detectNetwork('5555555555554444')).toBe('mastercard');
    expect(detectNetwork('2221000000000009')).toBe('mastercard');
    expect(detectNetwork('378282246310005')).toBe('amex');
    expect(detectNetwork('6521 0000 0000 0000')).toBe('rupay');
    expect(detectNetwork('6074 0000 0000 0000')).toBe('rupay');
  });

  it('groups and masks numbers', () => {
    expect(groupCardNumber('4111111111111111')).toBe('4111 1111 1111 1111');
    expect(groupCardNumber('378282246310005')).toBe('3782 822463 10005');
    expect(maskAadhaar('2345 6789 0124')).toBe('XXXX XXXX 0124');
  });

  it('names the bank from an IFSC', () => {
    expect(bankFromIfsc('sbin0001234')).toBe('State Bank of India');
    expect(bankFromIfsc('ZZZZ0001234')).toBeUndefined();
  });

  it('shares account details without any secret', () => {
    const account: BankAccount = {
      id: 'a', bank: 'State Bank of India', type: 'savings', accountNumber: '000123456789', ifsc: 'sbin0001234',
      netbankingId: 'rajesh66', netbankingPassword: 'secret-pass', onlyMe: false, createdBy: 'papa', createdAt: 0, updatedAt: 0,
    };
    const text = shareAccountText(account, 'Rajesh Sharma');
    expect(text).toBe('Name: Rajesh Sharma\nAccount number: 000123456789\nIFSC: SBIN0001234\nBank: State Bank of India');
    expect(text).not.toMatch(/secret|rajesh66/);
  });

  it('writes rupees the Indian way', () => {
    expect(formatRupees(250000)).toBe('₹2,50,000');
    expect(formatRupees(1234567)).toBe('₹12,34,567');
    expect(formatRupees(999)).toBe('₹999');
    expect(ordinal(1)).toBe('1st');
    expect(ordinal(22)).toBe('22nd');
    expect(ordinal(13)).toBe('13th');
  });
});

describe('family rules', () => {
  it('one person can belong to at most three families', () => {
    expect(canJoinAnotherFamily({ familyIds: ['a', 'b'] })).toBe(true);
    expect(canJoinAnotherFamily({ familyIds: ['a', 'b', 'c'] })).toBe(false);
  });

  it('suggests family names from the surname', () => {
    expect(familyNameSuggestions('Ayush Khurana')).toEqual(["Khurana's", 'Khurana Parivaar', 'Khurana Family']);
    expect(familyNameSuggestions('Neha Das')).toEqual(["Das'", 'Das Parivaar', 'Das Family']);
  });

  it('the nameplate shows a year only when the family chose one, never a birth year', () => {
    const f = family();
    expect(eldestBirthYear(f)).toBe(1944);
    expect(establishedYear(f)).toBeUndefined();
    expect(establishedYear({ ...f, establishedYear: 1972 })).toBe(1972);
  });

  it('removal needs a second member; nobody removes anyone in a family of two', () => {
    const f = family();
    expect(checkRemoval(f, 'ananya', 'ananya').ok).toBe(false);
    expect(checkRemoval(f, 'ananya', 'kabir')).toEqual({ ok: true, needsApproval: false });
    expect(checkRemoval(f, 'ananya', 'papa')).toEqual({ ok: true, needsApproval: true });
    const two = family({ members: [member('a'), member('b')] });
    expect(checkRemoval(two, 'a', 'b').ok).toBe(false);
    expect(checkRemoval(two, 'a', 'b', true)).toEqual({ ok: true, needsApproval: false }); // their account is gone
    expect(checkRemoval(two, 'a', 'a', true).ok).toBe(false);
    expect(checkRemoval({ ...two, storage: 'local' }, 'a', 'b')).toEqual({ ok: true, needsApproval: false }); // nobody else is signed in to it
    const asked = family({ members: [member('a'), member('b'), member('c', { status: 'invited' })] });
    expect(checkRemoval(asked, 'a', 'c')).toEqual({ ok: true, needsApproval: false }); // never joined
  });

  it('knows an account that is gone from one that is only not known yet', () => {
    const papa = member('papa');
    expect(isAccountGone(papa, { ananya: 'user-a' })).toBe(true);
    expect(isAccountGone(papa, { ananya: 'user-a', papa: 'user-p' })).toBe(false);
    expect(isAccountGone(papa, {})).toBe(false); // the list has not come yet
    expect(isAccountGone(papa, undefined)).toBe(false); // kept on this phone only
    expect(isAccountGone({ ...papa, status: 'invited' }, { ananya: 'user-a' })).toBe(false);
    expect(isAccountGone({ ...papa, kind: 'profile' }, { ananya: 'user-a' })).toBe(false);
  });

  it('approval must come from a third member', () => {
    const f = family({ removalRequests: [{ memberId: 'papa', requestedBy: 'ananya', at: 0 }] });
    expect(canApproveRemoval(f, 'ananya', 'papa')).toBe(false);
    expect(canApproveRemoval(f, 'papa', 'papa')).toBe(false);
    expect(canApproveRemoval(f, 'mummy', 'papa')).toBe(true);
    expect(canApproveRemoval(f, 'kabir', 'papa')).toBe(false); // profile-only members cannot approve
  });

  it('anyone but the person being removed may cancel the request', () => {
    const f = family({ removalRequests: [{ memberId: 'papa', requestedBy: 'ananya', at: 0 }] });
    expect(canCancelRemoval(f, 'ananya', 'papa')).toBe(true);
    expect(canCancelRemoval(f, 'mummy', 'papa')).toBe(true);
    expect(canCancelRemoval(f, 'papa', 'papa')).toBe(false);
    expect(canCancelRemoval(f, 'kabir', 'papa')).toBe(false); // a profile has no say
    expect(canCancelRemoval(f, 'mummy', 'ananya')).toBe(false); // nobody asked to remove Ananya
  });

  it('wrong PINs: four free tries, then 30 seconds, 5 minutes and an hour each', () => {
    const t = 1_000_000;
    let failures = 0;
    let waitUntil = 0;
    for (let i = 0; i < 4; i++) ({ failures, waitUntil } = afterWrongPin(failures, t));
    expect(failures).toBe(4);
    expect(waitUntil).toBe(0);
    ({ failures, waitUntil } = afterWrongPin(failures, t));
    expect(waitUntil).toBe(t + 30_000);
    ({ failures, waitUntil } = afterWrongPin(failures, t));
    expect(waitUntil).toBe(t + 5 * 60_000);
    ({ failures, waitUntil } = afterWrongPin(failures, t));
    expect(waitUntil).toBe(t + 60 * 60_000);
    ({ failures, waitUntil } = afterWrongPin(failures, t));
    expect(failures).toBe(8);
    expect(waitUntil).toBe(t + 60 * 60_000);
  });

  it('refuses PINs that are easy to guess', () => {
    for (const pin of ['1111', '1234', '7890', '9876', '3210', '1212', '1122', '1221', '2580', '0852', '1990', '2008', '6969', '1004']) {
      expect([pin, weakPinReason(pin)]).toEqual([pin, expect.any(String)]);
    }
    const meera = { dob: '1990-08-15', phone: '+91 98765 41739' };
    for (const pin of ['1508', '0815', '0890', '1590', '1739']) expect([pin, weakPinReason(pin, [meera])]).toEqual([pin, expect.any(String)]);
    for (const pin of ['4826', '7351', '0619', '5082']) expect([pin, weakPinReason(pin, [meera])]).toEqual([pin, undefined]);
    expect(weakPinReason('12a4')).toBe('Use 4 digits');
  });

  it('a PIN wait never runs longer than its own length, even if the clock is set back', () => {
    expect(pinWaitLeft(5, 1_030_000, 1_000_000)).toBe(30_000);
    expect(pinWaitLeft(5, 1_030_000, 1_031_000)).toBe(0);
    expect(pinWaitLeft(5, 1_030_000, 0)).toBe(30_000); // clock moved back a long way
    expect(pinWaitLeft(4, undefined, 0)).toBe(0);
  });

  it('re-test N10: a wait on a steady clock counts only the time that clock saw pass', () => {
    const wait = startPinWait(5, { clock: 'boot', now: 1_000 });
    expect(wait).toEqual({ left: 30_000, at: 1_000, clock: 'boot' });
    expect(startPinWait(4, { clock: 'boot', now: 1_000 })).toBeUndefined();
    expect(pinWaitRemaining(5, wait, { clock: 'boot', now: 11_000 })).toBe(20_000);
    expect(pinWaitRemaining(5, wait, { clock: 'boot', now: 31_000 })).toBe(0);
    // The boot clock went back: the phone restarted, and at least the time since then passed.
    expect(pinWaitRemaining(5, wait, { clock: 'boot', now: 400 })).toBe(29_600);
    // Another page's clock: nothing has passed yet. The ordinary clock set back: nothing either.
    expect(pinWaitRemaining(5, wait, { clock: 'page:2', now: 999_999 })).toBe(30_000);
    expect(pinWaitRemaining(5, { left: 30_000, at: 5_000, clock: 'wall' }, { clock: 'wall', now: 1_000 })).toBe(30_000);
    // Never longer than the wait's own length; carried to a new clock from what is left.
    expect(pinWaitRemaining(5, { left: 9_999_999, at: 0, clock: 'boot' }, { clock: 'boot', now: 0 })).toBe(30_000);
    expect(carryPinWait(5, wait, { clock: 'page:2', now: 7 })).toEqual({ left: 30_000, at: 7, clock: 'page:2' });
    expect(carryPinWait(5, wait, { clock: 'boot', now: 40_000 })).toBeUndefined();
  });

  it('guesses the e-Aadhaar password from the profile', () => {
    expect(eAadhaarPasswordGuess('Rajesh Kumar Sharma', '1966-05-02')).toEqual({ guess: 'RAJE1966', certain: true });
    expect(eAadhaarPasswordGuess('Om', '1990')).toEqual({ guess: 'OM1990', certain: false });
    expect(eAadhaarPasswordGuess('Rajesh', undefined)).toBeNull();
  });

  it('keeps profile numbers in one canonical form', () => {
    expect(normaliseIdNumber('aadhaar', '234567890124')).toBe('2345 6789 0124');
    expect(normaliseIdNumber('pan', 'abcpe 1234f')).toBe('ABCPE1234F');
  });

  it('finds a person’s numbers on their private papers too, for those who can see them (23 Dec 2026)', () => {
    // Your own page said "Not saved yet: PAN" right above your PAN card; the ID sheet left it out.
    const papers = [
      doc('pan', { templateId: 'pan', ownerId: 'papa', createdBy: 'papa', number: 'ABCPE1234F' }),
      doc('voter', { templateId: 'voter-id', ownerId: 'nani', createdBy: 'papa', number: 'ABC1234567' }),
      doc('dl', { templateId: 'driving-licence', ownerId: 'papa', createdBy: 'papa', number: 'DL0420110012345', deletedAt: 1 }),
    ];
    const people = [member('papa', { ids: { aadhaar: '2345 6789 0124' } }), member('mummy'), member('nani', { status: 'invited' })];
    const f = family({ personalSharing: 'private', members: people, documents: papers });
    const [papa, , nani] = people;
    expect(idNumbers(f, 'papa', papa)).toEqual({ aadhaar: { value: '2345 6789 0124', onlyYou: false }, pan: { value: 'ABCPE1234F', onlyYou: true } });
    expect(idNumbers(f, 'mummy', papa)).toEqual({ aadhaar: { value: '2345 6789 0124', onlyYou: false } });
    // Kept by the family until she joins; hers alone after.
    expect(idNumbers(f, 'mummy', nani)).toEqual({ voter: { value: 'ABC1234567', onlyYou: false } });
    const joined = { ...f, members: [papa, people[1], { ...nani, status: 'active' as const }] };
    expect(idNumbers(joined, 'mummy', nani)).toEqual({});
    expect(idNumbers(joined, 'nani', nani)).toEqual({ voter: { value: 'ABC1234567', onlyYou: true } });
  });

  it('readiness counts the essentials and hides what the viewer cannot see', () => {
    const f = family({
      personalSharing: 'private',
      documents: [doc('a1', { templateId: 'aadhaar', ownerId: 'ananya', createdBy: 'ananya' })],
    });
    const r = readiness(f, 'ananya');
    // Visible: Ananya (5 essentials), Kabir aged 12 (2), family health (1). Papa and Mummy are private.
    expect(r.total).toBe(8);
    expect(r.done).toBe(1);
    expect(r.items.filter((i) => i.hidden).length).toBe(10);
  });
});

describe('the catalogue', () => {
  it('has about 120 templates with unique ids in 16 categories', () => {
    const ids = TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(115);
    expect(CATEGORIES).toHaveLength(16);
    for (const c of CATEGORIES) expect(TEMPLATES.some((t) => t.category === c.id)).toBe(true);
  });

  it('has exactly one template for each profile number', () => {
    for (const kind of ID_KINDS) {
      expect(TEMPLATES.filter((t) => t.profileId === kind)).toHaveLength(1);
      expect(templateForIdKind(kind).profileId).toBe(kind);
    }
  });

  it('falls back to Something else for unknown ids', () => {
    expect(getTemplate('nope').id).toBe('custom');
  });
});

describe('numbers in lists', () => {
  it('never shows a full Aadhaar number in a list', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { listNumber } = require('../money') as typeof import('../money');
    expect(listNumber('aadhaar', '2345 6789 0124')).toBe('XXXX XXXX 0124');
    expect(listNumber('pan', 'ABCPE1234F')).toBe('ABCPE1234F');
    expect(listNumber('pan', undefined)).toBeUndefined();
  });
});
