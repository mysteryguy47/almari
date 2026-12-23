/**
 * A paper being added, written down while Android's camera or a file picker is in front.
 *
 * A phone short of memory closes Almari behind the camera. Almari then opened on Home again, and the form,
 * its pages and the photo just taken were gone without a word (23 December 2026). So the form is written
 * down before a picker opens, encrypted like everything Almari keeps on the phone, and thrown away once the
 * person is back in it. One that is still there at the next start was closed by Android: the form opens
 * again with it, behind the PIN, and with the photo, which the camera has left in the app's cache.
 *
 * A browser keeps the page open behind its picker: nothing to write down there (paper-draft.web.ts).
 */
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { Family, ID } from '@/domain/types';
import type { PickedFile } from '@/store/files';
import { kv } from '@/store/kv';

import { photoName } from './photo-name';
import type { PickResult } from './pick';

const NAME = 'paper-draft';
/** After an hour nobody expects the form any more. */
const WORTH_MS = 60 * 60_000;
/** A picker never waits longer than this for the writing. */
const WRITE_MS = 1000;
/** Where expo-image-picker has the camera write its photo. */
const CAMERA_FOLDER = 'ImagePicker';

export interface PaperDraft<Form = unknown> {
  /** When the picker opened. */
  at: number;
  camera: boolean;
  /** What lay in the camera's folder then. What came after is the photo. */
  before: string[];
  familyId: ID;
  viewerId: ID;
  /** How the form was opened. */
  params: Record<string, string>;
  /** What it held. */
  form: Form;
}

/** The form a picker was opened from, until the person is back in it. `here`: it is still on the page. */
let asking: { at: number; here: () => boolean } | undefined;
/** Read at this start, for the form that opens again. */
let waiting: PaperDraft | undefined;
/** Files that came after Android had thrown the asking form away, and the form that opened in its place. */
let late: { at: number; files: PickedFile[] } | undefined;
let inItsPlace: { at: number; take: (files: PickedFile[]) => void } | undefined;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function cameraFiles(): File[] {
  const folder = new Directory(Paths.cache, CAMERA_FOLDER);
  return folder.exists ? folder.list().filter((f): f is File => f instanceof File) : [];
}

export async function dropDraft(): Promise<void> {
  asking = waiting = undefined;
  await kv.removeItem(NAME).catch(() => undefined);
}

async function write(draft: Omit<PaperDraft, 'before'>): Promise<void> {
  try {
    await kv.setItem(NAME, JSON.stringify({ ...draft, before: cameraFiles().map((f) => f.name) } satisfies PaperDraft));
    // It took so long that the person was back before it.
    if (asking?.at !== draft.at) await kv.removeItem(NAME);
  } catch (e) {
    console.warn('Could not write the form down', e);
  }
}

/**
 * Opens a picker with the form written down until the person is back in it (`pick` says so with its
 * argument, or by answering). The picker opens even if nothing can be written.
 * Files that come when the form is already gone (Android's file picker hands them to the page it has
 * built anew) go to the form that opens in its place; the old one gets nothing.
 */
export async function withDraft(
  draft: Omit<PaperDraft, 'at' | 'before'>, here: () => boolean, pick: (onBack: () => void) => Promise<PickResult>,
): Promise<PickResult> {
  // A second tap, before the first picker is up.
  if (asking?.here()) return null;
  const at = Date.now();
  asking = { at, here };
  const back = () => {
    if (asking?.at === at && here()) void dropDraft();
  };
  await Promise.race([write({ ...draft, at }), pause(WRITE_MS)]);
  try {
    const result = await pick(back);
    if (here() || !result || !('files' in result)) return result;
    if (inItsPlace?.at === at) inItsPlace.take(result.files);
    else if (asking?.at === at || waiting?.at === at) late = { at, files: result.files };
    else return result;
    return null;
  } finally {
    back();
  }
}

/** The form that Android closed behind a picker, if there is one. */
export async function draftWaiting(now = Date.now()): Promise<PaperDraft | undefined> {
  try {
    const text = await kv.getItem(NAME);
    if (!text) return undefined;
    const draft = JSON.parse(text) as PaperDraft;
    if (Math.abs(now - draft.at) <= WORTH_MS) return draft;
  } catch (e) {
    console.warn('Could not read the form written down', e);
  }
  await dropDraft();
  return undefined;
}

/** At start: opens that form again, for the same person in the same family. */
export async function bringDraftBack(here: { family: Family; viewerId: ID } | undefined, open: (params: Record<string, string>) => void): Promise<void> {
  const draft = await draftWaiting();
  if (!draft) return;
  const paper = draft.params.id;
  const same = here && here.family.id === draft.familyId && here.viewerId === draft.viewerId;
  if (!same || (paper && !here.family.documents.some((d) => d.id === paper && !d.deletedAt))) return dropDraft();
  waiting = draft;
  for (let tries = 1; ; tries++) {
    try {
      return open({ ...draft.params, draft: String(draft.at) });
    } catch (e) {
      // Just after Android has built the page anew the router may not be there yet (navigation-guard).
      if (tries === 10) throw e;
      await pause(200);
    }
  }
}

/** The form, as it is built, asks for what it held (`at`: its `draft` parameter). */
export function draftFor(at: string | undefined): PaperDraft | undefined {
  return at && String(waiting?.at) === at ? waiting : undefined;
}

/** That form asks, once, to bring in what the picker left: it may draw itself anew later. */
export function claimDraft(draft: PaperDraft): boolean {
  const first = waiting === draft;
  if (first) waiting = undefined;
  return first;
}

/** For the form that opened again: files that come only now. Returns what stops it. */
export function takeLate(draft: PaperDraft, take: (files: PickedFile[]) => void): () => void {
  const mine = { at: draft.at, take };
  inItsPlace = mine;
  if (late?.at === draft.at) take(late.files);
  late = undefined;
  return () => {
    if (inItsPlace === mine) inItsPlace = undefined;
  };
}

/** Android clears an app's cache when space runs out: a page picked before may be gone. */
export function stillThere(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

/** The photo the camera took while Almari was closed: upright and smaller, as the picker would have handed it over. */
export async function photoTaken(draft: PaperDraft): Promise<PickedFile | undefined> {
  if (!draft.camera) return undefined;
  const [taken] = cameraFiles()
    // A camera closed without a photo leaves its file empty.
    .filter((f) => !draft.before.includes(f.name) && !!f.size)
    .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0));
  if (!taken) return undefined;
  const saved = await (await ImageManipulator.manipulate(taken.uri).renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.7 });
  taken.delete();
  return { uri: saved.uri, name: `${photoName()}.jpg`, mime: 'image/jpeg', size: new File(saved.uri).size ?? undefined };
}
