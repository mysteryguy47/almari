package expo.modules.almariclock

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * What must be done the moment Android builds a page, before the app's JavaScript is there.
 *
 * No screenshots, no recordings, and a blank picture in the recent-apps view: the window's secure flag, set
 * on every page. The app's JavaScript asks for it once, for the page there is at that moment. After Android
 * had built the page anew (display size or language changed, memory needed elsewhere), Almari could be
 * screenshotted until it was closed (23 December 2026). Sheets take the flag over from the page.
 *
 * And the link to follow, see [OpeningLink].
 */
class AlmariClockPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) = OpeningLink.watch(application)
    })

  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        OpeningLink.pageBuilt(activity)
      }

      override fun onNewIntent(intent: Intent): Boolean {
        // Almari's icon or a reminder tapped: no link, and the page's own stays as it is.
        if (intent.data != null) (activityContext as? Activity)?.let { OpeningLink.came(it, intent) }
        return false
      }
    })
}
