/**
 * PDFs made on the phone (pdf-lib, no server): situation packs as one file,
 * and print-ready sheets with cards at their true size (85.6 × 54 mm) so the
 * photocopy shop prints them right first time.
 */
import { NOT_ARRIVED } from '@/lib/arrive';

import { loadFontkit } from './pdf-fontkit';
import {
  beginText, endText, PDFDocument, PDFHexString, popGraphicsState, pushGraphicsState, rgb, setFillingRgbColor, setFontAndSize,
  setTextMatrix, showText, StandardFonts, type PDFFont, type PDFImage, type PDFPage, type RGB,
} from 'pdf-lib';

const MM = 72 / 25.4;
export const A4 = { width: 210 * MM, height: 297 * MM };
export const CARD = { width: 85.6 * MM, height: 54 * MM };
const MARGIN = 14 * MM;
const INK = rgb(0.11, 0.1, 0.09);
const SOFT = rgb(0.4, 0.38, 0.34);
const LINE = rgb(0.8, 0.77, 0.7);

export type PdfSource =
  | { kind: 'image'; bytes: Uint8Array; mime: string }
  | { kind: 'pdf'; bytes: Uint8Array }
  | { kind: 'missing'; reason: string };

export interface PackPdfDoc {
  title: string;
  number?: string;
  sources: PdfSource[];
}

export interface PackPdfInput {
  title: string;
  person: string;
  familyName: string;
  generatedOn: string;
  checklist: { label: string; done: boolean; optional?: boolean; hidden?: boolean }[];
  docs: PackPdfDoc[];
}

const REPLACEMENTS: Record<string, string> = { '₹': 'Rs. ', ' ': ' ', ' ': ' ' };

/** Emoji (and the joiners and selectors inside them) are left out of PDFs rather than printed as "?". */
const EMOJI = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\uFE0E\uFE0F\u200D\u20E3]/u;

/** Standard PDF fonts cannot draw every character (Hindi, ₹); replace what they cannot. */
export function safeText(font: PDFFont, text: string): string {
  let out = '';
  for (const ch of Array.from(text)) {
    if (EMOJI.test(ch)) continue;
    const replaced = REPLACEMENTS[ch] ?? ch;
    try {
      font.encodeText(replaced);
      out += replaced;
    } catch {
      out += '?';
    }
  }
  return out;
}

// ---------------------------------------------------------------- Indian scripts

/** The scripts of India's languages that PDFs can print, each with its own Noto font. */
export type IndicScript = 'devanagari' | 'bengali' | 'gurmukhi' | 'gujarati' | 'oriya' | 'tamil' | 'telugu' | 'kannada' | 'malayalam';

export const INDIC_SCRIPTS: IndicScript[] = ['devanagari', 'bengali', 'gurmukhi', 'gujarati', 'oriya', 'tamil', 'telugu', 'kannada', 'malayalam'];

const SCRIPT_BLOCKS: [IndicScript, number, number][] = [
  ['devanagari', 0x0900, 0x097f],
  ['bengali', 0x0980, 0x09ff],
  ['gurmukhi', 0x0a00, 0x0a7f],
  ['gujarati', 0x0a80, 0x0aff],
  ['oriya', 0x0b00, 0x0b7f],
  ['tamil', 0x0b80, 0x0bff],
  ['telugu', 0x0c00, 0x0c7f],
  ['kannada', 0x0c80, 0x0cff],
  ['malayalam', 0x0d00, 0x0d7f],
  ['devanagari', 0xa8e0, 0xa8ff], // Devanagari Extended
];

/**
 * A font file for a script, regular or bold, or null when it cannot be had.
 * The app passes one in (the fonts are bundled with it); without one, those
 * letters print as "?" as before.
 */
export type ScriptFontLoader = (script: IndicScript, bold: boolean) => Promise<Uint8Array | null>;

type RunScript = IndicScript | 'latin';

function scriptOf(cp: number): RunScript | 'inherit' {
  // Joiners and combining marks belong with the letter before them.
  if (cp === 0x200c || cp === 0x200d || (cp >= 0x0300 && cp <= 0x036f)) return 'inherit';
  // The danda (। ॥) is shared by several scripts: it follows the run it ends.
  if (cp === 0x0964 || cp === 0x0965) return 'inherit';
  for (const [script, from, to] of SCRIPT_BLOCKS) if (cp >= from && cp <= to) return script;
  return 'latin';
}

/** A line split into runs of one script each, to draw each with its own font. */
export function scriptRuns(text: string): { script: RunScript; text: string }[] {
  const runs: { script: RunScript; text: string }[] = [];
  for (const ch of Array.from(text)) {
    const found = scriptOf(ch.codePointAt(0)!);
    const last = runs[runs.length - 1];
    const script = found === 'inherit' ? (last?.script ?? 'latin') : found;
    if (last && last.script === script) last.text += ch;
    else runs.push({ script, text: ch });
  }
  return runs;
}

/**
 * Draws text in any of India's scripts: Latin in Helvetica, each Indian
 * script in its Noto font, embedded the first time a PDF needs it and cut
 * down to the letters used (fontkit shapes the conjuncts and vowel signs).
 */
class PdfText {
  private readonly cache = new Map<string, Promise<PDFFont | null>>();
  private fontkitReady?: Promise<void>;

  private constructor(
    private readonly pdf: PDFDocument,
    private readonly font: PDFFont,
    private readonly bold: PDFFont,
    private readonly loader?: ScriptFontLoader,
  ) {}

  static async create(pdf: PDFDocument, loader?: ScriptFontLoader): Promise<PdfText> {
    return new PdfText(pdf, await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold), loader);
  }

  private scriptFont(script: IndicScript, bold: boolean): Promise<PDFFont | null> {
    const key = `${script}:${bold}`;
    let font = this.cache.get(key);
    if (!font) {
      font = (async () => {
        try {
          const bytes = await this.loader?.(script, bold);
          if (!bytes) return null;
          // fontkit is loaded only when a PDF has text in an Indian script.
          if (!this.fontkitReady) this.fontkitReady = loadFontkit().then((fk) => this.pdf.registerFontkit(fk));
          await this.fontkitReady;
          return await this.pdf.embedFont(bytes, { subset: true });
        } catch (e) {
          if (e instanceof Error && e.message === NOT_ARRIVED) throw e;
          console.warn('PDF font for', script, 'could not be used', e);
          return null;
        }
      })();
      this.cache.set(key, font);
    }
    return font;
  }

  /** Draws one line from (x, y); returns its width. */
  async draw(page: PDFPage, text: string, at: { x: number; y: number; size: number; bold?: boolean; color: RGB }): Promise<number> {
    let x = at.x;
    for (const run of scriptRuns(text)) {
      let font = at.bold ? this.bold : this.font;
      let drawn: string;
      if (run.script === 'latin') {
        drawn = safeText(font, run.text);
      } else {
        const own = await this.scriptFont(run.script, !!at.bold);
        if (own) {
          font = own;
          drawn = run.text;
        } else {
          // No font for this script: one "?" per letter, as before.
          drawn = '?'.repeat(Array.from(run.text).length);
        }
      }
      if (!drawn) continue;
      if (font !== this.font && font !== this.bold) {
        x += drawShaped(page, font, drawn, { x, y: at.y, size: at.size, color: at.color });
        continue;
      }
      page.drawText(drawn, { x, y: at.y, size: at.size, font, color: at.color });
      x += font.widthOfTextAtSize(drawn, at.size);
    }
    return x - at.x;
  }
}

/** The parts of pdf-lib's embedder for a subset font that drawing shaped glyphs needs. */
interface SubsetEmbedder {
  font: {
    unitsPerEm: number;
    layout(text: string, features?: unknown): { glyphs: { id: number }[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] };
  };
  fontFeatures?: unknown;
  subset: { includeGlyph(glyph: unknown): number };
  glyphs: unknown[];
  glyphIdMap: Map<number, number>;
  glyphCache: { invalidate(): void };
}

/**
 * Draws text shaped by fontkit, every glyph where the shaping put it.
 * pdf-lib's own drawText keeps the shaped glyphs but drops their offsets, so
 * vowel signs the font positions (Odia ି, Tamil and Telugu marks) land in the
 * wrong place or on top of other letters. Returns the width drawn.
 */
function drawShaped(page: PDFPage, font: PDFFont, text: string, at: { x: number; y: number; size: number; color: RGB }): number {
  const embedder = (font as unknown as { embedder: SubsetEmbedder }).embedder;
  const { glyphs, positions } = embedder.font.layout(text, embedder.fontFeatures);
  const scale = at.size / embedder.font.unitsPerEm;
  const key = page.node.newFontDictionary(font.name, font.ref);
  const ops = [pushGraphicsState(), beginText(), setFillingRgbColor(at.color.red, at.color.green, at.color.blue), setFontAndSize(key, at.size)];
  let pen = 0;
  for (let i = 0; i < glyphs.length; i++) {
    // The same bookkeeping as pdf-lib's encodeText, one glyph at a time.
    const sub = embedder.subset.includeGlyph(glyphs[i]);
    embedder.glyphs[sub - 1] = glyphs[i];
    embedder.glyphIdMap.set(glyphs[i].id, sub);
    const pos = positions[i];
    ops.push(
      setTextMatrix(1, 0, 0, 1, at.x + (pen + pos.xOffset) * scale, at.y + pos.yOffset * scale),
      showText(PDFHexString.of(sub.toString(16).padStart(4, '0'))),
    );
    pen += pos.xAdvance;
  }
  embedder.glyphCache.invalidate();
  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
  return pen * scale;
}

async function embedImage(pdf: PDFDocument, source: { bytes: Uint8Array; mime: string }): Promise<PDFImage | null> {
  const mime = source.mime.toLowerCase();
  try {
    if (mime.includes('png')) return await pdf.embedPng(source.bytes);
    if (mime.includes('jpeg') || mime.includes('jpg')) return await pdf.embedJpg(source.bytes);
  } catch {
    return null;
  }
  return null;
}

/** Fits an image inside a box, keeping its shape, centred. */
function contain(img: PDFImage, box: { x: number; y: number; width: number; height: number }) {
  const scale = Math.min(box.width / img.width, box.height / img.height);
  const width = img.width * scale;
  const height = img.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

async function header(page: PDFPage, text: PdfText, title: string, sub: string) {
  await text.draw(page, title, { x: MARGIN, y: A4.height - MARGIN - 16, size: 16, bold: true, color: INK });
  await text.draw(page, sub, { x: MARGIN, y: A4.height - MARGIN - 32, size: 10, color: SOFT });
}

async function notePage(pdf: PDFDocument, text: PdfText, title: string, line: string) {
  const page = pdf.addPage([A4.width, A4.height]);
  await header(page, text, title, line);
  page.drawRectangle({ x: MARGIN, y: A4.height / 2 - 60, width: A4.width - 2 * MARGIN, height: 120, borderColor: LINE, borderWidth: 1 });
  await text.draw(page, line, { x: MARGIN + 16, y: A4.height / 2 - 4, size: 11, color: SOFT });
}

/** One PDF for a moment of need: a checklist page, then each paper, page by page. */
export async function buildPackPdf(input: PackPdfInput, fonts?: ScriptFontLoader): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${input.title} - ${input.person}`);
  pdf.setProducer('Almari');
  const text = await PdfText.create(pdf, fonts);

  const cover = pdf.addPage([A4.width, A4.height]);
  await header(cover, text, `${input.title}: ${input.person}`, `${input.familyName} · made on ${input.generatedOn}`);
  let y = A4.height - MARGIN - 70;
  for (const item of input.checklist) {
    const mark = item.done ? 'Included' : item.optional ? 'Not added (optional)' : item.hidden ? 'Not included' : 'Missing';
    await text.draw(cover, item.label, { x: MARGIN, y, size: 11, color: INK });
    await text.draw(cover, mark, { x: A4.width - MARGIN - 130, y, size: 10, bold: true, color: item.done ? INK : SOFT });
    y -= 22;
  }

  for (const doc of input.docs) {
    const caption = doc.number ? `${doc.title} · ${doc.number}` : doc.title;
    for (const source of doc.sources) {
      if (source.kind === 'pdf') {
        try {
          const other = await PDFDocument.load(source.bytes, { ignoreEncryption: false });
          const pages = await pdf.copyPages(other, other.getPageIndices());
          pages.forEach((p) => pdf.addPage(p));
        } catch {
          await notePage(pdf, text, caption, 'This PDF is locked or damaged, so it could not be added. Share it separately.');
        }
        continue;
      }
      if (source.kind === 'missing') {
        await notePage(pdf, text, caption, source.reason);
        continue;
      }
      const img = await embedImage(pdf, source);
      if (!img) {
        await notePage(pdf, text, caption, 'This photo type cannot go into a PDF here. Share the photo separately.');
        continue;
      }
      const page = pdf.addPage([A4.width, A4.height]);
      await header(page, text, caption, input.person);
      const box = { x: MARGIN, y: MARGIN, width: A4.width - 2 * MARGIN, height: A4.height - 2 * MARGIN - 50 };
      page.drawImage(img, contain(img, box));
    }
  }
  return pdf.save();
}

/**
 * One document as one PDF, to send in a single message: every page in order
 * ('pages'), or a card's front and back together on one A4 page, the way a
 * photocopy shop lays them out ('one-page').
 */
export async function buildDocumentPdf(input: { title: string; sources: PdfSource[]; layout: 'pages' | 'one-page' }, fonts?: ScriptFontLoader): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(input.title);
  pdf.setProducer('Almari');
  const text = await PdfText.create(pdf, fonts);
  const margin = 12 * MM;

  if (input.layout === 'one-page') {
    const images: PDFImage[] = [];
    for (const source of input.sources) {
      if (source.kind !== 'image') continue;
      const img = await embedImage(pdf, source);
      if (img) images.push(img);
    }
    if (images.length) {
      const page = pdf.addPage([A4.width, A4.height]);
      // Each side as large as two fit, one above the other.
      const gap = 10 * MM;
      const boxH = (A4.height - 2 * margin - gap * (images.length - 1)) / images.length;
      const boxW = A4.width - 2 * margin;
      const box = { width: Math.min(boxW, 170 * MM), height: Math.min(boxH, 110 * MM) };
      const total = box.height * images.length + gap * (images.length - 1);
      let top = (A4.height + total) / 2;
      for (const img of images) {
        const slot = { x: (A4.width - box.width) / 2, y: top - box.height, width: box.width, height: box.height };
        page.drawImage(img, contain(img, slot));
        top -= box.height + gap;
      }
    }
    // Anything that is not a photo (a PDF page) follows on its own pages.
    for (const source of input.sources) {
      if (source.kind === 'pdf') await appendPdf(pdf, source.bytes, text, input.title);
    }
    if (pdf.getPageCount() === 0) await notePage(pdf, text, input.title, 'Nothing here could go into a PDF. Share the files one by one.');
    return pdf.save();
  }

  for (const source of input.sources) {
    if (source.kind === 'pdf') {
      await appendPdf(pdf, source.bytes, text, input.title);
      continue;
    }
    if (source.kind === 'missing') {
      await notePage(pdf, text, input.title, source.reason);
      continue;
    }
    const img = await embedImage(pdf, source);
    if (!img) {
      await notePage(pdf, text, input.title, 'This photo type cannot go into a PDF here. Share the photo separately.');
      continue;
    }
    const page = pdf.addPage([A4.width, A4.height]);
    page.drawImage(img, contain(img, { x: margin, y: margin, width: A4.width - 2 * margin, height: A4.height - 2 * margin }));
  }
  return pdf.save();
}

async function appendPdf(pdf: PDFDocument, bytes: Uint8Array, text: PdfText, title: string) {
  try {
    const other = await PDFDocument.load(bytes, { ignoreEncryption: false });
    const pages = await pdf.copyPages(other, other.getPageIndices());
    pages.forEach((p) => pdf.addPage(p));
  } catch {
    await notePage(pdf, text, title, 'This PDF is locked or damaged, so it could not be added. Share it separately.');
  }
}

export interface SheetCard {
  title: string;
  front: PdfSource;
  back?: PdfSource;
}

export const CARDS_PER_PAGE = 4;

/** A4 pages with each card's front and back side by side at true size, with a cut line around each. */
export async function buildPrintSheet(cards: SheetCard[], subtitle: string, fonts?: ScriptFontLoader): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Print-ready sheet');
  pdf.setProducer('Almari');
  const text = await PdfText.create(pdf, fonts);
  const gap = 6 * MM;
  const left = (A4.width - (CARD.width * 2 + gap)) / 2;

  for (let start = 0; start < cards.length; start += CARDS_PER_PAGE) {
    const page = pdf.addPage([A4.width, A4.height]);
    await header(page, text, 'Print-ready sheet', `${subtitle} · print at 100% (actual size), not "fit to page"`);
    let top = A4.height - MARGIN - 52;
    for (const card of cards.slice(start, start + CARDS_PER_PAGE)) {
      await text.draw(page, card.title, { x: left, y: top - 8, size: 9, color: SOFT });
      const y = top - 12 - CARD.height;
      for (const [i, side] of [card.front, card.back].entries()) {
        if (!side) continue;
        const box = { x: left + i * (CARD.width + gap), y, width: CARD.width, height: CARD.height };
        page.drawRectangle({ ...box, borderColor: LINE, borderWidth: 0.6, borderDashArray: [3, 3] });
        if (side.kind === 'image') {
          const img = await embedImage(pdf, side);
          if (img) page.drawImage(img, contain(img, box));
          else await text.draw(page, 'Photo type not supported', { x: box.x + 10, y: box.y + box.height / 2, size: 9, color: SOFT });
        } else {
          await text.draw(page, side.kind === 'missing' ? side.reason : 'PDF: share separately', { x: box.x + 10, y: box.y + box.height / 2, size: 9, color: SOFT });
        }
      }
      top = y - gap;
    }
  }
  return pdf.save();
}

// ---------------------------------------------------------------- the Recovery Kit

export interface KitPdfInput {
  email: string;
  words: string[];
  /** The QR code as a grid of squares (true = dark). */
  qr: { size: number; dark: (x: number, y: number) => boolean };
  createdOn: string;
}

/** One A4 page to print and keep in the almari: the 24 words, the QR code, and what to do with them. */
export async function buildKitPdf(input: KitPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Almari Recovery Kit');
  const page = pdf.addPage([A4.width, A4.height]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.1, 0.09);
  const grey = rgb(0.35, 0.33, 0.3);
  const margin = 18 * MM;
  let y = A4.height - margin;

  page.drawText('Almari Recovery Kit', { x: margin, y: y - 20, size: 22, font: bold, color: ink });
  y -= 34;
  page.drawText(safeText(font, `For ${input.email} · made ${input.createdOn}`), { x: margin, y: y - 11, size: 11, font, color: grey });
  y -= 30;

  const lines = [
    'This page opens your Almari account if you lose every phone. Keep it like a cheque book:',
    'in the almari or a bank locker. Anyone holding it, and signed in as you, can open your papers.',
    'Almari cannot recover your account without it, by design. Making a new kit cancels this one.',
  ];
  for (const line of lines) {
    page.drawText(safeText(font, line), { x: margin, y: y - 10, size: 10.5, font, color: ink });
    y -= 15;
  }
  y -= 14;

  // The 24 words in three columns of eight.
  const colWidth = (A4.width - margin * 2) / 3;
  const rowHeight = 22;
  for (let i = 0; i < input.words.length; i++) {
    const col = Math.floor(i / 8);
    const row = i % 8;
    const x = margin + col * colWidth;
    const top = y - row * rowHeight;
    page.drawRectangle({ x, y: top - rowHeight + 4, width: colWidth - 8, height: rowHeight - 4, borderColor: rgb(0.8, 0.77, 0.7), borderWidth: 0.6 });
    page.drawText(`${i + 1}`.padStart(2, ' '), { x: x + 6, y: top - 13, size: 9, font, color: grey });
    page.drawText(safeText(bold, input.words[i]), { x: x + 24, y: top - 14, size: 12, font: bold, color: ink });
  }
  y -= 8 * rowHeight + 22;

  // The QR code, drawn as squares.
  const qrSize = 62 * MM;
  const quiet = 4;
  const cells = input.qr.size + quiet * 2;
  const cell = qrSize / cells;
  const qx = margin;
  const qy = y - qrSize;
  page.drawRectangle({ x: qx, y: qy, width: qrSize, height: qrSize, color: rgb(1, 1, 1) });
  // Each row's dark run is one bar, overlapping a hair, so printers leave no seams between squares.
  const seam = 0.25;
  for (let r = 0; r < input.qr.size; r++) {
    for (let c = 0; c < input.qr.size; c++) {
      if (!input.qr.dark(c, r)) continue;
      let end = c;
      while (end + 1 < input.qr.size && input.qr.dark(end + 1, r)) end++;
      page.drawRectangle({
        x: qx + (c + quiet) * cell, y: qy + qrSize - (r + quiet + 1) * cell - seam,
        width: (end - c + 1) * cell, height: cell + seam, color: rgb(0, 0, 0),
      });
      c = end;
    }
  }
  const steps = [
    'To use it on a new phone:',
    '1. Open Almari and sign in.',
    '2. Choose "Use your Recovery Kit".',
    '3. Photograph this QR code, or type',
    '    the 24 words in order.',
    '',
    'Not needed when another of your phones,',
    'or a family member, can approve the new one.',
  ];
  let sy = y - 4;
  for (const line of steps) {
    page.drawText(safeText(line.startsWith('To use') ? bold : font, line), { x: qx + qrSize + 10 * MM, y: sy - 11, size: 11, font: line.startsWith('To use') ? bold : font, color: ink });
    sy -= 17;
  }
  return pdf.save();
}
