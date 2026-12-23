import { router, useNavigationContainerRef, useRouter } from 'expo-router';
import { NavigationContainerRefContext } from 'expo-router/react-navigation';
import { useContext, useEffect, useRef } from 'react';

/**
 * Keeps the way between Almari's pages working after Android has built its screen anew (the phone's
 * display size or language was changed). Android starts the new screen before it takes the old one down,
 * and expo-router has one `router` and one navigation ref for both: the old screen, going away, switches off
 * what the new one has just set up. The next tap that opened a page then closed Almari, or was lost and
 * Almari started again with its PIN (23 Dec 2026).
 *
 * So each screen notes the two that are its own. When a screen is noted and when one goes, those of the
 * newest are put back. Both moments are needed: expo-router is set up in a screen's first picture, but
 * Almari's root page comes only when Android has said where the edges of the screen are, and by then the
 * old screen has mostly gone already.
 */
type Router = typeof router;
type NavigationRef = ReturnType<typeof useNavigationContainerRef>;

interface Screen {
  router: Router;
  container: NavigationRef['current'];
}

/** The screens there are, oldest first: one, or two for a moment. */
const screens: { current: Screen }[] = [];

function handBack(ref: NavigationRef): void {
  const newest = screens.at(-1)?.current;
  // None: Almari is going, or its next screen is still to come and hands back what is its own.
  if (!newest) return;
  Object.assign(router, newest.router);
  ref.current ??= newest.container;
}

/** For the root page, which lives as long as its screen. */
export function useRouterKept(): void {
  const ownRouter = useRouter();
  const ownContainer = useContext(NavigationContainerRefContext) as NavigationRef['current'] | undefined;
  const ref = useNavigationContainerRef();
  const own = useRef<Screen>({ router: ownRouter, container: ownContainer ?? null });
  useEffect(() => {
    own.current = { router: ownRouter, container: ownContainer ?? null };
  });
  useEffect(() => {
    screens.push(own);
    handBack(ref);
    return () => {
      screens.splice(screens.indexOf(own), 1);
      // After all of the old screen's own clean-up, in whatever order React does it.
      void Promise.resolve().then(() => handBack(ref));
    };
  }, [ref]);
}
