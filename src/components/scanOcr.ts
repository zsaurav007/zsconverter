import type { PDFPageProxy } from 'pdfjs-dist';
import type { Page, Worker } from 'tesseract.js';
import type { OfficeSpan } from './pdfOffice';

export type OcrLanguage = 'ben+eng' | 'ben' | 'eng';
export type WordOcr = { mode: 'off' | 'scanned' | 'every'; language: OcrLanguage; clean: boolean };
export type PageRule = { x: number; y: number; width: number; height: number; thickness: number };
export type OcrWord = { text: string; confidence: number; x: number; y: number; width: number; height: number; line: string; paragraph?: string };

export function ocrWords(data: Page): OcrWord[] {
  const words: OcrWord[] = [];
  let paragraph = 0, line = 0;
  for (const block of data.blocks ?? []) for (const group of block.paragraphs) {
    const paragraphId = String(paragraph++);
    for (const row of group.lines) {
      const lineId = String(line++);
      for (const word of row.words) {
        const { x0, y0, x1, y1 } = word.bbox;
        if (word.text.trim() && x1 > x0 && y1 > y0) words.push({
          text: word.text, confidence: word.confidence, x: x0, y: y0, width: x1 - x0, height: y1 - y0,
          line: lineId, paragraph: paragraphId,
        });
      }
    }
  }
  if (!words.length && data.tsv) for (const row of data.tsv.split(/\r?\n/).slice(1)) {
    const columns = row.split('\t');
    if (columns.length < 12 || columns[0] !== '5') continue;
    const [x, y, width, height, confidence] = columns.slice(6, 11).map(Number);
    const text = columns.slice(11).join('\t').trim();
    if (text && [x, y, width, height, confidence].every(Number.isFinite) && width > 0 && height > 0) {
      words.push({ text, confidence, x, y, width, height, line: columns.slice(1, 5).join('-'), paragraph: columns.slice(1, 4).join('-') });
    }
  }
  return words;
}

export function ocrQuality(words: OcrWord[]): number {
  return words.reduce((score, word) => score + Math.min(30, (word.text.match(/[\p{L}\p{N}]/gu) ?? []).length)
    * (Math.max(0, word.confidence) / 100) ** 2, 0);
}

/** Estimate paper tone in tiles, then map both light and dark ink to a white page. */
export function normalizeScan(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = Math.round(0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]);
  }
  const tile = 96;
  const columns = Math.ceil(width / tile), rows = Math.ceil(height / tile);
  const tone = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
    const histogram = new Uint32Array(256);
    let samples = 0;
    for (let y = row * tile; y < Math.min(height, (row + 1) * tile); y += 3) {
      for (let x = col * tile; x < Math.min(width, (col + 1) * tile); x += 3) {
        histogram[gray[y * width + x]]++;
        samples++;
      }
    }
    let level = 0, seen = histogram[0];
    while (seen < samples / 2) seen += histogram[++level];
    tone[row * columns + col] = level;
  }
  const ink = new Uint8Array(gray.length);
  for (let y = 0; y < height; y++) {
    const row = Math.max(0, Math.min(rows - 1, y / tile - 0.5));
    const top = Math.floor(row), bottom = Math.min(rows - 1, top + 1);
    for (let x = 0; x < width; x++) {
      const col = Math.max(0, Math.min(columns - 1, x / tile - 0.5));
      const left = Math.floor(col), right = Math.min(columns - 1, left + 1);
      const fraction = col - left;
      const upper = tone[top * columns + left] * (1 - fraction) + tone[top * columns + right] * fraction;
      const lower = tone[bottom * columns + left] * (1 - fraction) + tone[bottom * columns + right] * fraction;
      const paper = upper + (lower - upper) * (row - top);
      const index = y * width + x;
      ink[index] = Math.min(255, Math.max(0, Math.abs(gray[index] - paper) - 9) * 6);
    }
  }
  return ink;
}

export function detectPageRules(ink: Uint8Array, width: number, height: number, scaleX: number, scaleY: number): PageRule[] {
  const rules: PageRule[] = [];
  for (const horizontal of [true, false]) {
    const across = horizontal ? width : height, rows = horizontal ? height : width;
    const minimum = Math.max(28, Math.round(across * 0.065));
    const strokes: { first: number; last: number; start: number; end: number }[] = [];
    for (let line = 0; line < rows; line++) {
      let start = -1, lastInk = -1;
      for (let position = 0; position <= across; position++) {
        const index = horizontal ? line * width + position : position * width + line;
        if (position < across && ink[index] > 135) {
          if (start < 0) start = position;
          lastInk = position;
        } else if (start >= 0 && (position - lastInk > 2 || position === across)) {
          if (lastInk - start >= minimum) {
            const previous = strokes.find(stroke => line - stroke.last <= 2
              && Math.abs(stroke.start - start) <= 4 && Math.abs(stroke.end - lastInk) <= 4);
            if (previous) previous.last = line;
            else strokes.push({ first: line, last: line, start, end: lastInk });
          }
          if (position - lastInk > 2 || position === across) start = -1;
        }
      }
    }
    for (const stroke of strokes) {
      // Thick scan edges and banners are outside the thin rules used in a table.
      if (stroke.last - stroke.first > 12) continue;
      const center = (stroke.first + stroke.last) / 2;
      const thickness = (stroke.last - stroke.first + 1) * (horizontal ? scaleY : scaleX);
      rules.push(horizontal
        ? { x: stroke.start * scaleX, y: center * scaleY, width: (stroke.end - stroke.start) * scaleX, height: 0, thickness }
        : { x: center * scaleX, y: stroke.start * scaleY, width: 0, height: (stroke.end - stroke.start) * scaleY, thickness });
    }
  }
  return rules;
}

function removeTableRules(
  ink: Uint8Array, width: number, height: number, rules: PageRule[], scaleX: number, scaleY: number,
) {
  if (!rules.some(rule => rule.width) || !rules.some(rule => rule.height)) return;
  for (const { x, y, width: dx, height: dy, thickness } of rules) {
    const pad = thickness / 2;
    const x1 = Math.max(0, Math.floor((x - (dx ? 0 : pad)) / scaleX));
    const x2 = Math.min(width, Math.ceil((x + dx + (dx ? 0 : pad)) / scaleX) + 1);
    const y1 = Math.max(0, Math.floor((y - (dy ? 0 : pad)) / scaleY));
    const y2 = Math.min(height, Math.ceil((y + dy + (dy ? 0 : pad)) / scaleY) + 1);
    for (let row = y1; row < y2; row++) ink.fill(0, row * width + x1, row * width + x2);
  }
}

function positionWords(words: OcrWord[], scaleX: number, scaleY: number): OfficeSpan[] {
  const lines = new Map<string, OcrWord[]>();
  for (const word of words) {
    const line = lines.get(word.line);
    if (line) line.push(word);
    else lines.set(word.line, [word]);
  }
  const spans: OfficeSpan[] = [];
  for (const wordsInLine of lines.values()) {
    let chunk: OcrWord[] = [];
    const flush = () => {
      if (!chunk.length) return;
      const text = chunk.map(word => word.text).join(' ').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
      const top = Math.min(...chunk.map(word => word.y)), left = chunk[0].x;
      const bottom = Math.max(...chunk.map(word => word.y + word.height));
      const right = Math.max(...chunk.map(word => word.x + word.width));
      const heights = chunk.map(word => word.height).sort((a, b) => a - b);
      const fontSize = Math.max(4, heights[Math.floor(heights.length / 2)] * scaleY * 1.22);
      spans.push({ text, x: left * scaleX, y: top * scaleY, width: (right - left) * scaleX,
        height: (bottom - top) * scaleY, fontSize, font: /[\u0980-\u09FF]/.test(text) ? 'Nirmala UI' : 'Arial',
        bold: false, italic: false, color: '000000' });
      chunk = [];
    };
    for (const word of wordsInLine.sort((a, b) => a.x - b.x)) {
      const previous = chunk.at(-1);
      if (previous && word.x - (previous.x + previous.width) > Math.max(6 / scaleX, Math.min(previous.height, word.height))) flush();
      chunk.push(word);
    }
    flush();
  }
  return spans;
}

function waitFor<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
    const cancel = () => { finish(); reject(new Error('Conversion cancelled.')); };
    const timer = setTimeout(() => {
      finish();
      reject(new Error('OCR timed out. Check the language model download or try a clearer scan.'));
    }, 180000);
    signal?.addEventListener('abort', cancel, { once: true });
    task.then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });
    if (signal?.aborted) cancel();
  });
}

function compactOcrProfile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const { userAgent, maxTouchPoints } = navigator;
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  return /Android|iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)
    || (deviceMemory !== undefined && deviceMemory <= 4);
}

async function prepareOcrPage(page: PDFPageProxy, recognize: boolean, compact: boolean, signal?: AbortSignal) {
  const size = page.getViewport({ scale: 1 });
  const maxSide = compact ? 2600 : 4500;
  const maxPixels = compact ? 3200000 : 9500000;
  const dpi = compact ? 200 : 280;
  const viewport = page.getViewport({ scale: Math.min(dpi / 72, maxSide / Math.max(size.width, size.height),
    Math.sqrt(maxPixels / (size.width * size.height))) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Scan cleanup requires a browser canvas.');
  try {
    const task = page.render({ canvas, canvasContext: context, viewport });
    const cancel = () => task.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try { await waitFor(task.promise, signal); }
    finally { signal?.removeEventListener('abort', cancel); }
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const ink = normalizeScan(image.data, canvas.width, canvas.height);
    const scaleX = size.width / canvas.width, scaleY = size.height / canvas.height;
    const rules = detectPageRules(ink, canvas.width, canvas.height, scaleX, scaleY);
    if (!recognize) return { rules, scaleX, scaleY };
    // Use the table strokes in the Word layout without sending them through text recognition.
    removeTableRules(ink, canvas.width, canvas.height, rules, scaleX, scaleY);
    for (let i = 0; i < ink.length; i++) {
      const value = 255 - ink[i];
      image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = value;
      image.data[i * 4 + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    const scan = await waitFor(new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare this scan for OCR.')), 'image/png');
    }), signal);
    return { rules, scaleX, scaleY, scan };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function createScanOcr(language: OcrLanguage, onProgress: (text: string) => void, signal?: AbortSignal) {
  const compact = compactOcrProfile();
  let worker: Worker | undefined;
  let closed = false;
  let pageLabel = '';
  const close = async () => {
    closed = true;
    await worker?.terminate().catch(() => {});
    worker = undefined;
  };
  return {
    close,
    async read(page: PDFPageProxy, label: string, recognize: boolean) {
      pageLabel = label;
      onProgress(`Preparing scan ${label}…`);
      if (recognize && (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined')) {
        throw new Error('OCR needs a browser that supports Web Workers and WebAssembly.');
      }
      const { rules, scaleX, scaleY, scan } = await prepareOcrPage(page, recognize, compact, signal);
      if (!scan) return { spans: [], rules, uncertain: 0 };
      const tesseract = await import('tesseract.js');
      if (!worker) {
        onProgress(compact ? 'Loading compact OCR language models…' : 'Loading OCR language models…');
        const origin = window.location.origin;
        let failStartup: (error: Error) => void = () => {};
        const startupError = new Promise<never>((_, reject) => { failStartup = reject; });
        const startup = tesseract.createWorker(language, tesseract.OEM.LSTM_ONLY, {
          workerPath: `${origin}/ocr-runtime/worker.min.js`,
          corePath: `${origin}/ocr-runtime`,
          workerBlobURL: false,
          // The package default is the compact integer model for LSTM-only workers.
          ...(compact ? { gzip: true, cachePath: 'zs-word-ocr-compact' } : {
            langPath: 'https://cdn.jsdelivr.net/gh/tesseract-ocr/tessdata_best@4.1.0',
            gzip: false, cachePath: 'zs-word-ocr-best-4.1.0',
          }),
          logger: ({ status, progress }) => {
            if (!closed && !signal?.aborted && status === 'recognizing text') {
              onProgress(`Reading scan ${pageLabel} · ${Math.round(progress * 100)}%`);
            }
          },
          errorHandler: error => failStartup(new Error(`Unable to load or run OCR. ${String(error)}`)),
        }).then(async created => {
          if (closed || signal?.aborted) { await created.terminate(); throw new Error('Conversion cancelled.'); }
          return created;
        });
        worker = await waitFor(Promise.race([startup, startupError]), signal);
      }
      const engine = worker;
      const recognizePage = async (mode: import('tesseract.js').PSM) => {
        await waitFor(engine.setParameters({ tessedit_pageseg_mode: mode, user_defined_dpi: String(Math.round(72 / scaleX)) }), signal);
        const { data } = await waitFor(engine.recognize(scan, {}, { text: true, blocks: true, tsv: true }), signal);
        return ocrWords(data);
      };
      let words = await recognizePage(tesseract.PSM.AUTO);
      if (rules.length >= 3 || words.length < 4 || words.some(word => word.confidence < 65)) {
        const retry = await recognizePage(tesseract.PSM.SPARSE_TEXT);
        if (ocrQuality(retry) > ocrQuality(words)) words = retry;
      }
      return { spans: positionWords(words, scaleX, scaleY), rules, uncertain: words.filter(word => word.confidence < 70).length };
    },
  };
}
