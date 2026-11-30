import { PDFDocument, PDFDict, PDFName, PDFRawStream } from 'pdf-lib';

const filter = PDFName.of('Filter');
const decodeParms = PDFName.of('DecodeParms');
const byteRange = PDFName.of('ByteRange');

export function hasSignature(pdf: PDFDocument): boolean {
  return pdf.context.enumerateIndirectObjects().some(([, object]) => object instanceof PDFDict && object.has(byteRange));
}

export async function saveLosslessPdf(pdf: PDFDocument): Promise<Uint8Array> {
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    // Existing filters and their data, including JPEG, JPX and JBIG2, stay intact.
    if (!(object instanceof PDFRawStream) || object.dict.has(filter) || object.dict.has(decodeParms) || object.getContentsSize() < 64) continue;
    const compressed = pdf.context.flateStream(object.getContents());
    if (compressed.getContentsSize() + 32 >= object.getContentsSize()) continue;
    const dict = object.dict.clone();
    dict.set(filter, PDFName.of('FlateDecode'));
    pdf.context.assign(ref, PDFRawStream.of(dict, compressed.getContents()));
  }
  return pdf.save({ useObjectStreams: true, objectsPerTick: 25, updateFieldAppearances: false });
}

export async function compressOriginalPdf(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
    // Rewriting bytes invalidates signatures. Keep form documents intact as well.
    if (pdf.catalog.AcroForm() || hasSignature(pdf)) return bytes;
    const compressed = await saveLosslessPdf(pdf);
    return compressed.length < bytes.length ? compressed : bytes;
  } catch {
    // The original file is still a valid export if the PDF writer can't process it.
    return bytes;
  }
}
