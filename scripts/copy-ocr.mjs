// Copies the number reader's files (Tesseract: worker, engine, English data) into public/ocr, so
// the web app serves them from its own domain instead of a CDN (report M11). Runs after every
// npm install, which Vercel does before each build. public/ocr is generated: not in git.
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mod = (p) => join(root, 'node_modules', p);
const version = (p) => JSON.parse(readFileSync(mod(`${p}/package.json`), 'utf8')).version;
// One folder per release of the reader, so the offline cache never keeps an old engine with a new worker.
const out = join(root, 'public', 'ocr', version('tesseract.js'));
rmSync(join(root, 'public', 'ocr'), { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const files = [
  [mod('tesseract.js/dist/worker.min.js'), 'worker.min.js'],
  // Only the LSTM engines: Almari reads with the default LSTM-only mode. One is picked per device.
  // Each .wasm.js carries its WebAssembly inside, so the separate .wasm files are not needed.
  ...['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'].map((name) => [mod(`tesseract.js-core/${name}.wasm.js`), `${name}.wasm.js`]),
  [mod('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), 'eng.traineddata.gz'],
];
for (const [from, name] of files) copyFileSync(from, join(out, name));

console.log(`OCR files copied to public/ocr/${version('tesseract.js')} (tesseract.js ${version('tesseract.js')}, core ${version('tesseract.js-core')})`);
