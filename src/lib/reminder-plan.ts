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
