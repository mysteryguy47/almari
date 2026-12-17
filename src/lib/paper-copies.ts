/**
 * Which round of unlocked paper copies is current (re-test N14). On a phone, the copies made to
 * show papers are cleared when the app locks; each clearing starts a new round, so an image shown
 * after the PIN loads a fresh copy under a new name and never points at one that was cleared.
 */
import { create } from 'zustand';

export const usePaperCopies = create<{ round: number; next(): void }>((set) => ({
  round: 0,
  next: () => set((s) => ({ round: s.round + 1 })),
}));
