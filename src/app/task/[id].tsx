import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Chip } from '@/components/Bits';
import { ChipChoice, DateField, TextField, ToggleRow, type HalfDate } from '@/components/Fields';
import { Card, goBack, Screen, Section } from '@/components/Layout';
import { sendOnWhatsApp } from '@/components/InviteShare';
import { useLeaveGuard } from '@/components/LeaveGuard';
import { MemberPicker } from '@/components/MemberPicker';
import { countFilled, More, MoreGroup } from '@/components/More';
import { T } from '@/components/Text';
import { DateWheel, TimeWheel, useTurning, WheelFrame, WheelSave } from '@/components/Wheel';
import { activeAccountMembers, displayName, findMember, visibleTo } from '@/domain/access';
import { addDays, dueTimeToday, formatDate, formatDateTime, nowLocalISO, rollPickedDate, toISODate, ymdFromDate } from '@/domain/dates';
import { taskHint, taskReminderText } from '@/domain/tasks';
import type { Repeat } from '@/domain/types';
import { checkTaskTitle, LIMITS } from '@/domain/validation';
import { REPEATS } from '@/lib/options';
import { askOnceForReminders } from '@/lib/notify';
import { useApp } from '@/store/app-store';
import { useCtx } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import { useLargeTap } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

/** A family task: what, for whom (or anyone), by when, repeating or not, linked to a paper. */
export default function TaskScreen() {
  const tap = useLargeTap();
  const { id, doc: docParam } = useLocalSearchParams<{ id: string; doc?: string }>();
  const ctx = useCtx();
  const saveTask = useApp((s) => s.saveTask);
  const setTaskDone = useApp((s) => s.setTaskDone);
  const deleteTask = useApp((s) => s.deleteTask);
  const restoreTask = useApp((s) => s.restoreTask);
  const task = ctx && id !== 'new' ? ctx.family.tasks.find((t) => t.id === id && !t.deletedAt) : undefined;

  const [title, setTitle] = useState(task?.title ?? '');
  const [note, setNote] = useState(task?.note ?? '');
  const [assignees, setAssignees] = useState<string[]>(task?.assignees ?? []);
  const [hasDue, setHasDue] = useState(id === 'new' ? !!docParam : !!task?.dueAt);
  const [date, setDate] = useState<string>(task?.dueAt?.slice(0, 10) ?? toISODate(addDays(ymdFromDate(new Date()), 1)));
  const [time, setTime] = useState(task?.dueAt?.slice(11, 16) ?? '18:00');
  const [repeat, setRepeat] = useState<Repeat>(task?.repeat ?? 'none');
  const [linkedDocId, setLinkedDocId] = useState<string | undefined>(task?.linkedDocId ?? docParam);
  const [tried, setTried] = useState(false);
  // Wheels, or the date typed into day / month / year boxes (easier with a keyboard, a screen reader, or for elders).
  const [typing, setTyping] = useState(false);
  const [halfDate, setHalfDate] = useState<HalfDate>();
  const [typedKey, setTypedKey] = useState(0);
  const turning = useTurning();
  const leave = useLeaveGuard({ title, note, assignees, hasDue, date, halfDate, time, repeat, linkedDocId });

  if (!ctx) return <Redirect href="/" />;
  const { family, viewerId } = ctx;
  const visibleDocs = visibleTo(family, viewerId, family.documents);
  const soonest = visibleDocs.filter((d) => d.expiryDate).sort((a, b) => (a.expiryDate ?? '').localeCompare(b.expiryDate ?? '')).slice(0, 12);
  // The paper this task is already about stays a choice, even with no expiry or further off.
  const linkedDoc = visibleDocs.find((d) => d.id === (task?.linkedDocId ?? docParam));
  const docs = linkedDoc && !soonest.includes(linkedDoc) ? [linkedDoc, ...soonest] : soonest;
  if (id !== 'new' && !task) return <Redirect href="/todo" />;
  const people = activeAccountMembers(family).concat(family.members.filter((m) => m.kind === 'account' && m.status === 'invited'));

  const check = checkTaskTitle(title);
  const save = () => {
    setTried(true);
    if (check.level === 'error') return toast(check.message ?? 'Something is missing', { tone: 'warn' });
    // The boxes show a date that is not whole: the one before it was saved, unseen (23 Dec 2026).
    if (hasDue && typing && halfDate) return toast(`Due date: ${halfDate.why}`, { tone: 'warn' });
    const result = saveTask({
      id: task?.id, title: title.trim(), note: note.trim() || undefined, assignees, dueAt: hasDue ? `${date}T${time}` : undefined,
      repeat: hasDue ? repeat : 'none', linkedDocId,
    });
    if (!result.ok) return toast(result.error, { tone: 'warn' });
    const who = assignees.length ? assignees.map((a) => (a === viewerId ? 'you' : displayName(findMember(family, a)))).join(', ') : 'anyone';
    toast(task ? 'Task updated' : `Assigned to ${who}${hasDue ? `, due ${formatDate(date)}` : ''}`, { tone: 'success' });
    leave.allow();
    goBack();
    // A due date that will remind this person (the task is theirs, or anyone's): the moment to ask
    // for notifications, once. A task given only to others reminds them, on their own phones, where
    // Home asks (18 Dec 2026: the giver was asked, the person given it never was).
    if (hasDue && !family.isSample && (!assignees.length || assignees.includes(viewerId))) void askOnceForReminders();
  };

  const othersAssigned = task && task.assignees.some((a) => a !== viewerId);
  const today = ymdFromDate(new Date());
  const thisYear = today.y;
  const toSunday = (7 - new Date().getDay()) % 7 || 7;
  const quickDates = [
    { key: 'today', label: 'Today', value: toISODate(today) },
    { key: 'tomorrow', label: 'Tomorrow', value: toISODate(addDays(today, 1)) },
    // On a Saturday Sunday is tomorrow, and on a Sunday it is next week: no second chip for the same day.
    ...(toSunday > 1 && toSunday < 7 ? [{ key: 'sunday', label: 'Sunday', value: toISODate(addDays(today, toSunday)) }] : []),
    { key: 'week', label: 'Next week', value: toISODate(addDays(today, 7)) },
  ];
  const pickDate = (picked: string) => {
    const value = rollPickedDate(picked, date, today);
    setDate(value);
    setHalfDate(undefined);
    setTypedKey((k) => k + 1); // the boxes show the date just picked
    // Today at a time already gone (6 pm, picked at 10 pm) would be overdue at once and never remind.
    if (value === toISODate(today)) setTime((t) => dueTimeToday(t));
  };
  // A due time in the past, newly chosen: say so before it is saved as overdue.
  const duePassed = hasDue && `${date}T${time}` < nowLocalISO() && `${date}T${time}` !== task?.dueAt;
  const dayPassed = duePassed && date < toISODate(today);

  return (
    <Screen title={task ? 'Task' : 'New task'} footer={<WheelSave label="Save" turning={turning} onPress={save} testID="task-save" />} testID="task">
      <TextField label="What needs doing?" value={title} onChangeText={setTitle} max={LIMITS.taskTitle} required check={check} showCheck={tried} placeholder="Renew car insurance" testID="task-title" />
      <Section title="For whom">
        <MemberPicker members={people} value={assignees} onChange={setAssignees} multiple allowFamily familyLabel="Anyone" testID="task-who" />
        {/* Said as it happens (18 Dec 2026): nothing is sent the moment a task is given, and reminders need a due date. */}
        <T variant="small" color="ink3" testID="task-who-hint">
          {taskHint(family, viewerId, assignees, hasDue)}
        </T>
      </Section>
      <Card style={styles.due}>
        <ToggleRow
          title="Due date"
          subtitle={hasDue ? `Due ${formatDateTime(`${date}T${time}`)}` : 'No deadline. Turn on to be reminded before it is due.'}
          value={hasDue}
          onValueChange={setHasDue}
          testID="task-has-due"
        />
        {hasDue ? (
          <View style={styles.dueBody}>
            <View style={styles.quick}>
              {quickDates.map((q) => (
                <Chip key={q.label} label={q.label} selected={date === q.value} onPress={() => pickDate(q.value)} testID={`task-quick-${q.key}`} />
              ))}
            </View>
            {typing ? (
              <DateField key={typedKey} label="Due date" value={date} onChange={(v) => v && setDate(v)} half={halfDate} onHalf={setHalfDate} required testID="task-date-typed" />
            ) : (
              <WheelFrame>
                <DateWheel value={date} onChange={pickDate} onTurning={turning.tell} fromYear={Math.min(thisYear, Number(date.slice(0, 4)))} toYear={thisYear + 5} testID="task-date" />
              </WheelFrame>
            )}
            {/* Under the wheels just turned, not above them: there it pushed them down, away from the finger (23 Dec 2026). */}
            {dayPassed ? <Passed>{formatDate(date)} has already passed, so the task will show as overdue. Pick a later date.</Passed> : null}
            <Pressable
              onPress={() => {
                setHalfDate(undefined); // both ways of picking start from the date that is set
                setTyping((t) => !t);
              }}
              accessibilityRole="button"
              hitSlop={8}
              style={[styles.typeIt, tap]}
              testID="task-date-type"
            >
              <T variant="smallStrong" color="accent">{typing ? 'Use the wheels instead' : 'Type the date instead'}</T>
            </Pressable>
            <WheelFrame>
              <TimeWheel value={time} onChange={setTime} onTurning={turning.tell} testID="task-time" />
            </WheelFrame>
            {duePassed && !dayPassed ? <Passed>That time has already passed, so the task will show as overdue. Pick a later time.</Passed> : null}
            <Section title="Repeat" style={styles.repeat}>
              <ChipChoice options={REPEATS} value={repeat} onChange={setRepeat} testID="task-repeat" />
            </Section>
          </View>
        ) : null}
      </Card>
      <More
        summary="Linked paper, note"
        filled={countFilled(linkedDocId, note)}
        initiallyOpen={!!docParam || countFilled(task?.linkedDocId, task?.note) > 0}
        testID="task-more"
      >
        {docs.length ? (
          <MoreGroup title="Linked paper">
            <ChipChoice
              options={[{ value: '', label: 'None' }, ...docs.map((d) => ({ value: d.id, label: d.title }))]}
              value={linkedDocId ?? ''}
              onChange={(v) => setLinkedDocId(v || undefined)}
              testID="task-doc"
            />
            <T variant="small" color="ink3" style={styles.linkNote}>When the task is done, the app asks for the renewed copy.</T>
          </MoreGroup>
        ) : null}
        <TextField label="Note" value={note} onChangeText={setNote} multiline max={LIMITS.taskNote} />
      </More>

      {task ? (
        <Card style={styles.actions}>
          <Button
            label={task.done ? 'Mark not done' : 'Mark done'}
            icon="Check"
            variant="secondary"
            onPress={() => {
              setTaskDone(task.id, !task.done);
              goBack();
            }}
            testID="task-done"
          />
          {othersAssigned && !task.done ? (
            <Button
              label="Remind on WhatsApp"
              icon="MessageCircle"
              variant="secondary"
              testID="task-nudge"
              onPress={() => void sendOnWhatsApp(taskReminderText(family, viewerId, task))}
            />
          ) : null}
          <Button
            label="Delete task"
            icon="Trash"
            variant="danger"
            onPress={() => {
              deleteTask(task.id);
              toast('Task deleted', { action: { label: 'Undo', onPress: () => restoreTask(task.id) } });
              leave.allow();
              router.back();
            }}
          />
          <View />
        </Card>
      ) : null}
      {leave.sheet}
    </Screen>
  );
}

function Passed({ children }: { children: React.ReactNode }) {
  return <T variant="small" color="sindoor" testID="task-due-passed">{children}</T>;
}

const styles = StyleSheet.create({
  actions: { gap: space.md, marginTop: space.md },
  due: { marginBottom: space.lg, paddingVertical: space.xs },
  dueBody: { gap: space.md, paddingBottom: space.md },
  typeIt: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  repeat: { marginBottom: 0, marginTop: space.sm },
  linkNote: { marginBottom: space.lg },
});
