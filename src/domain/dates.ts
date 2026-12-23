/**
 * Small, dependency-free date helpers. All calendar maths happens on plain
 * year/month/day numbers through Date.UTC, so results never depend on the
 * phone's time zone or daylight saving.
 */

export interface YMD {
  y: number;
  m: number; // 1-12
  d: number; // 1-31
}

const DAY_MS = 86_400_000;

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/** Parses "2026-11-10" (or "2026-11-10T18:00"). Returns null for anything else, including year-only. */
export function parseISODate(value: string | undefined | null): YMD | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export function toISODate({ y, m, d }: YMD): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function ymdFromDate(date: Date): YMD {
  return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
}

export function todayISO(now: Date = new Date()): string {
  return toISODate(ymdFromDate(now));
}

/**
 * Reads the day / month / year boxes of a date field. Gives the date when it
 * is complete and real, or why not: still being typed ("partial"), a day the
 * month does not have (31 Feb), or, for a date that cannot be ahead (a birth
 * date), one still to come.
 */
export function readDateBoxes(
  d: string,
  m: string,
  y: string,
  { allowYearOnly = false, past = false, now = new Date() }: { allowYearOnly?: boolean; past?: boolean; now?: Date } = {},
): { value?: string; problem?: string; partial?: boolean } {
  if (!d && !m && !y) return {};
  const today = ymdFromDate(now);
  const year = Number(y);
  if (y.length === 4 && !d && !m && allowYearOnly) {
    return past && year > today.y ? { problem: `${year} is still to come` } : { value: y };
  }
  if (!d || !m || y.length !== 4) return { partial: true };
  const month = Number(m);
  const day = Number(d);
  if (month < 1 || month > 12) return { problem: 'The month goes from 1 to 12' };
  if (day < 1 || day > daysInMonth(year, month)) return { problem: `There is no ${day} ${MONTHS[month - 1]} in ${year}` };
  const iso = toISODate({ y: year, m: month, d: day });
  if (past && iso > toISODate(today)) return { problem: `${formatDate(iso)} is still to come` };
  return { value: iso };
}

/** The local time now as "YYYY-MM-DDTHH:mm", the form task due times are kept in. */
export function nowLocalISO(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${todayISO(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * A due time for today that has not passed yet: `preferred` (like "18:00")
 * while it is still ahead, otherwise the next full hour, or 11:59 pm late at night.
 */
export function dueTimeToday(preferred: string, now: Date = new Date()): string {
  if (`${todayISO(now)}T${preferred}` > nowLocalISO(now)) return preferred;
  const next = now.getHours() + 1;
  return next <= 23 ? `${String(next).padStart(2, '0')}:00` : '23:59';
}

function utc({ y, m, d }: YMD): number {
  return Date.UTC(y, m - 1, d);
}

/** Whole days from a to b (positive when b is later). */
export function daysBetween(a: YMD, b: YMD): number {
  return Math.round((utc(b) - utc(a)) / DAY_MS);
}

export function addDays(date: YMD, days: number): YMD {
  const t = new Date(utc(date) + days * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Adds months, clamping to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: YMD, months: number): YMD {
  const index = date.y * 12 + (date.m - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return { y, m, d: Math.min(date.d, daysInMonth(y, m)) };
}

/**
 * When a repeating task comes round again: its due date moved on by the
 * repeat (1, 6 or 12 months), at the same time of day, and moved on again
 * until it lies ahead of now. The day of the month is the task's repeat day
 * (its first due date's day), clamped only within a short month: the 31st
 * goes 28 Feb, then back to 31 Mar. A task with no repeat or no date does
 * not come round.
 */
export function nextRepeatDue(
  dueAt: string | undefined, repeat: 'none' | 'monthly' | 'half-yearly' | 'yearly', now: Date = new Date(), repeatDay?: number,
): string | undefined {
  const months = repeat === 'monthly' ? 1 : repeat === 'half-yearly' ? 6 : repeat === 'yearly' ? 12 : 0;
  const due = parseISODate(dueAt);
  if (!months || !due || !dueAt) return undefined;
  const day = { ...due, d: repeatDay && repeatDay >= due.d && repeatDay <= 31 ? repeatDay : due.d };
  const time = dueAt.slice(10); // "T18:00", or "" for a date alone
  const nowISO = nowLocalISO(now);
  let step = 1;
  let next = `${toISODate(addMonths(day, months))}${time}`;
  while (next <= nowISO && step < 1200) {
    step += 1;
    next = `${toISODate(addMonths(day, months * step))}${time}`;
  }
  return next;
}

/** Days from today until an ISO date; null when the date is missing or invalid. */
export function daysUntil(iso: string | undefined, now: Date = new Date()): number | null {
  const target = parseISODate(iso);
  if (!target) return null;
  return daysBetween(ymdFromDate(now), target);
}

/** A date of birth may be a full date or a year only ("1944"). */
export function parseDob(dob: string | undefined): { ymd?: YMD; year?: number; approximate: boolean } | null {
  if (!dob) return null;
  const full = parseISODate(dob);
  if (full) return { ymd: full, year: full.y, approximate: false };
  if (/^\d{4}$/.test(dob.trim())) return { year: Number(dob.trim()), approximate: true };
  return null;
}

/** Age in completed years. Year-only birth dates give an approximate age. */
export function ageFrom(dob: string | undefined, now: Date = new Date()): { years: number; approximate: boolean } | null {
  const parsed = parseDob(dob);
  if (!parsed) return null;
  const today = ymdFromDate(now);
  if (parsed.ymd) {
    let years = today.y - parsed.ymd.y;
    if (today.m < parsed.ymd.m || (today.m === parsed.ymd.m && today.d < parsed.ymd.d)) years -= 1;
    return years >= 0 ? { years, approximate: false } : null;
  }
  const years = today.y - (parsed.year as number);
  return years >= 0 ? { years, approximate: true } : null;
}

/** An age in words: "82 years", "1 year", "under 1 year"; `short` gives "82 yrs". `mark` follows the number when only the birth year is known. */
export function ageWords({ years, approximate }: { years: number; approximate: boolean }, { short = false, mark = '' }: { short?: boolean; mark?: string } = {}): string {
  const unit = `${short ? 'yr' : 'year'}${years > 1 ? 's' : ''}`;
  return years < 1 ? `under 1 ${unit}` : `${years}${approximate ? mark : ''} ${unit}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "10 Nov 2026"; "1944 (approx.)" for year-only values. */
export function formatDate(iso: string | undefined): string {
  if (!iso) return '';
  const ymd = parseISODate(iso);
  if (ymd) return `${ymd.d} ${MONTHS[ymd.m - 1]} ${ymd.y}`;
  if (/^\d{4}$/.test(iso.trim())) return `${iso.trim()} (approx.)`;
  return iso;
}

/**
 * The day a moment (epoch ms) fell on, by this phone's own calendar. Not from toISOString(), which gives the
 * day in London: a paper added in India before 5:30 in the morning showed the day before (23 Dec 2026).
 */
export function formatMoment(ms: number): string {
  return formatDate(todayISO(new Date(ms)));
}

/** How many days ago a moment was, by the calendar: 11 at night yesterday is one day ago at any hour today. */
export function daysSince(ms: number, now: Date = new Date()): number {
  return daysBetween(ymdFromDate(new Date(ms)), ymdFromDate(now));
}

/** "12 Dec" — the short form used on rubber-stamp labels. */
export function formatShort(iso: string | undefined): string {
  const ymd = parseISODate(iso);
  return ymd ? `${ymd.d} ${MONTHS[ymd.m - 1]}` : '';
}

/**
 * "Fri 14 Nov, 6:00 pm" for a local "2026-11-14T18:00", with the year when it
 * is not this year ("Tue 15 Feb 2028, 6:00 pm"), so a date in another year is
 * never mistaken for one in this one.
 */
export function formatDateTime(isoDateTime: string | undefined, now: Date = new Date()): string {
  const ymd = parseISODate(isoDateTime);
  if (!ymd || !isoDateTime) return '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(utc(ymd)).getUTCDay()];
  const time = /T(\d{2}):(\d{2})/.exec(isoDateTime);
  let suffix = '';
  if (time) {
    const h = Number(time[1]);
    const min = time[2];
    const h12 = h % 12 === 0 ? 12 : h % 12;
    suffix = `, ${h12}:${min} ${h < 12 ? 'am' : 'pm'}`;
  }
  const year = ymd.y === now.getFullYear() ? '' : ` ${ymd.y}`;
  return `${weekday} ${ymd.d} ${MONTHS[ymd.m - 1]}${year}${suffix}`;
}

/**
 * A date picked on a wheel for something still to do: turning the month
 * wheel to a month already gone this year means that month next year (in
 * December, "Feb" is next February), not ten months ago.
 */
export function rollPickedDate(picked: string, previous: string, today: YMD): string {
  const next = parseISODate(picked);
  const before = parseISODate(previous);
  if (!next || !before || next.m === before.m || next.y !== today.y || next.m >= today.m) return picked;
  const y = next.y + 1;
  return toISODate({ y, m: next.m, d: Math.min(next.d, daysInMonth(y, next.m)) });
}

/** Human phrasing for a day count: "today", "tomorrow", "in 12 days", "3 days ago". */
export function relativeDays(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days > 1) return `in ${days} days`;
  return `${-days} days ago`;
}
