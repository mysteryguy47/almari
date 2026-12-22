/**
 * Getting a file in: camera, photos, or files (PDF, Word, Excel...).
 * Returns what the file store needs; size and type are checked by the caller.
 */
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { AppState, Platform } from 'react-native';

import { ACCEPTED_MIME_TYPES, extensionOf } from '@/domain/validation';
import type { PickedFile } from '@/store/files';

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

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

/**
 * Android answers only once the photo has been made smaller, or the file has come down from Drive:
 * seconds after the picker has closed. `onBack` hears when the person is back in Almari, with the answer
 * still to come. (A browser answers as soon as something is chosen.)
 */
async function opened<T>(launch: () => Promise<T>, onBack?: () => void): Promise<T> {
  const back = AppState.addEventListener('change', (state) => {
    if (state === 'active' && Platform.OS === 'android') onBack?.();
  });
  try {
    return await launch();
  } finally {
    back.remove();
  }
}

export async function pickFromCamera(_limit?: number, onBack?: () => void): Promise<PickResult> {
  if (Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { denied: true };
  }
  const result = await opened(() => ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.7 }), onBack);
  if (result.canceled || !result.assets?.[0]) return null;
  return { files: [fromImageAsset(result.assets[0], `photo-${stamp()}`, { fromCamera: true })] };
}

/** Up to `limit` photos at once (a browser may hand back more: all are returned, so the caller can say what was left out). */
export async function pickFromPhotos(limit = 1, onBack?: () => void): Promise<PickResult> {
  const result = await opened(
    () => ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.8, allowsMultipleSelection: limit > 1, selectionLimit: limit, orderedSelection: true }),
    onBack,
  );
  if (result.canceled || !result.assets?.length) return null;
  return { files: result.assets.map((a, i) => fromImageAsset(a, `photo-${stamp()}-${i + 1}`)) };
}

/** Files at once (PDF, Word, Excel, photos): several when `limit` is over 1, all returned. */
export async function pickFromFiles(limit = 1, onBack?: () => void): Promise<PickResult> {
  const result = await opened(() => DocumentPicker.getDocumentAsync({ type: ACCEPTED_MIME_TYPES, copyToCacheDirectory: true, multiple: limit > 1 }), onBack);
  if (result.canceled || !result.assets?.length) return null;
  return {
    files: result.assets.map((asset) => ({ uri: asset.uri, name: asset.name, mime: asset.mimeType, size: asset.size ?? asset.file?.size, blob: asset.file })),
  };
}
