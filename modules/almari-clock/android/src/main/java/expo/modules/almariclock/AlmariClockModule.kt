package expo.modules.almariclock

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Choreographer
import android.view.View
import android.view.Window
import com.facebook.react.bridge.ReactContext
import com.facebook.react.interfaces.ExtraWindowEventListener
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Collections
import java.util.WeakHashMap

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
  /**
   * Almari's sheets: each has a window of its own, and React Native tells of every one. Looked for below the
   * page in front, the sheet of a page that lay under it was missed: it could be read for a moment before
   * the PIN screen (seen on film, 23 December 2026).
   */
  private val sheets: MutableSet<Window> = Collections.newSetFromMap(WeakHashMap())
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

  private val sheetWindows = object : ExtraWindowEventListener {
    override fun onExtraWindowCreate(window: Window) {
      sheets.add(window)
      // Opened while nobody can see it (a request from another phone): blank like the rest.
      if (undecided || outOfSight && hideAfter != null) cover()
    }

    override fun onExtraWindowDestroy(window: Window) {
      sheets.remove(window)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("AlmariClock")

    Events("onBack")

    OnCreate {
      application = appContext.reactContext?.applicationContext as? Application
      application?.registerActivityLifecycleCallbacks(sight)
      (appContext.reactContext as? ReactContext)?.addExtraWindowEventListener(sheetWindows)
    }

    OnDestroy {
      application?.unregisterActivityLifecycleCallbacks(sight)
      (appContext.reactContext as? ReactContext)?.removeExtraWindowEventListener(sheetWindows)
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
    val page = appContext.currentActivity?.window ?: return
    for (window in sheets + page) {
      val content = window.findViewById<View>(android.R.id.content) ?: continue
      content.alpha = 0f
      // Not to be touched or read aloud either, until the app has said what is to be seen.
      if (undecided) content.visibility = View.INVISIBLE
      blank.add(content)
    }
  }

  /** Blank until the app has said what is to be seen. */
  private fun hide() {
    undecided = true
    cover()
    timesHidden++
    main.removeCallbacks(showAnyway)
    main.postDelayed(showAnyway, SHOW_ANYWAY_AFTER_MS)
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
