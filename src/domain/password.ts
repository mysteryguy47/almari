import { wordlist } from '@scure/bip39/wordlists/english.js';

/** A random whole number below `n`, from the secure random source, without bias. */
type Fill = (a: Uint32Array<ArrayBuffer>) => unknown;
const secureFill: Fill = (a) => globalThis.crypto.getRandomValues(a);

export function secureIndex(n: number, fill: Fill = secureFill): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const one = new Uint32Array(1);
  for (;;) {
    fill(one);
    if (one[0] < limit) return one[0] % n;
  }
}

/**
 * A strong password that can still be read out and typed: four words from a
 * list of 2,048, then three digits, like "Orbit-castle-jungle-trophy-482".
 * About 54 bits: 2,048⁴ × 1,000 equally likely passwords, from the secure
 * random source. A capital, digits and dashes satisfy most sites' rules.
 */
export function suggestPassword(fill?: Fill): string {
  const words = Array.from({ length: 4 }, () => wordlist[secureIndex(wordlist.length, fill)]);
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  const digits = String(secureIndex(1000, fill)).padStart(3, '0');
  return `${words.join('-')}-${digits}`;
}
