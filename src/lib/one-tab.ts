/**
 * One Almari at a time (see one-tab.web.ts). On a phone there is only one
 * app, so it simply loads.
 */
import { create } from 'zustand';

export type TabState = 'checking' | 'active' | 'elsewhere';

export const useTab = create<{ state: TabState }>()(() => ({ state: 'checking' }));

/** Loads the saved data. */
export async function startTab(load: () => Promise<void>): Promise<void> {
  await load();
  useTab.setState({ state: 'active' });
}

export async function openAlmariHere(): Promise<void> {
  // Only the web has other tabs.
}
