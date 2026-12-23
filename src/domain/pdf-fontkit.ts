/**
 * fontkit 3 for pdf-lib. pdf-lib suggests its own fork (@pdf-lib/fontkit),
 * but that old fork crashes laying out Gurmukhi and Telugu (a GPOS anchor
 * bug fixed upstream). fontkit 3 lays out all nine scripts; the one thing
 * pdf-lib needs that it lacks is the old streaming subset encoder, added here.
 */
import type { PDFDocument } from 'pdf-lib';

import { arrive } from '@/lib/arrive';

type Fontkit = Parameters<PDFDocument['registerFontkit']>[0];

interface SubsetLike {
  encode(): Uint8Array;
  encodeStream?: () => unknown;
}

/** Loaded only when a PDF has text in an Indian script, so it stays out of the start-up bundle. */
export async function loadFontkit(): Promise<Fontkit> {
  return adaptFontkit(await arrive(() => import('fontkit')));
}

export function adaptFontkit(module: unknown): Fontkit {
  const fk = module as { create(bytes: Uint8Array): { createSubset(): SubsetLike } };
  return {
    create(bytes: Uint8Array) {
      const font = fk.create(bytes);
      const createSubset = font.createSubset.bind(font);
      font.createSubset = () => {
        const subset = createSubset();
        subset.encodeStream = () => {
          const on: Record<string, (value?: unknown) => void> = {};
          const stream = {
            on(event: string, handler: (value?: unknown) => void) {
              on[event] = handler;
              return stream;
            },
          };
          // pdf-lib attaches its handlers first, then waits.
          setTimeout(() => {
            try {
              on.data?.(subset.encode());
              on.end?.();
            } catch (e) {
              on.error?.(e);
            }
          }, 0);
          return stream;
        };
        return subset;
      };
      return font;
    },
  } as unknown as Fontkit;
}
