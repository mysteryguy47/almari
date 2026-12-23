/**
 * The link Almari was opened with (an invite, above all). Android starts a page it had taken down with the
 * same link again; only the phone's own side can tell (modules/almari-clock, OpeningLink).
 */
import { requireOptionalNativeModule } from 'expo';

const native = requireOptionalNativeModule<{ linkFollowed(): boolean }>('AlmariClock');

/** Asked whenever a link is about to be followed: has an earlier page followed it already? */
export function linkFollowed(): boolean {
  return native?.linkFollowed() ?? false;
}
