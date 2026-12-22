package expo.modules.almarireminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationsStore

/**
 * Shows a reminder whose time came while the phone was off (22 Dec 2026).
 *
 * Android forgets every alarm when a phone restarts. expo-notifications sets them again at start-up,
 * but drops those whose time has passed, so a phone switched on at 9:30 never showed its 9 am
 * reminder, and someone who switches the phone off every night never saw any. The same happened to
 * a reminder Android was still holding back when the phone restarted or Almari was updated.
 *
 * This runs just before the library's own start-up step (its receiver has a lower priority), and
 * hands it what is still worth showing; that step then forgets it, so it is shown once.
 */
class MissedRemindersReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    try {
      val now = System.currentTimeMillis()
      for (request in SharedPreferencesNotificationsStore(context).allNotificationRequests) {
        val due = (request.trigger as? DateTrigger)?.timestamp ?: continue
        if (!MissedReminders.worthShowing(due, now)) continue
        Log.i(TAG, "Showing a reminder that came due while the phone was off")
        NotificationsService.receive(context, Notification(request))
      }
    } catch (e: Throwable) {
      // A missed reminder is not worth a crash while the phone starts: Home still shows what is due.
      Log.w(TAG, "Could not look for missed reminders", e)
    }
  }

  private companion object {
    const val TAG = "AlmariReminders"
  }
}
