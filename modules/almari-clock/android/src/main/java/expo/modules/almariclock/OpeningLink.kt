package expo.modules.almariclock

import android.app.Activity
import android.app.Application
import android.content.Intent
import android.os.Bundle
import java.lang.ref.WeakReference

/**
 * Which link is Almari to follow: an invite, above all.
 *
 * Android starts a page it has taken down (it needed the memory, or the display size was changed) with the
 * link that first started it, and so does Almari's card among the recent apps. Whoever had come through an
 * invite was led to that invite again each time, until they swiped the card away (23 December 2026).
 *
 * Such a page is told from a new one by the state Android has kept for it, or by its coming from the card.
 * Android 9 and older do not show the state in time: there the link is followed again, as before.
 */
internal object OpeningLink {
  private var builtAgain = WeakReference<Activity>(null)

  /** A link has come that the app has not looked at yet. */
  @Volatile private var waiting = false

  /** The link of the page there is now was followed by an earlier page. */
  @Volatile private var followed = false

  fun watch(application: Application) {
    application.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
      override fun onActivityPreCreated(activity: Activity, savedInstanceState: Bundle?) {
        if (savedInstanceState != null) builtAgain = WeakReference(activity)
      }

      override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
      override fun onActivityStarted(activity: Activity) = Unit
      override fun onActivityResumed(activity: Activity) = Unit
      override fun onActivityPaused(activity: Activity) = Unit
      override fun onActivityStopped(activity: Activity) = Unit
      override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
      override fun onActivityDestroyed(activity: Activity) = Unit
    })
  }

  /** Almari's page is being built. Taken down before the app had looked at its link: then that is still to do. */
  fun pageBuilt(page: Activity) {
    val fromCard = page.intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    followed = (fromCard || builtAgain.get() === page) && !waiting
    waiting = !followed
  }

  /**
   * Someone has tapped a link while Almari had a page, or a card among the recent apps.
   *
   * React Native passes such a link on only when the app is already running. When Android had ended Almari,
   * the link came a moment too early and was lost: a tapped invite opened Home, and a sign-in with Google
   * never ended (23 December 2026). As the page's own link the app finds it when it looks.
   */
  fun came(page: Activity, intent: Intent) {
    page.intent = intent
    followed = false
    waiting = true
  }

  /** The app looks at the link now. Was it followed before? */
  fun look(): Boolean {
    waiting = false
    return followed
  }
}
