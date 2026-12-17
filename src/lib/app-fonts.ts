/** The app's own fonts. On a phone they are part of the app, as TrueType. The web uses WOFF2 (app-fonts.web.ts). */
import { AnekLatin_400Regular, AnekLatin_500Medium, AnekLatin_600SemiBold, AnekLatin_700Bold } from '@expo-google-fonts/anek-latin';
import { Eczar_600SemiBold, Eczar_700Bold } from '@expo-google-fonts/eczar';
import { useFonts } from 'expo-font';

export const APP_FONTS = { AnekLatin_400Regular, AnekLatin_500Medium, AnekLatin_600SemiBold, AnekLatin_700Bold, Eczar_600SemiBold, Eczar_700Bold };

export function useAppFonts(): [boolean, Error | null] {
  return useFonts(APP_FONTS);
}
