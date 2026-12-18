import { family, task } from '@/domain/__tests__/factory';
import type { PersistedState } from '@/store/app-store';

import { reminderPlans } from '../reminder-plan';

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
