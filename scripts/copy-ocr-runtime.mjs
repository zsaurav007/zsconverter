import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const installedPackage = require.resolve('tesseract.js/package.json');
const tesseract = path.dirname(installedPackage);
const core = path.dirname(createRequire(installedPackage).resolve('tesseract.js-core/package.json'));
const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));
const target = new URL('../public/ocr-runtime/', import.meta.url);
await mkdir(target, { recursive: true });
await Promise.all([
  copyFile(path.join(tesseract, 'dist/worker.min.js'), new URL('worker.min.js', target)),
  copyFile(path.join(tesseract, 'dist/worker.min.js.LICENSE.txt'), new URL('worker.min.js.LICENSE.txt', target)),
  copyFile(path.join(core, 'LICENSE'), new URL('core-LICENSE', target)),
  copyFile(path.join(pdfjs, 'legacy/build/pdf.worker.min.mjs'), new URL('pdf.worker.min.mjs', target)),
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js']
    .map(name => copyFile(path.join(core, name), new URL(name, target))),
]);
