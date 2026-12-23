package expo.modules.almariclock

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** If the app has not said [AlmariClockModule.show] by then, its pages come back anyway: never blank for good. */
private const val SHOW_ANYWAY_AFTER_MS = 10_000L

/**
 * Almari's clock: milliseconds since the phone started, counting deep sleep. Changing the phone's date or
 * time does not move it.
 *
 * - The PIN wait (re-test N10): changing the clock cannot cut a wait short.
 * - The PIN lock: how long Almari was away. Android itself notes the moment Almari is left and the moment
 *   it is back. The app's JavaScript can hear of both late (a busy phone) or not at all (Android had thrown
 *   the page away and is building it again), and then Almari opened without its PIN (23 December 2026).
 * - What was open is not to be seen again before the PIN. The first picture Android draws on the return is
 *   the old page, and the PIN screen comes some moments later (seen on film with an open sheet, 23 December
 *   2026). So after a long time away Almari stays blank until the app has decided and drawn.
 */
class AlmariClockModule : Module() {
  /** When Almari was left; null while it is in front. */
  private var leftAt: Long? = null

  /** The longest time away since [takeAway] was last asked. */
  private var longestAway = 0L

  /** Back after more milliseconds than this, Almari is blank until [show]. Null while nobody would say that. */
  @Volatile private var hideAfter: Long? = null

  // Main thread only: what is blank now, and how many times that was done.
  private val blank = mutableListOf<View>()
  private var timesHidden = 0
  private val main = Handler(Looper.getMainLooper())
  private val showAnyway = Runnable { uncover() }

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

    /** From now on someone answers every "onBack" with [show]. Null: nobody does any more. */
    Function("hideAfter") { ms: Double? ->
      hideAfter = ms?.toLong()
    }

    /** The app has decided what is to be seen, and handed it over to be drawn. */
    Function("show") {
      main.post { show() }
    }

    OnActivityEntersBackground {
      left()
    }

    // Before the first picture of the return is drawn.
    OnActivityEntersForeground {
      val away = back()
      if (away != null) {
        val limit = hideAfter
        if (limit != null && away > limit) hide()
        sendEvent("onBack")
      }
    }
  }

  @Synchronized
  private fun left() {
    if (leftAt == null) leftAt = SystemClock.elapsedRealtime()
  }

  /** How long this time away was. Null when Almari only just started: there was none. */
  @Synchronized
  private fun back(): Long? {
    val left = leftAt ?: return null
    val away = SystemClock.elapsedRealtime() - left
    longestAway = maxOf(longestAway, away)
    leftAt = null
    return away
  }

  @Synchronized
  private fun takeAway(): Long {
    val soFar = leftAt?.let { SystemClock.elapsedRealtime() - it } ?: 0L
    return maxOf(longestAway, soFar).also { longestAway = 0L }
  }

  private fun hide() {
    timesHidden++
    val page = appContext.currentActivity?.window?.decorView ?: return
    for (window in windows(page)) {
      val content = window.findViewById<View>(android.R.id.content) ?: continue
      if (content.visibility != View.VISIBLE) continue
      // Not to be seen, touched or read aloud. The window itself stays, with its plain background.
      content.visibility = View.INVISIBLE
      blank.add(content)
    }
    main.removeCallbacks(showAnyway)
    main.postDelayed(showAnyway, SHOW_ANYWAY_AFTER_MS)
  }

  /** The page's window and those of its sheets: a sheet hangs below the page, but in a window of its own. */
  private fun windows(view: View, found: MutableSet<View> = mutableSetOf()): Set<View> {
    found.add(view.rootView)
    if (view is ViewGroup) for (i in 0 until view.childCount) view.getChildAt(i)?.let { windows(it, found) }
    return found
  }

  /** Two pictures later, what the app handed over is on the page. Not if Almari was hidden once more meanwhile. */
  private fun show() {
    val asked = timesHidden
    val frames = Choreographer.getInstance()
    frames.postFrameCallback { frames.postFrameCallback { if (asked == timesHidden) uncover() } }
  }

  private fun uncover() {
    main.removeCallbacks(showAnyway)
    blank.forEach { it.visibility = View.VISIBLE }
    blank.clear()
  }
}
