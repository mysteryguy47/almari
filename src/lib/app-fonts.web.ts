/**
 * The app's own fonts for the web, as WOFF2: the same glyphs as the TrueType files in
 * @expo-google-fonts, a third of the download (974 KB to 335 KB; report M12).
 * Made with scripts/make-web-fonts.sh when a font changes.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- font files are Metro assets, which only require() can name */
export const APP_FONTS = {
  AnekLatin_400Regular: require('../../assets/fonts/web/AnekLatin_400Regular.woff2'),
  AnekLatin_500Medium: require('../../assets/fonts/web/AnekLatin_500Medium.woff2'),
  AnekLatin_600SemiBold: require('../../assets/fonts/web/AnekLatin_600SemiBold.woff2'),
  AnekLatin_700Bold: require('../../assets/fonts/web/AnekLatin_700Bold.woff2'),
  Eczar_600SemiBold: require('../../assets/fonts/web/Eczar_600SemiBold.woff2'),
  Eczar_700Bold: require('../../assets/fonts/web/Eczar_700Bold.woff2'),
};
