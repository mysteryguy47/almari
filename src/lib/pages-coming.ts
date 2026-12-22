/**
 * Pages on their way into a form. Android makes a photo smaller, or fetches a file from Drive, only after
 * its own screen has closed, and a very big photo is made smaller here: for seconds the form stands open
 * without that page. Save kept the paper without it and said nothing (23 Dec 2026). So the form shows the
 * wait, and saves after it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** A wait this short is not shown: nothing was chosen, or the page is here already. */
const SHOWN_AFTER_MS = 150;

export function usePagesComing() {
  /** Each page asked for, and whether the wait for it has begun. */
  const pages = useRef(new Map<symbol, boolean>());
  const [waiting, setWaiting] = useState(false);
  const any = useCallback(() => [...pages.current.values()].some(Boolean), []);
  const show = useCallback(() => setWaiting(any()), [any]);

  /** A picker is opening. Not a wait yet: a browser may never say that nothing was chosen. */
  const expect = useCallback((): symbol => {
    const page = Symbol('page');
    pages.current.set(page, false);
    return page;
  }, []);
  /** Nobody waits for it any more once the wait was given up, or the form was left. */
  const wanted = useCallback((page: symbol) => pages.current.has(page), []);
  /** Something was chosen, and it is not here yet. */
  const begin = useCallback((page: symbol) => {
    if (!pages.current.has(page)) return;
    pages.current.set(page, true);
    setTimeout(show, SHOWN_AFTER_MS);
  }, [show]);
  const end = useCallback((page: symbol) => {
    pages.current.delete(page);
    show();
  }, [show]);
  /** Stop waiting: what comes after all is left out. */
  const drop = useCallback(() => {
    pages.current.clear();
    show();
  }, [show]);
  useEffect(() => drop, [drop]);

  return { waiting, any, expect, wanted, begin, end, drop };
}
