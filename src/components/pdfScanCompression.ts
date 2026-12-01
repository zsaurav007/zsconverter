import type { PDFPageProxy } from 'pdfjs-dist';
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObject, PDFRawStream, PDFRef } from 'pdf-lib';
import { hasSignature, saveLosslessPdf } from './pdfCompression';
import { loadPdfJs, pdfAssets } from './pdfRuntime';

type PdfJs = Awaited<ReturnType<typeof loadPdfJs>>;
type DecodedImage = {
  width: number; height: number; kind?: number; data?: Uint8Array | Uint8ClampedArray;
  bitmap?: ImageBitmap; ref?: string;
};
type ImageStream = { ref: PDFRef; stream: PDFRawStream };

const resourcesName = PDFName.of('Resources');
const xObjectsName = PDFName.of('XObject');
const subtypeName = PDFName.of('Subtype');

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

function canEncodeImage({ dict }: PDFRawStream) {
  const bits = dict.lookup(PDFName.of('BitsPerComponent'));
  const space = dict.lookup(PDFName.of('ColorSpace'));
  return bits instanceof PDFNumber && [1, 2, 4, 8, 16].includes(bits.asNumber())
    && (space instanceof PDFName || space instanceof PDFArray)
    && dict.lookup(PDFName.of('ImageMask')) !== PDFBool.True
    && !['SMask', 'Mask', 'SMaskInData', 'Alternates', 'OC'].some(key => dict.has(PDFName.of(key)));
}

function scanCandidates(pdf: PDFDocument) {
  const counts = referenceCounts(pdf);
  const pageReferences = new Map<PDFRef, number>();
  const visitedEntries = new Map<PDFDict, Set<PDFName>>();
  const children = new Map<PDFObject, PDFObject[]>();
  const images = new Map<PDFObject, ImageStream>();
  const readEntry = (owner: PDFDict, key: PDFName) => {
    const value = owner.get(key);
    if (value instanceof PDFRef) {
      let entries = visitedEntries.get(owner);
      if (!entries) visitedEntries.set(owner, entries = new Set());
      if (!entries.has(key)) {
        entries.add(key);
        pageReferences.set(value, (pageReferences.get(value) ?? 0) + 1);
      }
    }
    return value;
  };
  const discoverResources = (owner: PDFDict): PDFObject | undefined => {
    const resources = readEntry(owner, resourcesName);
    if (!resources || children.has(resources)) return resources;
    const dictionary = pdf.context.lookup(resources);
    const xObjects = dictionary instanceof PDFDict ? readEntry(dictionary, xObjectsName) : undefined;
    children.set(resources, xObjects ? [xObjects] : []);
    if (!xObjects || children.has(xObjects)) return resources;
    const names = pdf.context.lookup(xObjects);
    const entries: PDFRef[] = [];
    children.set(xObjects, entries);
    if (!(names instanceof PDFDict)) return resources;
    for (const [name, ref] of names.entries()) {
      if (!(ref instanceof PDFRef)) continue;
      const stream = pdf.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) continue;
      const subtype = stream.dict.get(subtypeName);
      if (subtype === PDFName.of('Form')) {
        if (!children.has(ref)) {
          children.set(ref, []);
          const nested = discoverResources(stream.dict);
          if (nested) children.set(ref, [nested]);
        }
      } else if (subtype === PDFName.of('Image') && stream.getContentsSize() >= 1024 && canEncodeImage(stream)) {
        images.set(ref, { ref, stream });
      } else {
        continue;
      }
      readEntry(names, name);
      entries.push(ref);
    }
    return resources;
  };
  const roots = pdf.getPages().map(({ node }) => {
    let owner: PDFDict | undefined;
    node.ascend(ancestor => { if (!owner && ancestor.has(resourcesName)) owner = ancestor; });
    return owner && discoverResources(owner);
  });
  const collect = (pending: PDFObject[]) => {
    const visited = new Set<PDFObject>();
    const found: ImageStream[] = [];
    while (pending.length) {
      const object = pending.pop()!;
      if (visited.has(object)) continue;
      visited.add(object);
      const image = images.get(object);
      if (image) found.push(image);
      for (const child of children.get(object) ?? []) pending.push(child);
    }
    return found;
  };
  // A resource referenced elsewhere may also be used in an annotation, mask or other artwork.
  const external = [...pageReferences].filter(([ref, count]) => counts.get(ref) !== count).map(([ref]) => ref);
  const protectedImages = new Set(collect(external).map(({ ref }) => ref));
  return roots.flatMap((root, index) => {
    const images = root ? collect([root]).filter(({ ref }) => !protectedImages.has(ref)) : [];
    return images.length ? [{ images, index }] : [];
  });
}

async function scanImageIds(page: PDFPageProxy, { OPS, AnnotationMode }: PdfJs): Promise<Set<string>> {
  const allowed = new Set<number>([
    OPS.dependency, OPS.save, OPS.restore, OPS.transform, OPS.setGState, OPS.clip, OPS.eoClip, OPS.endPath,
    OPS.beginMarkedContent, OPS.beginMarkedContentProps, OPS.endMarkedContent, OPS.setFillRGBColor, OPS.setStrokeRGBColor,
    OPS.beginText, OPS.endText, OPS.setFont, OPS.setTextRenderingMode, OPS.setTextMatrix, OPS.moveText,
    OPS.setLeadingMoveText, OPS.setLeading, OPS.nextLine, OPS.setCharSpacing, OPS.setWordSpacing, OPS.setHScale, OPS.setTextRise,
    OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd, OPS.endGroup, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup,
  ]);
  const text = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
  const operators = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
  const ids = new Set<string>();
  const stack: boolean[] = [];
  let invisible = false;
  for (let i = 0; i < operators.fnArray.length; i++) {
    const op = operators.fnArray[i];
    const arg = operators.argsArray[i]?.[0];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) stack.push(invisible);
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) invisible = stack.pop() ?? false;
    else if (op === OPS.setTextRenderingMode) invisible = arg === 3;
    if ((op === OPS.paintImageXObject || op === OPS.paintImageXObjectRepeat) && typeof arg === 'string') ids.add(arg);
    else if (!allowed.has(op) && !(text.has(op) && invisible) && !(op === OPS.constructPath && arg === OPS.endPath)
      && !(op === OPS.beginGroup && arg && !arg.smask)) {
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
  const bitStride = image.kind === ImageKind.GRAYSCALE_1BPP ? Math.ceil(image.width / 8) : 0;
  if (!image.bitmap && (!bytes || bytes.length !== image.height * (bitStride || image.width * channels))) return;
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
        const row = Math.floor(y * image.height / height);
        for (let x = 0; x < width; x++) {
          const column = Math.floor(x * image.width / width);
          const from = (row * image.width + column) * channels;
          const to = (y * width + x) * 4;
          if (bitStride) {
            const level = (bytes[row * bitStride + (column >> 3)] & (128 >> (column & 7))) ? 255 : 0;
            resized.data[to] = resized.data[to + 1] = resized.data[to + 2] = level;
          } else {
            resized.data[to] = bytes[from];
            resized.data[to + 1] = bytes[from + 1];
            resized.data[to + 2] = bytes[from + 2];
          }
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

  const candidates = scanCandidates(pdf);
  if (!candidates.length) return fallback;
  const pdfjs = await loadPdfJs().catch(() => undefined);
  if (!pdfjs) return fallback;
  signal?.throwIfAborted();
  const task = pdfjs.getDocument({ ...pdfAssets, data: new Uint8Array(bytes) });
  const cancel = () => { void task.destroy().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  const protectedImages = new Set<PDFRef>();
  const replacements = new Map<PDFRef, PDFRawStream>();
  try {
    const source = await task.promise;
    for (const { index, images } of candidates) {
      signal?.throwIfAborted();
      onProgress(`Checking scan page ${index + 1}/${source.numPages}…`);
      const page = await source.getPage(index + 1);
      try {
        const ids = await scanImageIds(page, pdfjs);
        if (!ids.size) {
          for (const { ref } of images) protectedImages.add(ref);
          continue;
        }
        const pageImages = new Map(images.map(image => [`${image.ref.objectNumber}R${image.ref.generationNumber || ''}`, image]));
        for (const id of ids) {
          const image = await decodedScan(page, id, signal);
          signal?.throwIfAborted();
          const match = image?.ref && pageImages.get(image.ref);
          if (!image || !match || protectedImages.has(match.ref) || replacements.has(match.ref)) continue;
          const result = await encodeScan(image, strength, pdfjs);
          if (!result || result.jpeg.size + 32 >= match.stream.getContentsSize()) continue;
          const dict = match.stream.dict.clone();
          dict.delete(PDFName.of('DecodeParms'));
          dict.delete(PDFName.of('Decode'));
          dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
          dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
          dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
          dict.set(PDFName.of('Width'), PDFNumber.of(result.width));
          dict.set(PDFName.of('Height'), PDFNumber.of(result.height));
          replacements.set(match.ref, PDFRawStream.of(dict, new Uint8Array(await result.jpeg.arrayBuffer())));
        }
      } catch {
        signal?.throwIfAborted();
        for (const { ref } of images) protectedImages.add(ref);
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
  for (const ref of protectedImages) replacements.delete(ref);
  const scans = replacements.size;
  if (!scans) return fallback;
  for (const [ref, replacement] of replacements) pdf.context.assign(ref, replacement);
  const compressed = await saveLosslessPdf(pdf);
  signal?.throwIfAborted();
  return compressed.length < blob.size
    ? { blob: new Blob([Uint8Array.from(compressed).buffer], { type: 'application/pdf' }), scans }
    : fallback;
}
