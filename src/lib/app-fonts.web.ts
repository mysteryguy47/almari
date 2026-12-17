/**
 * The app's own fonts for the web, as WOFF2: the same glyphs as the TrueType files in
 * @expo-google-fonts, a third of the download (974 KB to 335 KB; report M12).
 * Made with scripts/make-web-fonts.sh when a font changes.
 *
 * Eczar's Devanagari and Greek are four fifths of its file, and most screens show only English.
 * The app waits only for its Latin part (16 KB instead of 80); the whole file is a second face of
 * the same family that the browser fetches only when text needs one of its other letters, such as
 * a name written in Hindi (re-test N30). The first screen's files are also named in the page, so
 * they download alongside the app's script (scripts/web-preload.mjs).
 */
/* eslint-disable @typescript-eslint/no-require-imports -- font files are Metro assets, which only require() can name */
import { Asset } from 'expo-asset';
import { useFonts } from 'expo-font';
import { useLayoutEffect } from 'react';

export const APP_FONTS = {
  AnekLatin_400Regular: require('../../assets/fonts/web/AnekLatin_400Regular.woff2'),
  AnekLatin_500Medium: require('../../assets/fonts/web/AnekLatin_500Medium.woff2'),
  AnekLatin_600SemiBold: require('../../assets/fonts/web/AnekLatin_600SemiBold.woff2'),
  AnekLatin_700Bold: require('../../assets/fonts/web/AnekLatin_700Bold.woff2'),
  Eczar_600SemiBold: require('../../assets/fonts/web/Eczar_600SemiBold.latin.woff2'),
  Eczar_700Bold: require('../../assets/fonts/web/Eczar_700Bold.latin.woff2'),
};

const WHOLE_ECZAR = {
  Eczar_600SemiBold: require('../../assets/fonts/web/Eczar_600SemiBold.woff2'),
  Eczar_700Bold: require('../../assets/fonts/web/Eczar_700Bold.woff2'),
};

/** Everything Eczar has outside its Latin part (the MORE list in scripts/make-web-fonts.sh). */
export const MORE_RANGE = 'U+0370-03FF, U+0900-097F, U+1F00-1FFF, U+200C-200D, U+25CC, U+534D, U+A8E0-A8FF';

const MORE_FACES_ID = 'almari-more-fonts';

/**
 * The whole Eczar files, for MORE_RANGE only. Added after expo-font's own rules, so for those
 * letters the browser looks here first and does not depend on falling back from the Latin part.
 */
export function addWholeEczar(): void {
  if (typeof document === 'undefined' || document.getElementById(MORE_FACES_ID)) return;
  const style = document.createElement('style');
  style.id = MORE_FACES_ID;
  style.textContent = Object.entries(WHOLE_ECZAR)
    .map(([family, file]) => `@font-face{font-family:${JSON.stringify(family)};src:url(${JSON.stringify(Asset.fromModule(file).uri)}) format("woff2");unicode-range:${MORE_RANGE};font-display:swap}`)
    .join('\n');
  document.head.appendChild(style);
}

export function useAppFonts(): [boolean, Error | null] {
  const [loaded, error] = useFonts(APP_FONTS);
  // Before the first screen is drawn: expo-font has added its rules by now.
  useLayoutEffect(() => {
    if (loaded || error) addWholeEczar();
  }, [loaded, error]);
  return [loaded, error];
}
