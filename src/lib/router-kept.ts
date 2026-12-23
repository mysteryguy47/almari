import { router, useNavigationContainerRef, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';

/**
 * Keeps the way between Almari's pages working after Android has built its screen anew (the phone's
 * display size or language was changed). Android starts the new screen before it takes the old one down,
 * and expo-router has one `router` and one navigation ref for both: the old screen, going away, switched off
 * what the new one had just set up. The next tap that opened a page then closed Almari, or was lost and
 * Almari started again with its PIN (23 Dec 2026).
 *
 * So each screen notes the two that are its own, and when one goes, those of the newest still there are put back.
 */
type NavigationRef = ReturnType<typeof useNavigationContainerRef>;

interface Screen {
  router: () => typeof router;
  container: NavigationRef['current'];
}

/** The screens there are, oldest first: one, or two for a moment. */
const screens: Screen[] = [];

function handBack(ref: NavigationRef): void {
  const newest = screens.at(-1);
  // None: Almari is going, or its next screen is still to come and sets up its own.
  if (!newest) return;
  Object.assign(router, newest.router());
  ref.current ??= newest.container;
}

/** For the root page, which lives as long as its screen. */
export function useRouterKept(): void {
  const own = useRouter();
  const ref = useNavigationContainerRef();
  const latest = useRef(own);
  useEffect(() => {
    latest.current = own;
  });
  useEffect(() => {
    const mine: Screen = { router: () => latest.current, container: ref.current };
    screens.push(mine);
    return () => {
      screens.splice(screens.indexOf(mine), 1);
      // After all of the old screen's own clean-up, in whatever order React does it.
      void Promise.resolve().then(() => handBack(ref));
    };
  }, [ref]);
}
