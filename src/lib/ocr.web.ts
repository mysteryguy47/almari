/**
 * Text recognition in the web app, with Tesseract running inside the
 * browser. The photo never leaves the device. The recognition engine and its
 * English language data come from Almari's own site (/ocr, copied from
 * node_modules by scripts/copy-ocr.mjs), never from a CDN: no outside code
 * runs in the page that holds the family's papers. Downloaded once, the
 * first time.
 */
import type { Worker } from 'tesseract.js';
import { version as tesseractVersion } from 'tesseract.js/package.json';

import { arrive } from './arrive';

export interface OcrWord {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrResult {
  text: string;
  words: OcrWord[];
}

export const OCR_AVAILABLE = true;
export const OCR_UNAVAILABLE_REASON = '';

/** Where scripts/copy-ocr.mjs puts this release's files. */
const OCR_DIR = `/ocr/${tesseractVersion}`;

let worker: Promise<Worker> | null = null;

async function getWorker(): Promise<Worker> {
  if (!worker) {
    worker = arrive(() => import('tesseract.js')).then(({ createWorker }) =>
      createWorker('eng', undefined, {
        workerPath: `${OCR_DIR}/worker.min.js`,
        corePath: OCR_DIR,
        langPath: OCR_DIR,
        // Blob workers cannot load scripts under a strict CSP; load the worker file itself.
        workerBlobURL: false,
      }),
    );
    worker.catch(() => {
      worker = null; // let the next attempt retry, e.g. after the network returns
    });
  }
  return worker;
}

export async function recognize(uri: string): Promise<OcrResult | null> {
  const w = await getWorker();
  const { data } = await w.recognize(uri, {}, { text: true, blocks: true });
  const words: OcrWord[] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words) words.push({ text: word.text, bbox: word.bbox });
      }
    }
  }
  return { text: data.text, words };
}
