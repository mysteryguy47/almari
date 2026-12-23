/**
 * The PDF builders, loaded the first time one is used: pdf-lib and its helpers are about
 * 400 KB of script that a first visit does not need (report M12). Same functions as
 * src/domain/pdf.ts, each now returning once the code has arrived.
 */
import type * as Pdf from '@/domain/pdf';

import { arrive } from './arrive';

const load = () => arrive(() => import('@/domain/pdf'));

/** Cards per printed page; kept here so the print screen need not load the PDF code to count. */
export const CARDS_PER_PAGE = 4;

export const buildPackPdf: typeof Pdf.buildPackPdf = async (...args) => (await load()).buildPackPdf(...args);
export const buildDocumentPdf: typeof Pdf.buildDocumentPdf = async (...args) => (await load()).buildDocumentPdf(...args);
export const buildPrintSheet: typeof Pdf.buildPrintSheet = async (...args) => (await load()).buildPrintSheet(...args);
export const buildKitPdf: typeof Pdf.buildKitPdf = async (...args) => (await load()).buildKitPdf(...args);
