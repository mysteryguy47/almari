/**
 * 23 Dec 2026: back in Almari after a minute on Android, the page was empty now and then. The PIN screen
 * was there and took taps, at opacity 0: Reanimated throws the last frame of a fade away when React draws
 * something anew just as it ends. Nothing may fade in on Android.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { useFades, useMotion } from '../motion';

let mockReduced = false;
jest.mock('react-native-reanimated', () => ({ __esModule: true, useReducedMotion: () => mockReduced }));

const asks = async () => (await renderHook(() => ({ motion: useMotion(), fades: useFades() }))).result.current;

describe('which animations may run', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    mockReduced = false;
  });

  it('never lets anything fade in on Android, and keeps the springs', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    expect(await asks()).toEqual({ motion: true, fades: false });
  });

  it('fades on the website', async () => {
    jest.replaceProperty(Platform, 'OS', 'web' as typeof Platform.OS);
    expect(await asks()).toEqual({ motion: true, fades: true });
  });

  it('runs neither for someone who has turned animations off', async () => {
    mockReduced = true;
    jest.replaceProperty(Platform, 'OS', 'web' as typeof Platform.OS);
    expect(await asks()).toEqual({ motion: false, fades: false });
  });
});

it('asks useFades for every fade in the app', () => {
  const src = join(__dirname, '../..');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.includes('__tests__'));
  const fades = files.flatMap((f) => [...readFileSync(join(src, f), 'utf8').matchAll(/\b(?:entering|exiting|layout)=\{[^}]*/g)].map((m) => `${f}: ${m[0]}`));
  expect(fades.length).toBeGreaterThan(10);
  expect(fades.filter((f) => !/=\{fades \? .* : undefined$/.test(f))).toEqual([]);
});
