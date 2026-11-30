import type { PDFPageProxy } from 'pdfjs-dist';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib';
import { hasSignature, saveLosslessPdf } from './pdfCompression';
import { loadPdfJs, pdfAssets } from './pdfRuntime';

type PdfJs = Awaited<ReturnType<typeof loadPdfJs>>;
type DecodedImage = {
  width: number; height: number; kind?: number; data?: Uint8Array | Uint8ClampedArray;
  bitmap?: ImageBitmap; ref?: string;
};

function referenceCounts(pdf: PDFDocument): Map<PDFRef, number> {
  const references = new Map<PDFRef, number>();
  const pending = pdf.context.enumerateIndirectObjects().map(([, object]) => object);
  while (pending.length) {
    const object = pending.pop();
    if (object instanceof PDFRef) references.set(object, (references.get(object) ?? 0) + 1);
    else if (object instanceof PDFDict) for (const [, value] of object.entries()) pending.push(value);
    else if (object instanceof PDFArray) for (const value of object.asArray()) pending.push(value);
    else if (object instanceof PDFRawStream) pending.push(object.dict);
  }
  return references;
}

function scanImages(pdf: PDFDocument, page: PDFDict, counts: Map<PDFRef, number>) {
  const getOwnedDictionary = (owner: PDFDict, key: string) => {
    const value = owner.get(PDFName.of(key));
    if (value instanceof PDFDict) return value;
    if (value instanceof PDFRef && counts.get(value) === 1) return pdf.context.lookupMaybe(value, PDFDict);
  };
  const resources = getOwnedDictionary(page, 'Resources');
  const images = resources && getOwnedDictionary(resources, 'XObject')?.entries();
  return (images ?? []).flatMap(([, ref]) => {
    if (!(ref instanceof PDFRef) || counts.get(ref) !== 1) return [];
    const stream = pdf.context.lookup(ref);
    if (!(stream instanceof PDFRawStream) || stream.getContentsSize() < 1024) return [];
    const { dict } = stream;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) return [];
    const space = dict.lookup(PDFName.of('ColorSpace'));
    const bits = dict.lookup(PDFName.of('BitsPerComponent'));
    if (space !== PDFName.of('DeviceRGB') && space !== PDFName.of('DeviceGray')) return [];
    if (!(bits instanceof PDFNumber) || bits.asNumber() !== 8) return [];
    if (['SMask', 'Mask', 'ImageMask', 'SMaskInData', 'Decode', 'Alternates', 'OC'].some(key => dict.has(PDFName.of(key)))) return [];
    return [{ ref, stream }];
  });
}

async function scanImageIds(page: PDFPageProxy, { OPS, AnnotationMode }: PdfJs): Promise<Set<string>> {
  const allowed = new Set<number>([
    OPS.dependency, OPS.save, OPS.restore, OPS.transform, OPS.setGState, OPS.clip, OPS.eoClip, OPS.endPath,
    OPS.beginMarkedContent, OPS.beginMarkedContentProps, OPS.endMarkedContent, OPS.setFillRGBColor, OPS.setStrokeRGBColor,
    OPS.beginText, OPS.endText, OPS.setFont, OPS.setTextRenderingMode, OPS.setTextMatrix, OPS.moveText,
    OPS.setLeadingMoveText, OPS.setLeading, OPS.nextLine, OPS.setCharSpacing, OPS.setWordSpacing, OPS.setHScale, OPS.setTextRise,
  ]);
  const text = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  const operators = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
  const ids = new Set<string>();
  const stack: boolean[] = [];
  let invisible = false;
  for (let i = 0; i < operators.fnArray.length; i++) {
    const op = operators.fnArray[i];
    const arg = operators.argsArray[i]?.[0];
    if (op === OPS.save) stack.push(invisible);
    else if (op === OPS.restore) invisible = stack.pop() ?? false;
    else if (op === OPS.setTextRenderingMode) invisible = arg === 3;
    if (op === OPS.paintImageXObject && typeof arg === 'string') ids.add(arg);
    else if (!allowed.has(op) && !(text.has(op) && invisible) && !(op === OPS.constructPath && arg === OPS.endPath)) {
      return new Set();
    }
  }
  return ids;
}

function decodedScan(page: PDFPageProxy, id: string, signal?: AbortSignal): Promise<DecodedImage | null> {
  const objects = id.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise(resolve => {
    const finish = (data: DecodedImage | null) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      return resolve(data);
    };
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, 10000);
    if (signal?.aborted) cancel();
    else {
      signal?.addEventListener('abort', cancel, { once: true });
      objects.get(id, finish);
    }
  });
}

async function encodeScan(image: DecodedImage, strength: number, { ImageKind }: PdfJs) {
  const bytes = image.data;
  const channels = image.kind === ImageKind.RGB_24BPP ? 3 : image.kind === ImageKind.RGBA_32BPP ? 4 : 0;
  if (!image.bitmap && (!bytes || !channels || bytes.length !== image.width * image.height * channels)) return;
  const ratio = strength / 100;
  const scale = Math.min(1, (4200 - 2800 * ratio) / Math.max(image.width, image.height),
    Math.sqrt(6500000 / (image.width * image.height)));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return;
    if (image.bitmap) {
      context.imageSmoothingQuality = 'high';
      context.drawImage(image.bitmap, 0, 0, width, height);
    } else if (bytes) {
      const resized = context.createImageData(width, height);
      for (let y = 0; y < height; y++) {
        const row = Math.floor(y * image.height / height) * image.width;
        for (let x = 0; x < width; x++) {
          const from = (row + Math.floor(x * image.width / width)) * channels;
          const to = (y * width + x) * 4;
          resized.data[to] = bytes[from];
          resized.data[to + 1] = bytes[from + 1];
          resized.data[to + 2] = bytes[from + 2];
          resized.data[to + 3] = 255;
        }
      }
      context.putImageData(resized, 0, 0);
    }
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.90 - ratio * 0.45));
    if (jpeg?.type !== 'image/jpeg') return;
    return { jpeg, width, height };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export type ScanCompression = { blob: Blob; scans: number };

/** Replace eligible image streams while leaving PDF pages and their content streams intact. */
export async function compressScanImages(
  blob: Blob, strength: number, onProgress: (message: string) => void, signal?: AbortSignal,
): Promise<ScanCompression> {
  signal?.throwIfAborted();
  const fallback = { blob, scans: 0 };
  if (strength <= 0) return fallback;
  let pdf: PDFDocument;
  const bytes = await blob.arrayBuffer();
  try { pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }); }
  catch { return fallback; }
  signal?.throwIfAborted();
  if (pdf.catalog.AcroForm() || hasSignature(pdf)) return fallback;
  const sourceApplication = `${pdf.getCreator() ?? ''} ${pdf.getProducer() ?? ''}`.replace(/[®™]/g, '');
  if (/\b(?:microsoft|ms)\s*(?:office|word|excel)\b/i.test(sourceApplication)) return fallback;

  const counts = referenceCounts(pdf);
  const candidates = pdf.getPages().flatMap((page, index) => {
    const images = scanImages(pdf, page.node, counts);
    return images.length ? [{ images, index }] : [];
  });
  if (!candidates.length) return fallback;
  const pdfjs = await loadPdfJs().catch(() => undefined);
  if (!pdfjs) return fallback;
  signal?.throwIfAborted();
  const task = pdfjs.getDocument({ ...pdfAssets, data: new Uint8Array(bytes) });
  const cancel = () => { void task.destroy().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let scans = 0;
  try {
    const source = await task.promise;
    for (const { index, images } of candidates) {
      signal?.throwIfAborted();
      onProgress(`Checking scan page ${index + 1}/${source.numPages}…`);
      const page = await source.getPage(index + 1);
      try {
        const owned = new Map(images.map(image => [`${image.ref.objectNumber}R${image.ref.generationNumber || ''}`, image]));
        for (const id of await scanImageIds(page, pdfjs)) {
          const image = await decodedScan(page, id, signal);
          signal?.throwIfAborted();
          const match = image?.ref && owned.get(image.ref);
          if (!image || !match) continue;
          owned.delete(image.ref!);
          const result = await encodeScan(image, strength, pdfjs);
          if (!result || result.jpeg.size + 32 >= match.stream.getContentsSize()) continue;
          const dict = match.stream.dict.clone();
          dict.delete(PDFName.of('DecodeParms'));
          dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
          dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
          dict.set(PDFName.of('Width'), PDFNumber.of(result.width));
          dict.set(PDFName.of('Height'), PDFNumber.of(result.height));
          pdf.context.assign(match.ref, PDFRawStream.of(dict, new Uint8Array(await result.jpeg.arrayBuffer())));
          scans++;
        }
      } catch {
        // The original stream remains available if a scan cannot be decoded or encoded.
        signal?.throwIfAborted();
      } finally {
        page.cleanup();
      }
    }
  } catch {
    signal?.throwIfAborted();
    return fallback;
  } finally {
    signal?.removeEventListener('abort', cancel);
    await task.destroy().catch(() => {});
  }
  signal?.throwIfAborted();
  if (!scans) return fallback;
  const compressed = await saveLosslessPdf(pdf);
  signal?.throwIfAborted();
  return compressed.length < blob.size
    ? { blob: new Blob([Uint8Array.from(compressed).buffer], { type: 'application/pdf' }), scans }
    : fallback;
}
