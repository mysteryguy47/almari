/** What the task form says about the people a task is given to, and the reminder one person sends another. */
import { displayName, findMember } from './access';
import { formatDateTime, nowLocalISO } from './dates';
import type { Family, ID, Task } from './types';

/** "Bhai", "Bhai and Didi", "Bhai, Didi and Papa". */
function namesOf(family: Family, ids: readonly ID[]): string {
  const names = ids.map((id) => displayName(findMember(family, id)));
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Said under "For whom", as it happens. Nothing is sent when a task is given (18 Dec 2026): another
 * person's phone learns of it when Almari next opens there, and only then can it remind them. Someone
 * who has not joined sees nothing at all (22 Dec 2026: both were told "It shows in their To-do, with a
 * reminder", and so was a person giving a task to themselves).
 */
export function taskHint(family: Family, viewerId: ID, assignees: readonly ID[], hasDue: boolean): string {
  if (!assignees.length) return 'Everyone sees it; anyone can do it.';
  const waiting = assignees.filter((id) => findMember(family, id)?.status === 'invited');
  if (waiting.length) return `${namesOf(family, waiting)} ${waiting.length > 1 ? 'have' : 'has'} not joined yet, and will see it only after joining.`;
  if (assignees.every((id) => id === viewerId)) {
    return hasDue
      ? 'It shows in your To-do, with a reminder the evening before and the morning it is due.'
      : 'It shows in your To-do. Set a due date to be reminded.';
  }
  return hasDue
    ? 'They see it when they next open Almari. After that, it reminds them the evening before and the morning it is due.'
    : 'They see it when they next open Almari. Set a due date to remind them.';
}

/**
 * The message behind "Remind on WhatsApp", which this person sends themselves. Until 22 Dec 2026 the
 * button said "Reminder sent" and only wrote a line in Activity: the other person got nothing.
 */
export function taskReminderText(family: Family, viewerId: ID, task: Task, now: Date = new Date()): string {
  const others = task.assignees.filter((id) => id !== viewerId);
  const due = !task.dueAt ? '' : `, ${task.dueAt < nowLocalISO(now) ? 'which was due' : 'due'} ${formatDateTime(task.dueAt, now)}`;
  const joined = others.every((id) => findMember(family, id)?.status === 'active');
  return `${namesOf(family, others)}, a small reminder about “${task.title}”${due}.${joined ? ' It is in your To-do in Almari.' : ''}`;
}
