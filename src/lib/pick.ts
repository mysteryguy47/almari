/**
 * Getting a file in: camera, photos, or files (PDF, Word, Excel...).
 * Returns what the file store needs; size and type are checked by the caller.
 */
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { AppState, Platform } from 'react-native';

import { ACCEPTED_MIME_TYPES, extensionOf } from '@/domain/validation';
import type { PickedFile } from '@/store/files';

import { photoName } from './photo-name';

/**
 * A name a picker made up: "05ebd93b-7ac8-44b3-a482-412aff0cf5aa.jpg", or the bare
 * media number Android's photo picker hands back ("28.jpg"). No use to a person.
 */
const MADE_UP_NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)(\.\w+)?$/i;

function fromImageAsset(asset: ImagePicker.ImagePickerAsset, fallbackName: string, { fromCamera = false } = {}): PickedFile {
  const mime = asset.mimeType ?? 'image/jpeg';
  // A camera photo has no name of its own (Android hands back a random one), so it is named by when it was taken.
  // The ending comes from the type, so a PNG from the gallery is not called .jpg.
  let name = !fromCamera && asset.fileName && !MADE_UP_NAME.test(asset.fileName) ? asset.fileName : fallbackName;
  if (!extensionOf(name)) name = `${name}.${mime.split('/')[1] === 'jpeg' ? 'jpg' : mime.split('/')[1] ?? 'jpg'}`;
  return { uri: asset.uri, name, mime, size: asset.fileSize ?? asset.file?.size, blob: asset.file };
}

/** One or more files (Photos and Files allow several at once), permission refused, or cancelled. */
export type PickResult = { files: PickedFile[] } | { denied: true } | null;

/** A picker was asked for and is not up yet: a second tap gets nothing (asked again, it would open two). */
let opening = false;

/**
 * Android answers only once the photo has been made smaller, or the file has come down from Drive:
 * seconds after the picker has closed. `onBack` hears when the person is back in Almari, with the answer
 * still to come. (A browser answers as soon as something is chosen.)
 * After Android has thrown Almari's page away behind a picker, the library takes that picker for still open:
 * it answers "cancelled" once without opening anything, and opens the next (23 Dec 2026). So it is asked again.
 */
async function opened<T extends { canceled: boolean }>(launch: () => Promise<T>, onBack?: () => void): Promise<T | null> {
  if (Platform.OS !== 'android') return launch();
  if (opening) return null;
  opening = true;
  let left = false;
  const watch = AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      left = true;
      opening = false;
    } else if (left) onBack?.();
  });
  try {
    const result = await launch();
    return result.canceled && !left && AppState.currentState === 'active' ? await launch() : result;
  } finally {
    watch.remove();
    if (!left) opening = false;
  }
}

export async function pickFromCamera(_limit?: number, onBack?: () => void): Promise<PickResult> {
  if (Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { denied: true };
  }
  const result = await opened(() => ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.7 }), onBack);
  if (!result || result.canceled || !result.assets?.[0]) return null;
  return { files: [fromImageAsset(result.assets[0], photoName(), { fromCamera: true })] };
}

/** Up to `limit` photos at once (a browser may hand back more: all are returned, so the caller can say what was left out). */
export async function pickFromPhotos(limit = 1, onBack?: () => void): Promise<PickResult> {
  const result = await opened(
    () => ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.8, allowsMultipleSelection: limit > 1, selectionLimit: limit, orderedSelection: true }),
    onBack,
  );
  if (!result || result.canceled || !result.assets?.length) return null;
  return { files: result.assets.map((a, i) => fromImageAsset(a, `${photoName()}-${i + 1}`)) };
}

/** Files at once (PDF, Word, Excel, photos): several when `limit` is over 1, all returned. */
export async function pickFromFiles(limit = 1, onBack?: () => void): Promise<PickResult> {
  const result = await opened(() => DocumentPicker.getDocumentAsync({ type: ACCEPTED_MIME_TYPES, copyToCacheDirectory: true, multiple: limit > 1 }), onBack);
  if (!result || result.canceled || !result.assets?.length) return null;
  return {
    files: result.assets.map((asset) => ({ uri: asset.uri, name: asset.name, mime: asset.mimeType, size: asset.size ?? asset.file?.size, blob: asset.file })),
  };
}
