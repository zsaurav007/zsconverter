export const pdfAssets = {
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  wasmUrl: '/pdfjs/wasm/',
};

let runtime: Promise<typeof import('pdfjs-dist')> | undefined;

export function loadPdfJs() {
  if (!runtime) {
    const legacy = typeof Promise.withResolvers !== 'function' || typeof Array.prototype.findLast !== 'function';
    runtime = (legacy ? import('pdfjs-dist/legacy/build/pdf.mjs') : import('pdfjs-dist')).then(lib => {
      lib.GlobalWorkerOptions.workerSrc = legacy ? '/ocr-runtime/pdf.worker.min.mjs' : '/pdf.worker.min.mjs';
      return lib;
    }).catch(error => {
      runtime = undefined;
      throw error;
    });
  }
  return runtime;
}
