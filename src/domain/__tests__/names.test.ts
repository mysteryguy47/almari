import { initials } from '../access';
import { familyNameSuggestions, surnameOf } from '../family-rules';
import { graphemes } from '../graphemes';

const CASES: [string, string[]][] = [
  ['Bruno 🐕', ['B', 'r', 'u', 'n', 'o', ' ', '🐕']],
  ['👨‍👩‍👧 Ghar', ['👨‍👩‍👧', ' ', 'G', 'h', 'a', 'r']],
  ['🇮🇳👍🏽', ['🇮🇳', '👍🏽']],
  ['क्षिति', graphemes('क्षिति')], // whatever the engine says; checked below to keep marks with letters
];

describe('names with emoji and Indian scripts (report L3, L4)', () => {
  it('splits text into whole characters, never half an emoji', () => {
    for (const [text, parts] of CASES) expect(graphemes(text)).toEqual(parts);
    for (const g of graphemes('सरला अय्यर க்ருஷ்ணன்')) expect(/^[ा-्ா-்]/.test(g)).toBe(false);
  });

  it('the fallback without Intl.Segmenter splits the same way', () => {
    const original = (Intl as { Segmenter?: unknown }).Segmenter;
    delete (Intl as { Segmenter?: unknown }).Segmenter;
    try {
      jest.isolateModules(() => {
        const { graphemes: fallback } = jest.requireActual('../graphemes') as typeof import('../graphemes');
        for (const [text, parts] of CASES.slice(0, 3)) expect(fallback(text)).toEqual(parts);
        expect(fallback('सरला')).toEqual(['स', 'र', 'ला']);
        expect(fallback('கிருஷ்ணன்').join('')).toBe('கிருஷ்ணன்');
        for (const g of fallback('सरला अय्यर க்ருஷ்ணன்')) expect(/^[ा-्ா-்]/.test(g)).toBe(false);
      });
    } finally {
      (Intl as { Segmenter?: unknown }).Segmenter = original;
    }
  });

  it('initials never show a broken character', () => {
    expect(initials('Bruno 🐕')).toBe('BR');
    expect(initials('🐕 Bruno Kapoor')).toBe('BK');
    expect(initials('🐕')).toBe('🐕');
    expect(initials('👨‍👩‍👧')).toBe('👨‍👩‍👧');
    expect(initials('Ananya Sharma')).toBe('AS');
    expect(initials('सरला अय्यर')).toBe('सअ');
    expect(initials('  ')).toBe('?');
    for (const name of ['Bruno 🐕', '🐶 Moti', 'Tara 👧🏽 Rao']) expect(initials(name)).not.toMatch(/[\uD800-\uDFFF]/);
  });

  it('family names skip initials and emoji, and speak the surname’s own script', () => {
    expect(familyNameSuggestions('Lakshmi R')).toEqual(["Lakshmi's", 'Lakshmi Parivaar', 'Lakshmi Family']);
    expect(surnameOf('K.S. Ramaswamy')).toBe('Ramaswamy');
    expect(surnameOf('Ramaswamy K.S.')).toBe('Ramaswamy');
    expect(surnameOf('Lakshmi KR')).toBe('Lakshmi');
    expect(surnameOf('Bruno 🐕')).toBe('Bruno');
    expect(surnameOf('R')).toBe('R'); // nothing else to go on
    expect(familyNameSuggestions('Ayush Khurana')).toEqual(["Khurana's", 'Khurana Parivaar', 'Khurana Family']);
    expect(familyNameSuggestions('सरला अय्यर')).toEqual(['अय्यर परिवार', 'अय्यर Family']);
    expect(familyNameSuggestions('கிருஷ்ணன் ஐயர்')).toEqual(['ஐயர் குடும்பம்', 'ஐயர் Family']);
    expect(familyNameSuggestions('ক্ষিতীশ রায়')).toEqual(['রায় পরিবার', 'রায় Family']);
    expect(familyNameSuggestions('أحمد خان')).toEqual(['خان Family']);
    expect(familyNameSuggestions('🐕')).toEqual([]);
  });
});
