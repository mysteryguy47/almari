import { family, task } from '@/domain/__tests__/factory';
import type { PersistedState } from '@/store/app-store';

import { justDueReminders, reminderKey, reminderPlans, scheduleChanges, type ReminderPlan } from '../reminder-plan';

// Papa's task, due 11 Nov at 6 pm: reminded at 7 pm on the 10th and 9 am on the 11th.
const state = {
  families: { fam: family({ storage: 'local', localViewerId: 'papa', tasks: [task('t', { title: 'Renew the car insurance', dueAt: '2026-11-11T18:00', assignees: ['papa'] })] }) },
  session: { familyId: 'fam' },
} as unknown as PersistedState;
const times = (now: Date) => reminderPlans(state, now).map((p) => p.date.getHours());

describe('the reminders a phone keeps scheduled', () => {
  it('plans both times while they are coming', () => {
    expect(times(new Date(2026, 10, 10, 10, 0))).toEqual([19, 9]);
  });

  // 19 Dec 2026: each sync while Almari is open plans again, cancelling everything first. A reminder
  // in its last minute was left out, so with Almari open just before 7 pm, the 7 pm reminder never came.
  it('keeps a reminder due within the next minute', () => {
    expect(times(new Date(2026, 10, 10, 18, 59, 30))).toEqual([19, 9]);
  });

  it('leaves out a time that has passed', () => {
    expect(times(new Date(2026, 10, 10, 19, 0, 1))).toEqual([9]);
  });
});

describe('moving the phone\'s schedule to the plan', () => {
  const at = (h: number) => new Date(2026, 10, 11, h, 0);
  const plan = (h: number, title = 'Today: Renew the car insurance'): ReminderPlan => ({ date: at(h), title, body: "Sharma's", route: '/task/t', familyId: 'fam' });
  const nine = plan(9);
  const seven = plan(19, 'Tomorrow: Pay the school fee');

  it('leaves alone what is already scheduled and adds only the new', () => {
    const r = scheduleChanges([{ id: 'a', key: reminderKey(nine) }], [nine, seven], []);
    expect(r).toEqual({ cancel: [], add: [seven] });
  });

  // 19 Dec 2026: every plan cancelled all first. A reminder whose time had come, held back by
  // Android for a few minutes, was cancelled and could not come back, its time being past.
  it('keeps a reminder whose time has come that Android has not shown yet', () => {
    const r = scheduleChanges([{ id: 'a', key: reminderKey(nine) }, { id: 'b', key: reminderKey(seven) }], [seven], [reminderKey(nine)]);
    expect(r).toEqual({ cancel: [], add: [] });
  });

  it('cancels a reminder that is no longer wanted, even one just due (the task was done)', () => {
    const r = scheduleChanges([{ id: 'a', key: reminderKey(nine) }, { id: 'b', key: reminderKey(seven) }], [], []);
    expect(r).toEqual({ cancel: ['a', 'b'], add: [] });
  });

  it('replaces reminders from an older Almari, which carry no key, and drops duplicates', () => {
    const r = scheduleChanges([{ id: 'old' }, { id: 'a', key: reminderKey(seven) }, { id: 'a2', key: reminderKey(seven) }], [nine, seven], []);
    expect(r).toEqual({ cancel: ['old', 'a2'], add: [nine] });
  });

  it('finds the reminders whose time came within the hour', () => {
    const hours = (now: Date) => justDueReminders(state, now).map((p) => p.date.getHours());
    expect(hours(new Date(2026, 10, 11, 8, 59))).toEqual([]);
    expect(hours(new Date(2026, 10, 11, 9, 20))).toEqual([9]);
    expect(hours(new Date(2026, 10, 11, 10, 1))).toEqual([]);
  });
});
