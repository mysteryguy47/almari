package expo.modules.almarireminders

import java.util.Calendar
import java.util.TimeZone

/** Which reminders, passed while the phone was off, are still worth showing when it starts. */
internal object MissedReminders {
  /** Quiet hours begin at 10 pm (Settings, Reminders; src/domain/reminders.ts). */
  private const val QUIET_FROM_HOUR = 22

  /**
   * Only one due earlier the same day: "Today: Pay the school fee" or "Tomorrow: ..." is wrong the
   * next day, and by then Home shows what is due. Reminders come at 9 am and 7 pm, so quiet hours
   * matter only at the end of the day.
   */
  fun worthShowing(due: Long, now: Long, zone: TimeZone = TimeZone.getDefault()): Boolean {
    if (due > now) return false
    val then = Calendar.getInstance(zone).apply { timeInMillis = due }
    val today = Calendar.getInstance(zone).apply { timeInMillis = now }
    return then.get(Calendar.YEAR) == today.get(Calendar.YEAR) &&
      then.get(Calendar.DAY_OF_YEAR) == today.get(Calendar.DAY_OF_YEAR) &&
      today.get(Calendar.HOUR_OF_DAY) < QUIET_FROM_HOUR
  }
}
