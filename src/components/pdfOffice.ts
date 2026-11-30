/** Local-only PDF → editable Office. No network requests, credentials or server route. */
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { createScanOcr, PageRule, WordOcr } from './scanOcr';
import { loadPdfJs } from './pdfRuntime';

export type OfficeOptions = {
  format: 'docx' | 'xlsx'; numericCells: boolean; includeReferences: boolean;
  ocr?: WordOcr;
  onProgress: (message: string) => void; signal?: AbortSignal;
};
type ColoredText = { text: string; color: string };
export type OfficeSpan = {
  text: string; x: number; y: number; width: number; height: number;
  fontSize: number; font: string; bold: boolean; italic: boolean; color: string;
  baseline?: number; rotation?: number; textWidth?: number; rtl?: boolean; rightAligned?: boolean;
  coloredText?: ColoredText[];
};
type ExtractedSpan = OfficeSpan & { invisible: boolean };
export type OfficePage = {
  width: number; height: number; spans: OfficeSpan[];
  rules?: PageRule[]; artwork?: Uint8Array; reference?: Uint8Array;
};
export type OfficeResult = { blob: Blob; warnings: string[]; pages: number; textItems: number };
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const check = (signal?: AbortSignal) => { if (signal?.aborted) throw new Error('Conversion cancelled.'); };
const MAX_CANVAS = 12000000;
const normalize = (text: string) => text.normalize('NFKC').replace(/\s/g, '');
const plainObject = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
const validColor = (color: string) => /^[\dA-F]{6}$/.test(color) ? color : '000000';

function splitTextColors(text: string, colors: { color: string }[], start: number, length: number): ColoredText[] | undefined {
  const end = start + length;
  if (!colors.slice(start, end).some(glyph => glyph.color !== colors[start]?.color)) return undefined;
  const runs: ColoredText[] = [];
  let offset = start;
  for (const character of text) {
    const previous = runs.at(-1);
    const count = normalize(character).length;
    const color = count ? validColor(colors[offset]?.color ?? '000000') : previous?.color ?? validColor(colors[start].color);
    if (previous?.color === color) previous.text += character;
    else runs.push({ text: character, color });
    offset += count;
  }
  return offset === end ? runs : undefined;
}

async function canvasBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Page image encoding failed.')), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}
function removeRecognizedInk(
  context: CanvasRenderingContext2D,
  spans: OfficeSpan[],
  scale: number,
  width: number,
  height: number,
) {
  for (const span of spans) {
    // Allow for descenders and antialiasing outside the text item's measured box.
    const margin = Math.max(1, span.fontSize * scale * 0.12);
    const left = Math.max(0, Math.floor(span.x * scale - margin));
    const right = Math.min(width, Math.ceil((span.x + span.width) * scale + margin));
    const top = Math.max(1, Math.floor(span.y * scale - margin));
    const bottom = Math.min(height - 1, Math.ceil((span.y + span.height) * scale + margin));
    if (right <= left || bottom <= top) continue;

    // Interpolate between the untouched rows above and below the recognized text.
    const patch = context.getImageData(left, top - 1, right - left, bottom - top + 2);
    const stride = patch.width * 4;
    const last = patch.height - 1;
    for (let row = 1; row < last; row++) {
      for (let channel = 0; channel < stride; channel++) {
        const above = patch.data[channel];
        const below = patch.data[last * stride + channel];
        patch.data[row * stride + channel] = above + (below - above) * row / last;
      }
    }
    context.putImageData(patch, left, top - 1, 0, 1, patch.width, last - 1);
  }
}

async function renderPageGraphic(
  page: PDFPageProxy,
  word?: { textOps: ReadonlySet<number>; recognizedText: OfficeSpan[] },
  preview?: { signal?: AbortSignal },
): Promise<Uint8Array> {
  const size = page.getViewport({ scale: 1 });
  const scale = Math.min(word ? 200 / 72 : 2, (preview ? 1600 : 6000) / Math.max(size.width, size.height),
    Math.sqrt(MAX_CANVAS / (size.width * size.height)));
  const view = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
  const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas is unavailable in this browser.');
  try {
    const task: RenderTask = page.render({ canvas, canvasContext: context, viewport: view,
      operationsFilter: word && ((index: number) => {
        // getOperatorList exposes an unoptimized list. The filter receives indices
        // in this render task's optimized list, which can differ throughout the page.
        const renderTask = task._internalRenderTask as { operatorList?: { fnArray: number[] } } | null;
        const operation = renderTask?.operatorList?.fnArray[index];
        if (operation === undefined) throw new Error('Could not separate PDF text from its artwork.');
        return !word.textOps.has(operation);
      }),
    });
    const cancel = () => task.cancel();
    preview?.signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (preview?.signal?.aborted) cancel();
      await task.promise;
    } finally {
      preview?.signal?.removeEventListener('abort', cancel);
    }
    if (word?.recognizedText.length) removeRecognizedInk(context, word.recognizedText, scale, canvas.width, canvas.height);
    return await canvasBytes(canvas);
  } finally { canvas.width = 0; canvas.height = 0; }
}

function removeOverlaidText(spans: ExtractedSpan[]): ExtractedSpan[] {
  const result: ExtractedSpan[] = [];
  const indicesByText = new Map<string, number[]>();
  for (const span of spans) {
    const text = span.text.normalize('NFC').trim().replace(/\s+/g, ' ');
    let indices = indicesByText.get(text);
    if (!indices) { indices = []; indicesByText.set(text, indices); }
    const duplicate = indices.find(index => {
      const other = result[index];
      const offset = Math.min(3, Math.min(span.fontSize, other.fontSize) * 0.3);
      return span.rotation === other.rotation && Math.abs(span.x - other.x) <= offset &&
        Math.abs(span.y - other.y) <= offset && Math.abs(span.fontSize - other.fontSize) <= offset &&
        Math.abs(span.width - other.width) <= Math.max(offset, Math.min(span.width, other.width) * 0.15);
    });
    // A PDF may paint the same run twice to create a shadow or strengthen a glyph.
    if (duplicate === undefined) {
      indices.push(result.length);
      result.push(span);
    } else if (!span.invisible || result[duplicate].invisible) result[duplicate] = span;
  }
  return result;
}

export async function extractOfficePages(
  pdf: PDFDocumentProxy, options: OfficeOptions, pageNumbers?: readonly number[],
): Promise<{ pages: OfficePage[]; warnings: string[] }> {
  const ocr = options.format === 'docx' ? options.ocr : undefined;
  const scan = ocr && (ocr.clean || ocr.mode !== 'off')
    ? (await import('./scanOcr')).createScanOcr(ocr.language, options.onProgress, options.signal) : undefined;
  try { return await readOfficePages(pdf, options, scan, pageNumbers); }
  finally { await scan?.close(); }
}

async function readOfficePages(
  pdf: PDFDocumentProxy, options: OfficeOptions, scan?: ReturnType<typeof createScanOcr>, pageNumbers?: readonly number[],
) {
  const { AnnotationMode, OPS, Util } = await loadPdfJs();
  const warnings = new Set<string>();
  const isWord = options.format === 'docx';
  const textOps = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  const imageOps = new Set<number>([OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageXObject,
    OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat,
    OPS.paintSolidColorImageMask]);
  const graphicsOps = new Set<number>([...imageOps, OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke,
    OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke, OPS.shadingFill, OPS.paintXObject,
    OPS.paintFormXObjectBegin, OPS.constructPath, OPS.rawFillPath]);
  const defaultPaint = { fill: '000000', stroke: '000000', fillAlpha: 1, strokeAlpha: 1, mode: 0 };
  const pages: OfficePage[] = [];
  const total = pageNumbers?.length ?? pdf.numPages;
  for (let position = 1; position <= total; position++) {
    const index = pageNumbers?.[position - 1] ?? position;
    check(options.signal); options.onProgress(`Reading text and layout ${index}/${pdf.numPages}…`); await tick();
    const page = await pdf.getPage(index);
    try {
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const operators = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
      let paint = { ...defaultPaint };
      const stack: (typeof paint)[] = [];
      let complexText = false;
      let glyphText = '';
      const glyphPaint: { color: string; invisible: boolean }[] = [];
      for (let i = 0; i < operators.fnArray.length; i++) {
        const op = operators.fnArray[i]; const args: unknown[] = operators.argsArray[i] ?? [];
        if (op === OPS.save || op === OPS.paintFormXObjectBegin || op === OPS.beginGroup) stack.push({ ...paint });
        if (op === OPS.restore || op === OPS.paintFormXObjectEnd || op === OPS.endGroup) paint = stack.pop() ?? { ...defaultPaint };
        if (op === OPS.setFillRGBColor && typeof args[0] === 'string') paint.fill = args[0].replace('#', '').toUpperCase();
        if (op === OPS.setStrokeRGBColor && typeof args[0] === 'string') paint.stroke = args[0].replace('#', '').toUpperCase();
        if (op === OPS.setTextRenderingMode && typeof args[0] === 'number') {
          paint.mode = args[0];
          if (paint.mode !== 0 && paint.mode !== 3) complexText = true;
        }
        if (op === OPS.setGState && Array.isArray(args[0])) {
          for (const [key, value] of args[0]) {
            if (key === 'ca' && typeof value === 'number') paint.fillAlpha = value;
            if (key === 'CA' && typeof value === 'number') paint.strokeAlpha = value;
          }
        }
        if (textOps.has(op)) {
          const mode = paint.mode & 3;
          const filled = (mode === 0 || mode === 2) && paint.fillAlpha > 0;
          const stroked = (mode === 1 || mode === 2) && paint.strokeAlpha > 0;
          const appearance = { color: !filled && stroked ? paint.stroke : paint.fill, invisible: !filled && !stroked };
          const glyphs: unknown[] = Array.isArray(args[0]) ? args[0] : [];
          for (const glyph of glyphs) {
            const text = plainObject(glyph).unicode;
            if (typeof text === 'string') {
              const normalized = normalize(text); glyphText += normalized;
              for (let j = 0; j < normalized.length; j++) glyphPaint.push(appearance);
            }
          }
        }
      }
      const spans: ExtractedSpan[] = [];
      const seen = new Set<string>();
      let textCursor = 0;
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const text = item.str.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '\uFFFD');
        if (text.includes('\uFFFD')) {
          complexText = true;
          warnings.add(`Page ${index} contains characters with missing font mappings. Check marked characters against the original.`);
        }
        const style = content.styles[item.fontName];
        const matrix = Util.transform(viewport.transform, item.transform);
        const fontSize = Math.hypot(matrix[2], matrix[3]);
        if (!Number.isFinite(fontSize) || fontSize < 0.1) continue;
        const angle = Math.atan2(matrix[1], matrix[0]) + (style?.vertical ? Math.PI / 2 : 0);
        const width = Math.max(0.5, Math.abs(style?.vertical ? item.height : item.width) * viewport.userUnit);
        const ascent = typeof style?.ascent === 'number' ? style.ascent : 0.8;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const left = matrix[4] + sin * fontSize * ascent;
        const top = matrix[5] - cos * fontSize * ascent;
        const x = left + Math.min(0, cos * width) + Math.min(0, -sin * fontSize);
        const y = top + Math.min(0, sin * width) + Math.min(0, cos * fontSize);
        const visualWidth = Math.abs(cos * width) + Math.abs(sin * fontSize);
        const visualHeight = Math.abs(sin * width) + Math.abs(cos * fontSize);
        const rotated = Math.abs(angle) > 0.015;
        const skewed = Math.abs(matrix[0] * matrix[2] + matrix[1] * matrix[3]) > Math.hypot(matrix[0], matrix[1]) * fontSize * 0.015;
        if (style?.vertical || skewed ||
          x < -1 || y < -1 || x + visualWidth > viewport.width + 3 || y + visualHeight > viewport.height + 3) {
          complexText = true;
        }
        let fontInfo: Record<string, unknown> = {};
        try { fontInfo = plainObject(page.commonObjs.get(item.fontName)); } catch { /* Font may not be loaded for spreadsheet extraction. */ }
        const sourceName = typeof fontInfo.name === 'string' ? fontInfo.name.replace(/^[A-Z]{6}\+/, '') : style?.fontFamily ?? 'Arial';
        const bengali = /[\u0980-\u09FF]/.test(text);
        const font = bengali ? 'Nirmala UI' : /times|serif/i.test(sourceName) && !/sans/i.test(sourceName) ? 'Times New Roman' : /courier|mono/i.test(sourceName) ? 'Courier New' : 'Arial';
        const normalized = normalize(text);
        const match = glyphText.indexOf(normalized, textCursor);
        const appearance = match >= 0 ? glyphPaint[match] : undefined;
        const color = appearance?.color ?? '000000';
        if (match >= 0) textCursor = match + normalized.length;
        if (!isWord) {
          const key = JSON.stringify([text, x, y, visualWidth, visualHeight]);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        spans.push({ text, x, y, width: visualWidth, height: visualHeight, fontSize, font,
          baseline: rotated ? undefined : matrix[5], rotation: rotated ? Math.round(-angle * 180 / Math.PI) : undefined, textWidth: width,
          rtl: item.dir === 'rtl',
          bold: fontInfo.bold === true || /bold|black|heavy/i.test(sourceName), italic: fontInfo.italic === true || /italic|oblique/i.test(sourceName),
          color: validColor(color), invisible: appearance?.invisible ?? false,
          coloredText: isWord && match >= 0 ? splitTextColors(text, glyphPaint, match, normalized.length) : undefined });
      }
      const hasGraphics = operators.fnArray.some(op => graphicsOps.has(op));
      const annotations = (isWord && !hasGraphics) || !spans.length ? await page.getAnnotations({ intent: 'display' }) : [];
      const hasAppearances = annotations.some(annotation => annotation.hasAppearance || annotation.subtype === 'Widget');
      const sourceSpans = isWord ? removeOverlaidText(spans) : spans;
      let editableSpans: OfficeSpan[] = sourceSpans;
      let rules: PageRule[] | undefined;
      let artwork: Uint8Array | undefined;
      let reference: Uint8Array | undefined;
      options.onProgress(`Preparing layout ${index}/${pdf.numPages}…`);
      if (isWord) {
        const scanMode = options.ocr?.mode;
        const clean = options.ocr?.clean === true;
        const recognize = scanMode === 'every' || (scanMode === 'scanned' && !spans.some(span => !span.invisible) && hasGraphics);
        const reconstruction = scan && (recognize || (clean && hasGraphics))
          ? await scan.read(page, `${index}/${pdf.numPages}`, recognize) : undefined;
        if (reconstruction?.spans.length) {
          editableSpans = reconstruction.spans;
          if (reconstruction.uncertain) warnings.add(`Page ${index} has ${reconstruction.uncertain} low-confidence OCR words. Review text and numbers against the scan.`);
        } else if (recognize) {
          warnings.add(`OCR found no readable text on page ${index}.`);
        }
        if (clean || reconstruction?.spans.length) {
          rules = reconstruction?.rules;
          editableSpans = editableSpans.map(span => ({ ...span, color: '000000', coloredText: undefined }));
        } else if (hasGraphics || hasAppearances) {
          const recognizedText = operators.fnArray.some(op => imageOps.has(op))
            ? sourceSpans.filter(span => span.invisible) : [];
          artwork = await renderPageGraphic(page, { textOps, recognizedText }, pageNumbers ? { signal: options.signal } : undefined);
          if (recognizedText.length) warnings.add(`Page ${index} uses OCR text. Colors behind the recognized text were estimated from nearby pixels.`);
        }
        if (!recognize && !editableSpans.length && (hasGraphics || hasAppearances || operators.fnArray.some(op => textOps.has(op)))) {
          warnings.add(`Page ${index} has no readable PDF text. Use OCR to make its lettering editable.`);
        } else if (complexText) {
          warnings.add(`Page ${index} contains PDF text effects that may look different in Word.`);
        }
      } else {
        if (options.includeReferences || (!spans.length && (hasGraphics || hasAppearances))) reference = await renderPageGraphic(page);
        if (!spans.length && hasGraphics) warnings.add(`Page ${index} has no readable PDF text. Its page image is included in the workbook.`);
        else if (complexText) warnings.add(`Page ${index} has styled or rotated text. Compare the cell positions with the original PDF.`);
      }
      pages.push({ width: viewport.width, height: viewport.height, spans: editableSpans, rules, artwork, reference });
      check(options.signal);
    } finally { page.cleanup(); }
  }
  return { pages, warnings: [...warnings] };
}

const pngBlob = (bytes: Uint8Array) => new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });

async function renderOfficePreview(page: OfficePage, signal?: AbortSignal): Promise<Blob> {
  const scale = Math.min(2, 1600 / Math.max(page.width, page.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(page.width * scale));
  canvas.height = Math.max(1, Math.ceil(page.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Preview requires a browser canvas.');
  try {
    context.scale(scale, scale);
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.width / scale, canvas.height / scale);
    if (page.artwork) {
      const url = URL.createObjectURL(pngBlob(page.artwork));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        check(signal);
        context.drawImage(image, 0, 0, page.width, page.height);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    context.strokeStyle = '#000000';
    context.lineWidth = 0.55;
    context.beginPath();
    for (const rule of page.rules ?? []) {
      context.moveTo(rule.x, rule.y);
      context.lineTo(rule.x + rule.width, rule.y + rule.height);
    }
    context.stroke();
    for (const span of page.spans) {
      context.save();
      const width = span.textWidth ?? span.width;
      if (span.rotation) {
        context.translate(span.x + span.width / 2, span.y + span.height / 2);
        context.rotate(-span.rotation * Math.PI / 180);
        context.translate(-width / 2, -span.fontSize / 2);
      } else {
        context.translate(Math.max(0, span.x), Math.max(0, span.y));
      }
      context.font = `${span.italic ? 'italic ' : ''}${span.bold ? 'bold ' : ''}${span.fontSize}px "${span.font}", sans-serif`;
      context.textBaseline = 'top';
      context.direction = span.rtl ? 'rtl' : 'ltr';
      context.textAlign = span.rtl ? 'right' : 'left';
      context.scale(width / Math.max(1, context.measureText(span.text).width), 1);
      let x = span.rtl ? context.measureText(span.text).width : 0;
      for (const run of span.coloredText ?? [{ text: span.text, color: span.color }]) {
        context.fillStyle = `#${run.color}`;
        context.fillText(run.text, x, 0);
        x += context.measureText(run.text).width * (span.rtl ? -1 : 1);
      }
      context.restore();
    }
    return pngBlob(await canvasBytes(canvas));
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function previewWordPage(pdf: PDFDocumentProxy, pageNumber: number, options: OfficeOptions) {
  const original = await pdf.getPage(pageNumber);
  let before: Blob;
  try {
    before = pngBlob(await renderPageGraphic(original, undefined, { signal: options.signal }));
  } finally {
    original.cleanup();
  }
  const { pages, warnings } = await extractOfficePages(pdf, options, [pageNumber]);
  check(options.signal);
  const page = pages[0];
  const after = await renderOfficePreview(page, options.signal);
  return { before, after, warnings, width: page.width, height: page.height };
}

export type OfficeRow = { y: number; height: number; cells: OfficeSpan[] };
/** Minimal geometric grouping on top of PDF.js extraction; no inferred values or formulas. */
export function groupRows(spans: OfficeSpan[]): OfficeRow[] {
  const rows: (OfficeRow & { baseline: number })[] = [];
  const baseline = (span: OfficeSpan) => span.baseline ?? span.y + span.fontSize * 0.8;
  for (const span of [...spans].sort((a, b) => baseline(a) - baseline(b) || a.x - b.x)) {
    const currentBaseline = baseline(span);
    let row = rows.at(-1);
    if (!row || currentBaseline - row.baseline > Math.min(3, span.fontSize * 0.25)) {
      row = { y: span.y, height: span.height, cells: [], baseline: currentBaseline };
      rows.push(row);
    }
    const bottom = Math.max(row.y + row.height, span.y + span.height);
    row.y = Math.min(row.y, span.y);
    row.height = bottom - row.y;
    row.cells.push({ ...span });
  }
  for (const row of rows) {
    const cells: OfficeSpan[] = [];
    for (const span of row.cells.sort((a, b) => a.x - b.x)) {
      const previous = cells[cells.length - 1];
      const gap = previous ? span.x - (previous.x + previous.width) : Infinity;
      if (previous && !previous.rotation && !span.rotation && previous.rtl === span.rtl && gap >= -1 &&
        gap < Math.max(2, Math.min(previous.fontSize, span.fontSize) * 0.55)) {
        const join = gap > Math.min(span.fontSize, previous.fontSize) * 0.15 && !/\s$/.test(previous.text) && !/^\s/.test(span.text) ? ' ' : '';
        previous.text = span.rtl ? span.text + join + previous.text : previous.text + join + span.text;
        previous.width = Math.max(previous.width, span.x + span.width - previous.x);
      } else cells.push(span);
    }
    row.cells = cells;
  }
  return rows.sort((a, b) => a.y - b.y);
}

export function excelValue(text: string, numeric: boolean): { value: string | number; format: string } {
  // Keep identifiers, leading zeros, >15 digits, commas, scientific notation and formulas as literal text.
  if (numeric && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text) && text.replace(/[-.]/g, '').length <= 15 && !/^-0(?:\.0+)?$/.test(text)) {
    const value = Number(text);
    if (Number.isFinite(value)) return { value, format: text.includes('.') ? '0.' + '0'.repeat(text.split('.')[1].length) : '0' };
  }
  return { value: text, format: '@' };
}

export async function writeWord(pages: OfficePage[], options: OfficeOptions): Promise<Blob> {
  const d = await import('docx');
  const shapes = pages.some(page => page.rules?.length || page.spans.some(span => span.rotation)) ? await import('docx/shapes') : null;
  const sections: import('docx').ISectionOptions[] = [];
  let fitGroup = 0;
  for (let i = 0; i < pages.length; i++) {
    check(options.signal); options.onProgress(`Building editable Word page ${i + 1}/${pages.length}…`); await tick();
    const page = pages[i]; const children: import('docx').Paragraph[] = [];
    const scale = Math.min(1, 1584 / Math.max(page.width, page.height));
    const twips = (points: number) => Math.round(points * scale * 20);
    const landscape = page.width > page.height;
    if (page.artwork) {
      children.push(new d.Paragraph({
        spacing: { before: 0, after: 0, line: 1, lineRule: d.LineRuleType.EXACT },
        children: [new d.ImageRun({
          type: 'png', data: page.artwork,
          transformation: { width: page.width * scale * 4 / 3, height: page.height * scale * 4 / 3 },
          floating: {
            horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.PAGE, offset: 0 },
            verticalPosition: { relative: d.VerticalPositionRelativeFrom.PAGE, offset: 0 },
            behindDocument: true, allowOverlap: true, wrap: { type: d.TextWrappingType.NONE },
          },
        })],
      }));
    }
    if (shapes && page.rules?.length) {
      children.push(new d.Paragraph({
        spacing: { before: 0, after: 0, line: 1, lineRule: d.LineRuleType.EXACT },
        children: page.rules.map(rule => new shapes.ShapeRun({
          type: 'line', line: { color: '000000', width: 0.55 },
          transformation: { width: rule.width * scale * 4 / 3, height: rule.height * scale * 4 / 3 },
          floating: {
            horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.PAGE, offset: Math.round(rule.x * scale * 12700) },
            verticalPosition: { relative: d.VerticalPositionRelativeFrom.PAGE, offset: Math.round(rule.y * scale * 12700) },
            behindDocument: true, allowOverlap: true, wrap: { type: d.TextWrappingType.NONE },
          },
        })),
      }));
    }
    for (const span of page.spans) {
      const x = Math.max(0, span.x), y = Math.max(0, span.y);
      const size = Math.max(1, Math.round(span.fontSize * scale * 2));
      const textWidth = span.textWidth ?? span.width;
      const spacing = { before: 0, after: 0, line: twips(span.fontSize * 1.15), lineRule: d.LineRuleType.EXACT };
      const group = span.coloredText ? ++fitGroup : undefined;
      const runs = (span.coloredText ?? [{ text: span.text, color: span.color }]).map(({ text, color }) =>
        new d.TextRun({ text, color, font: { ascii: span.font, hAnsi: span.font, cs: span.font, eastAsia: span.font },
          size, sizeComplexScript: size, bold: span.bold, italics: span.italic, rightToLeft: span.rtl,
          fitText: { width: Math.max(1, twips(textWidth)), group } }));
      if (span.rotation && shapes) {
        const width = textWidth + 3, height = span.fontSize * 1.4;
        const left = x + (span.width - width) / 2, top = y + (span.height - height) / 2;
        children.push(new d.Paragraph({ spacing: { before: 0, after: 0, line: 1, lineRule: d.LineRuleType.EXACT },
          children: [new shapes.ShapeRun({
            type: 'rectangle', fill: 'none', line: 'none',
            transformation: { width: width * scale * 4 / 3, height: height * scale * 4 / 3, rotation: -span.rotation },
            floating: { horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.PAGE, offset: Math.round(left * scale * 12700) },
              verticalPosition: { relative: d.VerticalPositionRelativeFrom.PAGE, offset: Math.round(top * scale * 12700) },
              allowOverlap: true, wrap: { type: d.TextWrappingType.NONE } },
            textOptions: { verticalAlignment: 'center', margins: { top: 0, bottom: 0, left: 0, right: 0 }, wrap: false },
            children: [new d.Paragraph({ spacing, bidirectional: span.rtl, children: runs })],
          })] }));
        continue;
      }
      const width = Math.max(1, Math.min(page.width - x, textWidth + 3));
      children.push(new d.Paragraph({
        bidirectional: span.rtl,
        frame: { type: 'absolute', position: { x: twips(x), y: twips(y) }, width: twips(width), height: twips(span.height * 1.4),
          anchor: { horizontal: d.FrameAnchorType.PAGE, vertical: d.FrameAnchorType.PAGE }, wrap: d.FrameWrap.NONE, rule: d.HeightRule.ATLEAST, space: { horizontal: 0, vertical: 0 } },
        spacing, children: runs,
      }));
    }
    // End each section with an in-flow anchor so its frames cannot migrate to the following page.
    children.push(new d.Paragraph({ children: [new d.TextRun({ text: '', size: 1 })], spacing: { before: 0, after: 0, line: 1, lineRule: d.LineRuleType.EXACT } }));
    sections.push({ properties: { type: d.SectionType.NEXT_PAGE, page: {
      size: { width: twips(landscape ? page.height : page.width), height: twips(landscape ? page.width : page.height),
        orientation: landscape ? d.PageOrientation.LANDSCAPE : d.PageOrientation.PORTRAIT },
      margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 },
    } }, children });
  }
  const doc = new d.Document({ creator: 'PDF Editor', description: 'Locally reconstructed editable text. Review against the original PDF.', sections });
  options.onProgress('Packaging Word document…'); await tick();
  const blob = await d.Packer.toBlob(doc); check(options.signal); return blob;
}

export async function writeExcel(pages: OfficePage[], options: OfficeOptions): Promise<Blob> {
  const excelModule = await import('exceljs');
  const Excel = excelModule.default ?? excelModule;
  const workbook = new Excel.Workbook(); workbook.creator = 'PDF Editor';
  for (let i = 0; i < pages.length; i++) {
    check(options.signal); options.onProgress(`Building editable worksheet ${i + 1}/${pages.length}…`); await tick();
    const page = pages[i]; const rows = groupRows(page.spans);
    const sheet = workbook.addWorksheet(`Page ${i + 1}`, { views: [{ showGridLines: false }], pageSetup: { orientation: page.width > page.height ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1, paperSize: 9, margins: { left: 0.15, right: 0.15, top: 0.15, bottom: 0.15, header: 0, footer: 0 } } });
    const numericSpans = rows.flatMap(row => row.cells.flatMap((span, index) =>
      !span.rotation && /^[-+]?[$€£]?\d[\d,.]*%?$/.test(span.text.trim())
        ? [{ span, leftLimit: index ? row.cells[index - 1].x + row.cells[index - 1].width : 0, right: span.x + span.width }]
        : [],
    )).sort((a, b) => a.right - b.right);
    for (let start = 0; start < numericSpans.length;) {
      let end = start + 1;
      while (end < numericSpans.length && numericSpans[end].right - numericSpans[start].right <= 2) end++;
      const group = numericSpans.slice(start, end);
      const left = group.reduce((min, item) => Math.min(min, item.span.x), Infinity);
      const right = group.at(-1)!.right;
      if (group.some(item => item.span.x > left + 2) && group.every(item => item.leftLimit <= left && right <= page.width)) {
        for (const { span } of group) {
          span.x = left;
          span.width = right - left;
          span.rightAligned = true;
        }
      }
      start = end;
    }

    // Cluster nearby starts, then keep wider cells across available columns.
    const boundaries = [0];
    const positions = rows.flatMap(row => row.cells.flatMap(cell =>
      cell.rightAligned ? [cell.x, cell.x + cell.width] : [cell.x]));
    const tolerance = Math.max(2, page.width / 12000);
    for (const x of positions.sort((a, b) => a - b)) {
      if (x > boundaries.at(-1)! + tolerance && x < page.width - tolerance) boundaries.push(x);
    }
    boundaries.push(page.width);
    for (let c = 0; c < boundaries.length - 1; c++) {
      sheet.getColumn(c + 1).width = Math.min(255, Math.max(0.2, (boundaries[c + 1] - boundaries[c]) * 4 / 3 / 7));
    }
    const columnAt = (x: number) => {
      let low = 0, high = boundaries.length - 2;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (boundaries[middle] <= x + tolerance) low = middle;
        else high = middle - 1;
      }
      return low;
    };
    let rowIndex = 1; let bottom = 0;
    const addSpace = (height: number) => {
      while (height > 2) {
        const part = Math.min(409, height);
        sheet.getRow(rowIndex++).height = part;
        height -= part;
      }
    };
    for (const row of rows) {
      addSpace(row.y - bottom);
      const tracks: { span: OfficeSpan; column: number }[][] = [];
      for (const span of row.cells) {
        const column = columnAt(span.x);
        let track = tracks.find(line => (line.at(-1)?.column ?? -1) < column);
        if (!track) { track = []; tracks.push(track); }
        track.push({ span, column });
      }
      const rowHeight = Math.min(409, row.cells.reduce((height, cell) => Math.max(height, cell.fontSize * 1.2), row.height));
      for (const track of tracks) {
        sheet.getRow(rowIndex).height = rowHeight;
        for (const [j, { span, column }] of track.entries()) {
          const limit = track[j + 1]?.column ?? boundaries.length - 1;
          let end = column;
          while (end + 1 < limit && boundaries[end + 1] < span.x + span.width - tolerance) end++;
          if (end > column) sheet.mergeCells(rowIndex, column + 1, rowIndex, end + 1);
          const cell = sheet.getCell(rowIndex, column + 1); const value = excelValue(span.text, options.numericCells);
          cell.value = value.value; cell.numFmt = value.format;
          cell.font = { name: span.font, size: Math.min(409, span.fontSize), bold: span.bold, italic: span.italic, color: { argb: `FF${span.color}` } };
          cell.alignment = { vertical: 'top', horizontal: span.rightAligned || span.rtl ? 'right' : 'left',
            textRotation: span.rotation === undefined ? undefined : Math.max(-90, Math.min(90, span.rotation)),
            readingOrder: span.rtl ? 'rtl' : undefined, shrinkToFit: end + 1 === limit && limit < boundaries.length - 1 };
        }
        rowIndex++;
      }
      bottom = Math.max(bottom, row.y) + rowHeight * tracks.length;
    }
    addSpace(page.height - bottom);
    sheet.pageSetup.printArea = `A1:${sheet.getColumn(boundaries.length - 1).letter}${Math.max(1, rowIndex - 1)}`;
    if (page.reference) {
      const reference = rows.length ? workbook.addWorksheet(`Reference ${i + 1}`) : sheet;
      const imageId = workbook.addImage({ buffer: page.reference as unknown as import('exceljs').Buffer, extension: 'png' });
      reference.addImage(imageId, { tl: { col: 0, row: 0 }, ext: { width: page.width * 4 / 3, height: page.height * 4 / 3 } });
    }
  }
  options.onProgress('Packaging Excel workbook…'); await tick();
  const bytes = await workbook.xlsx.writeBuffer(); check(options.signal);
  return new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export async function convertPdfToOffice(pdf: PDFDocumentProxy, options: OfficeOptions): Promise<OfficeResult> {
  const { pages, warnings } = await extractOfficePages(pdf, options);
  if (options.format === 'docx' && options.ocr?.clean) {
    if (!pages.some(page => page.spans.length)) throw new Error('No readable text was found. Check the OCR language and upload a clearer scan.');
    warnings.unshift('The white Word copy uses positioned editable text and detected table rules. Review OCR and complex layouts against the source.');
  } else if (options.format === 'docx') warnings.unshift('Page artwork and editable text retain their PDF positions. Word may substitute fonts.');
  else warnings.unshift('Excel infers rows and columns from PDF positions. Reference sheets show the original page design for comparison.');
  const blob = options.format === 'docx' ? await writeWord(pages, options) : await writeExcel(pages, options);
  return { blob, warnings, pages: pages.length, textItems: pages.reduce((n, page) => n + page.spans.length, 0) };
}
