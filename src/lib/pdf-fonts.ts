/**
 * The fonts PDFs use for India's scripts (Noto Sans, regular and bold),
 * bundled with the app and read only when a PDF has text in that script, so
 * a name like सरला अय्यर prints as itself, not "?????".
 */
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import type { IndicScript, ScriptFontLoader } from '@/domain/pdf';

import { arrive } from './arrive';

const FONTS: Record<IndicScript, [regular: number, bold: number]> = {
  devanagari: [
    require('@expo-google-fonts/noto-sans-devanagari/400Regular/NotoSansDevanagari_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-devanagari/700Bold/NotoSansDevanagari_700Bold.ttf'),
  ],
  bengali: [
    require('@expo-google-fonts/noto-sans-bengali/400Regular/NotoSansBengali_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-bengali/700Bold/NotoSansBengali_700Bold.ttf'),
  ],
  gurmukhi: [
    require('@expo-google-fonts/noto-sans-gurmukhi/400Regular/NotoSansGurmukhi_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-gurmukhi/700Bold/NotoSansGurmukhi_700Bold.ttf'),
  ],
  gujarati: [
    require('@expo-google-fonts/noto-sans-gujarati/400Regular/NotoSansGujarati_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-gujarati/700Bold/NotoSansGujarati_700Bold.ttf'),
  ],
  oriya: [
    require('@expo-google-fonts/noto-sans-oriya/400Regular/NotoSansOriya_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-oriya/700Bold/NotoSansOriya_700Bold.ttf'),
  ],
  tamil: [
    require('@expo-google-fonts/noto-sans-tamil/400Regular/NotoSansTamil_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-tamil/700Bold/NotoSansTamil_700Bold.ttf'),
  ],
  telugu: [
    require('@expo-google-fonts/noto-sans-telugu/400Regular/NotoSansTelugu_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-telugu/700Bold/NotoSansTelugu_700Bold.ttf'),
  ],
  kannada: [
    require('@expo-google-fonts/noto-sans-kannada/400Regular/NotoSansKannada_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-kannada/700Bold/NotoSansKannada_700Bold.ttf'),
  ],
  malayalam: [
    require('@expo-google-fonts/noto-sans-malayalam/400Regular/NotoSansMalayalam_400Regular.ttf'),
    require('@expo-google-fonts/noto-sans-malayalam/700Bold/NotoSansMalayalam_700Bold.ttf'),
  ],
};

const loaded = new Map<string, Promise<Uint8Array | null>>();

async function read(module: number): Promise<Uint8Array | null> {
  const [asset] = await Asset.loadAsync(module);
  const uri = asset.localUri ?? asset.uri;
  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`The font answered ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
  return new File(uri).bytes();
}

export const pdfFonts: ScriptFontLoader = (script, bold) => {
  const key = `${script}:${bold}`;
  let bytes = loaded.get(key);
  if (!bytes) {
    const font = FONTS[script][bold ? 1 : 0];
    bytes = arrive(() => read(font)).catch((e) => {
      loaded.delete(key);
      // On the web it comes over the internet: said, and made again, rather than a paper full of "????" (23 Dec 2026).
      if (Platform.OS === 'web') throw e;
      console.warn('Could not load the PDF font for', script, e);
      return null;
    });
    loaded.set(key, bytes);
  }
  return bytes;
};
