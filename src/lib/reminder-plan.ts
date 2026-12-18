/**
 * The next reminders of every family on this device, the same on a phone (scheduled by
 * Android) and in a browser (sent by the server as an empty push; report H5).
 */
import { plannedNotifications, routeForReminder } from '@/domain/reminders';
import { viewerIdIn, type PersistedState } from '@/store/app-store';

/** Android keeps up to 500 alarms per app; the next 60 cover weeks of a busy family. The server also takes 60. */
export const MAX_PLANNED = 60;

export interface ReminderPlan {
  date: Date;
  title: string;
  body: string;
  route: string;
  familyId: string;
}

/** "2026-11-14T09:00" in the device's own time zone. */
export function localTime(at: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(at);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) : null;
}

/**
 * The coming reminders, soonest first. Every time still to come counts, even one a few seconds
 * away. A phone plans again after each sync while Almari is open, cancelling what it had first:
 * skipping the last minute (as it once did) cancelled a reminder just before it was due, and it
 * never came (19 Dec 2026). A time that passes while scheduling is dropped by Android. The web
 * sends every coming time too: the server keeps one that falls due before its sender runs, so
 * nothing between now and then is dropped (re-test N35).
 */
export function reminderPlans(state: PersistedState, now = new Date(), ahead = 0): ReminderPlan[] {
  const out: ReminderPlan[] = [];
  for (const family of Object.values(state.families)) {
    if (family.isSample) continue; // the made-up family never reminds anyone
    const viewerId = viewerIdIn(state, family);
    if (!viewerId) continue;
    for (const p of plannedNotifications(family, viewerId, now)) {
      const date = localTime(p.at);
      const route = routeForReminder(p.key);
      if (!date || !route || date.getTime() <= now.getTime() + ahead) continue;
      out.push({ date, title: p.title, body: p.body, route, familyId: family.id });
    }
  }
  return out.sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, MAX_PLANNED);
}

/**
 * How long Android may hold a reminder past its time. Almari has no exact-alarm permission, so
 * Android shows a reminder within an hour of its time, often batched with other apps' alarms.
 */
export const ANDROID_LATE_MS = 60 * 60_000;

/** Reminders still wanted whose time came within the last hour: Android may not have shown them yet. */
export function justDueReminders(state: PersistedState, now = new Date()): ReminderPlan[] {
  return reminderPlans(state, new Date(now.getTime() - ANDROID_LATE_MS)).filter((p) => p.date.getTime() <= now.getTime());
}

/** Names one reminder: the same time, words and screen are the same reminder. */
export function reminderKey(p: ReminderPlan): string {
  return JSON.stringify([p.date.getTime(), p.title, p.body, p.route, p.familyId]);
}

/**
 * How the phone's schedule moves to the plan. A reminder already scheduled and still wanted is left
 * alone. So is one whose time has come that Android has not shown yet (`justDue`: still wanted,
 * due within the last hour): cancelling it lost it, as a time gone by cannot be scheduled again
 * (19 Dec 2026). Every other scheduled reminder is cancelled, an unknown one too (from an older
 * Almari, with no key), and a duplicate; plans not scheduled yet are added.
 */
export function scheduleChanges(
  scheduled: readonly { id: string; key?: string }[],
  plans: readonly ReminderPlan[],
  justDue: readonly string[],
): { cancel: string[]; add: ReminderPlan[] } {
  const wanted = new Map(plans.map((p) => [reminderKey(p), p]));
  const late = new Set(justDue);
  const kept = new Set<string>();
  const cancel: string[] = [];
  for (const { id, key } of scheduled) {
    if (key && !kept.has(key) && (wanted.has(key) || late.has(key))) kept.add(key);
    else cancel.push(id);
  }
  return { cancel, add: [...wanted.values()].filter((p) => !kept.has(reminderKey(p))) };
}
