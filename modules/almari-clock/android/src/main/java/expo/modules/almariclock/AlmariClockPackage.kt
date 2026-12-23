package expo.modules.almariclock

import android.app.Activity
import android.content.Context
import android.os.Bundle
import android.view.WindowManager
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * No screenshots, no recordings, and a blank picture in the recent-apps view: the window's secure flag, set
 * on every page the moment Android builds it. The app's JavaScript asks for it once, for the page there is
 * at that moment. After Android had built the page anew (display size or language changed, memory needed
 * elsewhere), Almari could be screenshotted until it was closed (23 December 2026).
 * Sheets take the flag over from the page.
 */
class AlmariClockPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    })
}
