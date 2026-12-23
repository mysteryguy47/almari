/** A browser keeps the page open behind its picker, so there is no form to write down (see paper-draft.ts). */
import type { Family, ID } from '@/domain/types';
import type { PickedFile } from '@/store/files';

import type { PaperDraft } from './paper-draft';
import type { PickResult } from './pick';

export type { PaperDraft } from './paper-draft';

export async function dropDraft(): Promise<void> {}

/** At once: Safari opens a picker only straight from the tap. */
export function withDraft(
  _draft: Omit<PaperDraft, 'at' | 'before'>, _here: () => boolean, pick: (onBack: () => void) => Promise<PickResult>,
): Promise<PickResult> {
  return pick(() => undefined);
}

export async function draftWaiting(): Promise<PaperDraft | undefined> {
  return undefined;
}

export async function bringDraftBack(_here: { family: Family; viewerId: ID } | undefined, _open: (params: Record<string, string>) => void): Promise<void> {}

export function draftFor(_at: string | undefined): PaperDraft | undefined {
  return undefined;
}

export function claimDraft(_draft: PaperDraft): boolean {
  return false;
}

export function takeLate(_draft: PaperDraft, _take: (files: PickedFile[]) => void): () => void {
  return () => undefined;
}

export function stillThere(_uri: string): boolean {
  return true;
}

export async function photoTaken(_draft: PaperDraft): Promise<PickedFile | undefined> {
  return undefined;
}
