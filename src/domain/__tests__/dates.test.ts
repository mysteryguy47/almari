import {
  addDays, addMonths, ageFrom, ageWords, daysSince, daysUntil, dueTimeToday, formatDate, formatDateTime, formatMoment, nextRepeatDue, nowLocalISO, parseISODate, readDateBoxes, relativeDays, rollPickedDate,
} from '../dates';
import { NOW } from './factory';

describe('dates', () => {
  it('parses ISO dates and rejects impossible ones', () => {
    expect(parseISODate('2026-02-29')).toBeNull();
    expect(parseISODate('2028-02-29')).toEqual({ y: 2028, m: 2, d: 29 });
    expect(parseISODate('1944')).toBeNull();
    expect(parseISODate('2026-11-14T18:00')).toEqual({ y: 2026, m: 11, d: 14 });
  });

  it('computes age in completed years', () => {
    expect(ageFrom('1966-05-02', NOW)).toEqual({ years: 60, approximate: false });
    expect(ageFrom('2000-11-11', NOW)).toEqual({ years: 25, approximate: false }); // birthday tomorrow
    expect(ageFrom('2000-11-10', NOW)).toEqual({ years: 26, approximate: false }); // birthday today
  });

  it('allows year-only birth dates, marked approximate', () => {
    expect(ageFrom('1944', NOW)).toEqual({ years: 82, approximate: true });
    expect(formatDate('1944')).toBe('1944 (approx.)');
  });

  it('adds months, clamping to short months and leap years', () => {
    expect(addMonths({ y: 2027, m: 1, d: 31 }, 1)).toEqual({ y: 2027, m: 2, d: 28 });
    expect(addMonths({ y: 2028, m: 1, d: 31 }, 1)).toEqual({ y: 2028, m: 2, d: 29 });
    expect(addMonths({ y: 2026, m: 11, d: 10 }, -9)).toEqual({ y: 2026, m: 2, d: 10 });
    expect(addDays({ y: 2026, m: 12, d: 31 }, 1)).toEqual({ y: 2027, m: 1, d: 1 });
  });

  it('counts days until a date', () => {
    expect(daysUntil('2026-11-10', NOW)).toBe(0);
    expect(daysUntil('2026-11-22', NOW)).toBe(12);
    expect(daysUntil('2026-11-07', NOW)).toBe(-3);
    expect(daysUntil(undefined, NOW)).toBeNull();
  });

  it('says the day a moment fell on by this phone, not by London (23 Dec 2026)', () => {
    // Half past midnight and five in the morning are still the day before in London, for a phone in India.
    expect(formatMoment(new Date(2026, 11, 23, 0, 30).getTime())).toBe('23 Dec 2026');
    expect(formatMoment(new Date(2026, 11, 23, 5, 0).getTime())).toBe('23 Dec 2026');
    expect(formatMoment(new Date(2026, 11, 23, 23, 59).getTime())).toBe('23 Dec 2026');
  });

  it('counts days ago by the calendar, not in blocks of 24 hours', () => {
    const now = new Date(2026, 11, 23, 3, 25);
    const ago = (d: number, h: number) => relativeDays(-daysSince(new Date(2026, 11, d, h).getTime(), now));
    expect(ago(23, 0)).toBe('today');
    expect(ago(22, 23)).toBe('yesterday');
    expect(ago(22, 1)).toBe('yesterday');
    expect(ago(21, 23)).toBe('2 days ago');
  });

  it('puts an age in words, from a newborn to a grandmother', () => {
    const exact = (years: number) => ({ years, approximate: false });
    expect([0, 1, 2, 82].map((y) => ageWords(exact(y)))).toEqual(['under 1 year', '1 year', '2 years', '82 years']);
    expect([0, 1, 2].map((y) => ageWords(exact(y), { short: true }))).toEqual(['under 1 yr', '1 yr', '2 yrs']);
    expect(ageWords({ years: 82, approximate: true }, { mark: ' (approx.)' })).toBe('82 (approx.) years');
    expect(ageWords({ years: 82, approximate: true }, { short: true, mark: '+' })).toBe('82+ yrs');
  });

  it('formats for people', () => {
    expect(formatDate('2026-11-10')).toBe('10 Nov 2026');
    const nov = new Date(2026, 10, 1);
    expect(formatDateTime('2026-11-14T18:00', nov)).toBe('Sat 14 Nov, 6:00 pm');
    expect(formatDateTime('2026-11-16T00:30', nov)).toBe('Mon 16 Nov, 12:30 am');
    // Another year says so (report M2: "Due Sun 15 Feb" was ten months ago).
    expect(formatDateTime('2027-02-15T18:00', nov)).toBe('Mon 15 Feb 2027, 6:00 pm');
    expect(formatDateTime('2026-02-15T18:00', new Date(2027, 0, 1))).toBe('Sun 15 Feb 2026, 6:00 pm');
    expect(relativeDays(0)).toBe('today');
    expect(relativeDays(12)).toBe('in 12 days');
    expect(relativeDays(-3)).toBe('3 days ago');
  });

  it('never picks a due time today that has already gone', () => {
    const at = (h: number, m: number) => new Date(2026, 10, 28, h, m);
    expect(nowLocalISO(at(9, 5))).toBe('2026-11-28T09:05');
    // 6 pm is still ahead in the morning; at 10:19 pm the next full hour is 11 pm; after 11 pm, 11:59 pm.
    expect(dueTimeToday('18:00', at(9, 5))).toBe('18:00');
    expect(dueTimeToday('18:00', at(18, 0))).toBe('19:00');
    expect(dueTimeToday('18:00', at(22, 19))).toBe('23:00');
    expect(dueTimeToday('18:00', at(23, 40))).toBe('23:59');
  });

  it('reads date boxes, and says why a date is not one', () => {
    const now = new Date(2026, 10, 28);
    const dob = { allowYearOnly: true, past: true, now };
    expect(readDateBoxes('', '', '', dob)).toEqual({});
    expect(readDateBoxes('15', '08', '1990', dob)).toEqual({ value: '1990-08-15' });
    expect(readDateBoxes('', '', '1956', dob)).toEqual({ value: '1956' });
    expect(readDateBoxes('15', '', '', dob)).toEqual({ partial: true });
    // Seen on a tester: 31 Feb 2030 was dropped without a word.
    expect(readDateBoxes('31', '02', '2030', dob).problem).toBe('There is no 31 Feb in 2030');
    expect(readDateBoxes('29', '02', '2027', dob).problem).toBe('There is no 29 Feb in 2027');
    expect(readDateBoxes('29', '02', '2028', { now })).toEqual({ value: '2028-02-29' });
    expect(readDateBoxes('10', '13', '1990', dob).problem).toBe('The month goes from 1 to 12');
    // Seen on a tester: a child "born 15 Aug 2030".
    expect(readDateBoxes('15', '08', '2030', dob).problem).toBe('15 Aug 2030 is still to come');
    expect(readDateBoxes('', '', '2030', dob).problem).toBe('2030 is still to come');
    expect(readDateBoxes('28', '11', '2026', dob)).toEqual({ value: '2026-11-28' });
    // An expiry date may be years ahead.
    expect(readDateBoxes('15', '08', '2030', { now })).toEqual({ value: '2030-08-15' });
  });

  it('brings a repeating task round again, after now', () => {
    const now = new Date(2026, 11, 3, 19, 0);
    expect(nextRepeatDue('2026-12-04T18:00', 'monthly', now)).toBe('2027-01-04T18:00');
    expect(nextRepeatDue('2026-08-31T10:00', 'half-yearly', now)).toBe('2027-02-28T10:00');
    expect(nextRepeatDue('2026-01-12T12:00', 'yearly', now)).toBe('2027-01-12T12:00');
    // Done months late: skips ahead to the first one still to come.
    expect(nextRepeatDue('2026-06-15T09:00', 'monthly', now)).toBe('2026-12-15T09:00');
    expect(nextRepeatDue('2026-12-04T18:00', 'none', now)).toBeUndefined();
    expect(nextRepeatDue(undefined, 'monthly', now)).toBeUndefined();
  });

  it('a month already gone, picked on the wheel, means next year (report M2)', () => {
    const dec14 = { y: 2026, m: 12, d: 14 };
    expect(rollPickedDate('2026-02-15', '2026-12-15', dec14)).toBe('2027-02-15');
    expect(rollPickedDate('2026-02-31', '2026-12-31', dec14)).toBe('2026-02-31'); // not a date: left alone
    expect(rollPickedDate('2026-02-28', '2026-12-31', dec14)).toBe('2027-02-28');
    // This month, a later month, or another year picked on purpose: as picked.
    expect(rollPickedDate('2026-12-10', '2026-11-10', dec14)).toBe('2026-12-10');
    expect(rollPickedDate('2027-03-01', '2027-12-01', dec14)).toBe('2027-03-01');
    expect(rollPickedDate('2026-03-01', '2027-03-01', dec14)).toBe('2026-03-01'); // the year wheel, not the month
    expect(rollPickedDate('2026-12-09', '2026-12-14', dec14)).toBe('2026-12-09'); // the day wheel: warned, not moved
    // Leap day, rolled into a year without one.
    expect(rollPickedDate('2028-02-29', '2028-12-29', { y: 2028, m: 12, d: 1 })).toBe('2029-02-28');
  });

  it('a repeat keeps its day: the 31st goes to 28 Feb and back to 31 Mar (report M3)', () => {
    const jan = new Date(2027, 0, 31, 12);
    const feb = nextRepeatDue('2027-01-31T10:00', 'monthly', jan, 31);
    expect(feb).toBe('2027-02-28T10:00');
    expect(nextRepeatDue(feb, 'monthly', new Date(2027, 1, 28, 12), 31)).toBe('2027-03-31T10:00');
    expect(nextRepeatDue('2027-03-31T10:00', 'monthly', new Date(2027, 2, 31, 12), 31)).toBe('2027-04-30T10:00');
    expect(nextRepeatDue('2027-04-30T10:00', 'monthly', new Date(2027, 3, 30, 12), 31)).toBe('2027-05-31T10:00');
    // Leap years: the 29th of February only when there is one.
    expect(nextRepeatDue('2027-01-30T10:00', 'monthly', jan, 30)).toBe('2027-02-28T10:00');
    expect(nextRepeatDue('2028-01-30T10:00', 'monthly', new Date(2028, 0, 30, 12), 30)).toBe('2028-02-29T10:00');
    // A repeat day earlier than the date (the task was moved by hand) is ignored, and nonsense too.
    expect(nextRepeatDue('2027-01-20T10:00', 'monthly', jan, 5)).toBe('2027-02-20T10:00');
    expect(nextRepeatDue('2027-01-20T10:00', 'monthly', jan, 40)).toBe('2027-02-20T10:00');
  });
});
