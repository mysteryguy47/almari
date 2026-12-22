package expo.modules.almarireminders

import java.util.Calendar
import java.util.TimeZone
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MissedRemindersTest {
  private val india = TimeZone.getTimeZone("Asia/Kolkata")

  private fun at(day: Int, hour: Int, minute: Int = 0, month: Int = Calendar.DECEMBER, year: Int = 2026) =
    Calendar.getInstance(india).apply { clear(); set(year, month, day, hour, minute) }.timeInMillis

  private fun shown(due: Long, now: Long) = MissedReminders.worthShowing(due, now, india)

  @Test
  fun `a 9 am reminder is shown when the phone is switched on later that day`() {
    assertTrue(shown(at(22, 9), at(22, 9, 30)))
    assertTrue(shown(at(22, 9), at(22, 21, 59)))
    assertTrue(shown(at(22, 19), at(22, 20)))
  }

  @Test
  fun `one still to come is left to its alarm`() {
    assertFalse(shown(at(22, 19), at(22, 9, 30)))
    assertFalse(shown(at(23, 9), at(22, 9, 30)))
  }

  @Test
  fun `yesterday's is not shown, as its words would be wrong`() {
    assertFalse(shown(at(21, 19), at(22, 7)))
    assertFalse(shown(at(21, 9), at(22, 9, 30)))
    assertFalse(shown(at(22, 9, year = 2025), at(22, 9, 30)))
  }

  @Test
  fun `nothing is shown in quiet hours`() {
    assertFalse(shown(at(22, 19), at(22, 22)))
    assertFalse(shown(at(22, 19), at(22, 23, 30)))
  }

  @Test
  fun `the day is the phone's own day`() {
    // 9 am and 11:30 pm on the 22nd in India are the same day there, and different days in London.
    assertFalse(MissedReminders.worthShowing(at(22, 2), at(22, 9), TimeZone.getTimeZone("Europe/London")))
    assertTrue(shown(at(22, 2), at(22, 9)))
  }
}
