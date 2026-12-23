package expo.modules.almariclock

import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Almari's clock: milliseconds since the phone started, counting deep sleep. Changing the phone's date or
 * time does not move it.
 *
 * - The PIN wait (re-test N10): changing the clock cannot cut a wait short.
 * - The PIN lock: how long Almari was away. Android itself notes the moment Almari is left and the moment
 *   it is back. The app's JavaScript can hear of both late (a busy phone) or not at all (Android had thrown
 *   the page away and is building it again), and then Almari opened without its PIN (23 December 2026).
 */
class AlmariClockModule : Module() {
  /** When Almari was left; null while it is in front. */
  private var leftAt: Long? = null

  /** The longest time away since [takeAway] was last asked. */
  private var longestAway = 0L

  override fun definition() = ModuleDefinition {
    Name("AlmariClock")

    Events("onBack")

    Function("elapsedRealtime") {
      SystemClock.elapsedRealtime().toDouble()
    }

    /**
     * The longest time Almari was away since this was last asked. A time away that is not over yet counts
     * as long as it is so far, and in full when it ends: none is ever missed, however late the question.
     */
    Function("takeAway") {
      takeAway().toDouble()
    }

    OnActivityEntersBackground {
      left()
    }

    OnActivityEntersForeground {
      if (back()) sendEvent("onBack")
    }
  }

  @Synchronized
  private fun left() {
    if (leftAt == null) leftAt = SystemClock.elapsedRealtime()
  }

  /** False when Almari only just started: there was no time away. */
  @Synchronized
  private fun back(): Boolean {
    val left = leftAt ?: return false
    longestAway = maxOf(longestAway, SystemClock.elapsedRealtime() - left)
    leftAt = null
    return true
  }

  @Synchronized
  private fun takeAway(): Long {
    val soFar = leftAt?.let { SystemClock.elapsedRealtime() - it } ?: 0L
    return maxOf(longestAway, soFar).also { longestAway = 0L }
  }
}
