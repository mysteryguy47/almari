/**
 * Almari reloads its own page to lock it, and when another tab takes over. With unsaved text in a form
 * the browser asked "Reload site?" first (components/LeaveGuard wants that for the person's own
 * reload), and Cancel there left Almari open without the PIN, or open in a tab that no longer saves
 * (23 Dec 2026). This listener is there before any form's, and keeps the question from being asked.
 */
let ours = false;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(
    'beforeunload',
    (event) => {
      if (ours) event.stopImmediatePropagation();
    },
    { capture: true },
  );
}

/** Reloads now, whatever is on the page. Save first. */
export function reloadNow(): void {
  ours = true;
  location.reload();
}
