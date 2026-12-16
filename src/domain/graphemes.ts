/**
 * Text split into what a reader sees as one character: an emoji with its
 * skin tone or family joiners, a flag, a letter with its vowel signs. Cutting
 * by code unit instead splits 🐕 into half a surrogate pair ("B�").
 */
const Segmenter = (Intl as { Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter;
const segmenter = Segmenter ? new Segmenter(undefined, { granularity: 'grapheme' }) : undefined;

// Where Intl.Segmenter is missing (some phone JavaScript engines): flags, emoji
// sequences, and a letter with its combining marks, joiners and viramas.
const FALLBACK = /\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|️|⃣|\p{M})*(?:‍\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|️|\p{M})*)*|\r\n|[^\p{M}](?:\p{M}|‌|‍)*|[\s\S]/gu;

export function graphemes(text: string): string[] {
  if (segmenter) return Array.from(segmenter.segment(text), (s) => s.segment);
  return text.match(FALLBACK) ?? [];
}

/** True when a word has at least one letter (not only emoji, digits or marks). */
export const hasLetter = (word: string) => /\p{L}/u.test(word);
