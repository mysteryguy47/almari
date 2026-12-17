package expo.modules.almariclock

import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The PIN wait's clock (re-test N10): milliseconds since the phone started, counting deep sleep.
 * Changing the phone's date or time does not move it, so it cannot cut a wait short.
 */
class AlmariClockModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AlmariClock")

    Function("elapsedRealtime") {
      SystemClock.elapsedRealtime().toDouble()
    }
  }
}
