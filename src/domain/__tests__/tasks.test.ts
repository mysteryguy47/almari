import { taskHint, taskReminderText } from '../tasks';
import { family, member, NOW, task } from './factory';

const f = family({
  members: [
    ...family().members,
    member('bhai', { relation: 'Bhai', status: 'invited' }),
    member('chachi', { relation: 'Chachi', status: 'invited' }),
  ],
});

// 22 Dec 2026, on the phones: every one of these was told "It shows in their To-do, with a reminder the evening
// before and the morning it is due". Another person's phone knows nothing until Almari opens there.
describe('what giving a task means', () => {
  it('for anyone', () => {
    expect(taskHint(f, 'papa', [], true)).toBe('Everyone sees it; anyone can do it.');
  });

  it('for yourself, says "your"', () => {
    expect(taskHint(f, 'papa', ['papa'], true)).toBe('It shows in your To-do, with a reminder the evening before and the morning it is due.');
    expect(taskHint(f, 'papa', ['papa'], false)).toBe('It shows in your To-do. Set a due date to be reminded.');
  });

  it('for someone else, promises nothing before their Almari has opened', () => {
    expect(taskHint(f, 'papa', ['mummy'], true)).toBe('They see it when they next open Almari. After that, it reminds them the evening before and the morning it is due.');
    expect(taskHint(f, 'papa', ['mummy'], false)).toBe('They see it when they next open Almari. Set a due date to remind them.');
    expect(taskHint(f, 'papa', ['papa', 'mummy'], true)).toMatch(/^They see it when they next open Almari\./);
  });

  it('for someone who has not joined, says so', () => {
    expect(taskHint(f, 'papa', ['bhai'], true)).toBe('Bhai has not joined yet, and will see it only after joining.');
    expect(taskHint(f, 'papa', ['mummy', 'bhai'], true)).toBe('Bhai has not joined yet, and will see it only after joining.');
    expect(taskHint(f, 'papa', ['bhai', 'chachi'], false)).toBe('Bhai and Chachi have not joined yet, and will see it only after joining.');
  });
});

describe('the reminder sent on WhatsApp', () => {
  it('names the others, the task and when it is due', () => {
    const t = task('t', { title: 'Renew the car insurance', assignees: ['papa', 'mummy'], dueAt: '2026-11-11T18:00' });
    expect(taskReminderText(f, 'papa', t, NOW)).toBe('Mummy, a small reminder about “Renew the car insurance”, due Wed 11 Nov, 6:00 pm. It is in your To-do in Almari.');
    expect(taskReminderText(f, 'ananya', t, NOW)).toMatch(/^Papa and Mummy, a small reminder/);
  });

  it('says when it is overdue, and leaves out a date there is none of', () => {
    expect(taskReminderText(f, 'papa', task('t', { title: 'Pay the maid', assignees: ['mummy'], dueAt: '2026-11-10T09:00' }), NOW)).toBe(
      'Mummy, a small reminder about “Pay the maid”, which was due Tue 10 Nov, 9:00 am. It is in your To-do in Almari.',
    );
    expect(taskReminderText(f, 'papa', task('t', { title: 'Call the bank', assignees: ['mummy'] }), NOW)).toBe('Mummy, a small reminder about “Call the bank”. It is in your To-do in Almari.');
  });

  it('does not send someone who has not joined to their To-do', () => {
    expect(taskReminderText(f, 'papa', task('t', { title: 'Call the bank', assignees: ['bhai'] }), NOW)).toBe('Bhai, a small reminder about “Call the bank”.');
  });
});
