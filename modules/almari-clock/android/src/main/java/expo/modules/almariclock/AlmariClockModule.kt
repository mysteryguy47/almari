package expo.modules.almariclock

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** If the app has not said "show" by then, its pages come back anyway: never blank for good. */
private const val SHOW_ANYWAY_AFTER_MS = 10_000L

/** So close to the limit, the moment Almari is really back decides, not the one before it. */
private const val NEARLY_MS = 2_000L

/**
 * Almari's clock: milliseconds since the phone started, counting deep sleep. Changing the phone's date or
 * time does not move it.
 *
 * - The PIN wait (re-test N10): changing the clock cannot cut a wait short.
 * - The PIN lock: how long Almari was away. Android itself notes the moment Almari is left and the moment
 *   it is back. The app's JavaScript can hear of both late (a busy phone) or not at all (Android had thrown
 *   the page away and is building it again), and then Almari opened without its PIN (23 December 2026).
 * - What was open is not to be seen again before the PIN. The first picture on the return is the old page:
 *   Android may even draw it before it says that Almari is back, and the PIN screen comes some moments later
 *   (seen on film with an open sheet, 23 December 2026). So Almari is blank from the moment it is out of
 *   sight. Back soon, it is shown at once; back after a long time, when the app has decided and drawn.
 */
class AlmariClockModule : Module() {
  /** When Almari was left; null while it is in front. */
  private var leftAt: Long? = null

  /** The longest time away since [takeAway] was last asked. */
  private var longestAway = 0L

  /** Back after more milliseconds than this, Almari is blank until the app says [show]. Null while nobody would say it. */
  @Volatile private var hideAfter: Long? = null

  // Main thread only.
  private val blank = mutableSetOf<View>()
  private var outOfSight = false
  /** Back after a long time, and the app has not said yet what is to be seen. */
  private var undecided = false
  private var timesHidden = 0
  private val main = Handler(Looper.getMainLooper())
  private val showAnyway = Runnable { if (!outOfSight) uncover() }

  private val sight = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityStopped(activity: Activity) {
      if (activity !== appContext.currentActivity) return
      outOfSight = true
      if (hideAfter != null) cover()
    }

    override fun onActivityStarted(activity: Activity) {
      if (activity !== appContext.currentActivity) return
      outOfSight = false
      if (!undecided && !longAway(awaySoFar() + NEARLY_MS)) uncover() else cover()
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
  }
  private var application: Application? = null

  override fun definition() = ModuleDefinition {
    Name("AlmariClock")

    Events("onBack")

    OnCreate {
      application = appContext.reactContext?.applicationContext as? Application
      application?.registerActivityLifecycleCallbacks(sight)
    }

    OnDestroy {
      application?.unregisterActivityLifecycleCallbacks(sight)
      main.post { uncover() }
    }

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

    /** The app looks at the link it was opened with. True when an earlier page has followed it already. */
    Function("linkFollowed") {
      OpeningLink.look()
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

    OnActivityEntersForeground {
      val away = back()
      // A page Android has built anew was not known yet when it started.
      outOfSight = false
      if (undecided || longAway(away ?: 0L)) hide() else uncover()
      if (undecided || away != null) sendEvent("onBack")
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
  private fun awaySoFar(): Long = leftAt?.let { SystemClock.elapsedRealtime() - it } ?: 0L

  @Synchronized
  private fun takeAway(): Long = maxOf(longestAway, awaySoFar()).also { longestAway = 0L }

  private fun longAway(ms: Long): Boolean = hideAfter.let { it != null && ms > it }

  /** Nothing of Almari's windows is drawn, only their plain background. A field that had the keyboard keeps it. */
  private fun cover() {
    val page = appContext.currentActivity?.window?.decorView ?: return
    for (window in windows(page)) {
      val content = window.findViewById<View>(android.R.id.content) ?: continue
      content.alpha = 0f
      blank.add(content)
    }
  }

  /** Blank, and not to be touched or read aloud either, until the app has said what is to be seen. */
  private fun hide() {
    cover()
    blank.forEach { it.visibility = View.INVISIBLE }
    undecided = true
    timesHidden++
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
    frames.postFrameCallback {
      frames.postFrameCallback {
        if (asked == timesHidden) {
          undecided = false
          // Left again already: then the next return shows it.
          if (!outOfSight) uncover()
        }
      }
    }
  }

  private fun uncover() {
    main.removeCallbacks(showAnyway)
    undecided = false
    blank.forEach {
      it.alpha = 1f
      it.visibility = View.VISIBLE
    }
    blank.clear()
  }
}
