import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';

import { NOT_ARRIVED } from '@/lib/arrive';

import { buildPackPdf, buildPrintSheet, INDIC_SCRIPTS, type IndicScript, scriptRuns, type ScriptFontLoader } from '../pdf';

// Jest cannot run import(); hand pdf.ts the same fontkit through require.
jest.mock('../pdf-fontkit', () => {
  const actual = jest.requireActual('../pdf-fontkit');
  return { ...actual, loadFontkit: async () => actual.adaptFontkit(jest.requireActual('fontkit')) };
});

const NAMES: Record<IndicScript, string> = {
  devanagari: 'Devanagari', bengali: 'Bengali', gurmukhi: 'Gurmukhi', gujarati: 'Gujarati', oriya: 'Oriya',
  tamil: 'Tamil', telugu: 'Telugu', kannada: 'Kannada', malayalam: 'Malayalam',
};
const loaded: string[] = [];
const fonts: ScriptFontLoader = async (script, bold) => {
  loaded.push(`${script}:${bold}`);
  const weight = bold ? '700Bold' : '400Regular';
  return new Uint8Array(readFileSync(join(__dirname, '../../../node_modules/@expo-google-fonts', `noto-sans-${script}`, weight, `NotoSans${NAMES[script]}_${weight}.ttf`)));
};

const LINES = [
  'सरला अय्यर', // Hindi
  'ক্ষিতীশ রায়', // Bengali
  'ਗੁਰਪ੍ਰੀਤ ਕੌਰ', // Punjabi
  'પ્રિયંકા શાહ', // Gujarati
  'ଶ୍ରୀକାନ୍ତ ମହାନ୍ତି', // Odia
  'கிருஷ்ணன் ஸ்ரீநிவாசன்', // Tamil
  'శ్రీనివాస్ రెడ్డి', // Telugu
  'ಕೃಷ್ಣಮೂರ್ತಿ ಹೆಗ್ಡೆ', // Kannada
  'ശ്രീക്കുട്ടി നായർ', // Malayalam
];

beforeEach(() => {
  loaded.length = 0;
});

describe('PDFs in the scripts of India', () => {
  it('splits a line into runs of one script, keeping spaces, digits and dandas sensible', () => {
    expect(scriptRuns('Hospital admission: सरला अय्यर')).toEqual([
      { script: 'latin', text: 'Hospital admission: ' },
      { script: 'devanagari', text: 'सरला' },
      { script: 'latin', text: ' ' },
      { script: 'devanagari', text: 'अय्यर' },
    ]);
    expect(scriptRuns('আমার নাম।')).toEqual([
      { script: 'bengali', text: 'আমার' },
      { script: 'latin', text: ' ' },
      { script: 'bengali', text: 'নাম।' },
    ]);
    expect(scriptRuns('क्ष‍ि').map((r) => r.script)).toEqual(['devanagari']);
  });

  it('prints every script with its own font, loading only the ones used', async () => {
    const bytes = await buildPackPdf(
      {
        title: 'Hospital admission',
        person: 'सरला अय्यर',
        familyName: 'Iyer परिवार 🏠',
        generatedOn: '14 Dec 2026',
        checklist: LINES.map((label) => ({ label, done: true })),
        docs: [],
      },
      fonts,
    );
    expect([...new Set(loaded)].sort()).toEqual([...INDIC_SCRIPTS.map((s) => `${s}:false`), 'devanagari:true'].sort());
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const fontNames = pdf.context
      .enumerateIndirectObjects()
      .map(([, obj]) => (obj instanceof PDFDict ? obj.get(PDFName.of('BaseFont')) : undefined))
      .filter(Boolean)
      .map(String)
      .join(' ');
    for (const s of INDIC_SCRIPTS) expect(fontNames).toContain(`NotoSans${NAMES[s]}`);
    // Only the letters used are embedded: far smaller than nine whole fonts (about 1.3 MB).
    expect(bytes.length).toBeLessThan(250_000);
    if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, bytes);
  });

  it('without fonts, prints "?" as before and never fails', async () => {
    const bytes = await buildPrintSheet([{ title: 'सरला का आधार', front: { kind: 'missing', reason: 'No photo' } }], 'परिवार');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  it('a font that cannot be read falls back to "?" for that script only', async () => {
    const broken: ScriptFontLoader = async (script, bold) => (script === 'tamil' ? new Uint8Array([1, 2, 3]) : fonts(script, bold));
    const bytes = await buildPackPdf({ title: 'Pack', person: 'கிருஷ்ணன் सरला', familyName: 'F', generatedOn: 'today', checklist: [], docs: [] }, broken);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
});

describe('letters that come over the internet (web)', () => {
  it('23 Dec 2026: when they do not arrive, no paper full of "????" is made; it says so', async () => {
    const offline: ScriptFontLoader = async () => {
      throw new Error(NOT_ARRIVED);
    };
    const pack = { title: 'Bank KYC', familyName: 'Iyer', generatedOn: 'today', checklist: [], docs: [] };
    await expect(buildPackPdf({ ...pack, person: 'सरला अय्यर' }, offline)).rejects.toThrow(NOT_ARRIVED);
    // A name in English letters needs none of them.
    await expect(buildPackPdf({ ...pack, person: 'Sarala Iyer' }, offline)).resolves.toBeInstanceOf(Uint8Array);
  });
});

describe('the lazily loaded PDF builders (report M12)', () => {
  it('count cards per page the same as the real builder', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    expect(require('@/lib/pdf-lazy').CARDS_PER_PAGE).toBe(require('@/domain/pdf').CARDS_PER_PAGE);
  });
});
