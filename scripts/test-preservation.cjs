const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { PDFDocument, PDFName, PDFRawStream, StandardFonts, TextRenderingMode, degrees, drawObject, setTextRenderingMode } = require('pdf-lib');
const { createCanvas } = require('@napi-rs/canvas');

const readComponent = name => fs.readFileSync(path.join(__dirname, '../src/components', name), 'utf8');
const compile = source => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const compression = {};
new Function('require', 'exports', compile(readComponent('pdfCompression.ts')))(require, compression);
const scanCompression = {};
const runtime = {
  loadPdfJs: () => import('pdfjs-dist/legacy/build/pdf.mjs'),
  pdfAssets: { useSystemFonts: true, isOffscreenCanvasSupported: false },
};
const dependencies = name => name === './pdfCompression' ? compression : name === './pdfRuntime' ? runtime : require(name);
new Function('require', 'exports', compile(readComponent('pdfScanCompression.ts')))(dependencies, scanCompression);
const editor = readComponent('PdfEditor.tsx');
const core = editor.slice(editor.indexOf('  const settingsKey ='), editor.indexOf('  const runCompression ='));
const makeGenerator = new Function('context', `with (context) { ${compile(core)} return generatePdfBlob; }`);
const asPdfBlob = bytes => new Blob([bytes], { type: 'application/pdf' });
const pageItem = (fileId, sourceIndex) => ({
  fileId, id: `${fileId}-${sourceIndex}`, sourceIndex, url: 'preview', originalUrl: 'preview',
  brightness: 0, contrast: 0, saturation: 0, hue: 0, grayscale: false,
  sepia: 0, sharpen: 0, rotation: 0, fineRotation: 0, scale: 1,
});

async function checkSmartCompression() {
  const document = await PDFDocument.create();
  document.setTitle('Scan and office pages');
  const canvas = createCanvas(1650, 1250);
  const context = canvas.getContext('2d');
  const pixels = context.createImageData(canvas.width, canvas.height);
  let state = 84539;
  for (let i = 0; i < pixels.data.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    pixels.data[i] = state >>> 24;
    pixels.data[i + 1] = (state >>> 16) & 255;
    pixels.data[i + 2] = (state >>> 8) & 255;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  const originalPhoto = canvas.toBuffer('image/jpeg');
  const sharedPhoto = await document.embedJpg(originalPhoto);
  const scannedPhoto = await document.embedJpg(originalPhoto);
  const vectorPhoto = await document.embedJpg(originalPhoto);
  const word = document.addPage([400, 600]);
  word.drawImage(sharedPhoto, { x: 10, y: 10, width: 380, height: 350 });
  word.drawText('Excel subtotal 123.45', { x: 15, y: 510 });
  const photoPage = document.addPage([500, 370]);
  photoPage.setRotation(degrees(90));
  photoPage.drawImage(scannedPhoto, { x: 0, y: 0, width: 500, height: 370 });
  const sharedPage = document.addPage([500, 370]);
  sharedPage.drawImage(sharedPhoto, { x: 0, y: 0, width: 500, height: 370 });
  const chart = document.addPage([400, 600]);
  chart.drawImage(vectorPhoto, { x: 15, y: 50, width: 380, height: 300 });
  chart.drawLine({ start: { x: 10, y: 530 }, end: { x: 250, y: 540 } });
  const scanPng = await document.embedPng(canvas.toBuffer('image/png'));
  const scanJpeg = await document.embedJpg(originalPhoto);
  const tiled = document.addPage([500, 600]);
  tiled.drawImage(scanPng, { x: 0, y: 300, width: 500, height: 300 });
  tiled.drawImage(scanJpeg, { x: 0, y: 0, width: 500, height: 300 });
  tiled.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  tiled.drawText('Searchable scan 456.78', { x: 15, y: 510 });
  const original = asPdfBlob(await document.save());
  global.document = { createElement: () => createCanvas(1, 1) };
  try {
    const lossless = await scanCompression.compressScanImages(original, 0, () => {});
    assert.equal(lossless.blob, original);
    const strong = await scanCompression.compressScanImages(original, 100, () => {});
    assert.equal(strong.scans, 3);
    assert(strong.blob.size < original.size);
    const result = await PDFDocument.load(await strong.blob.arrayBuffer());
    assert.equal(result.getTitle(), 'Scan and office pages');
    assert.equal(result.getPageCount(), 5);
    assert.equal(result.getPage(1).getRotation().angle, 90);
    assert.deepEqual(result.getPage(1).getSize(), { width: 500, height: 370 });
    const text = await readText(strong.blob);
    assert.match(text[0], /Excel subtotal 123\.45/);
    assert.match(text[4], /Searchable scan 456\.78/);
    const imageData = ref => result.context.lookup(ref).getContents();
    assert.deepEqual(Buffer.from(imageData(sharedPhoto.ref)), originalPhoto);
    assert.deepEqual(Buffer.from(imageData(vectorPhoto.ref)), originalPhoto);
    assert(imageData(scannedPhoto.ref).length < originalPhoto.length);
    assert.equal(result.context.lookup(scanPng.ref).dict.get(PDFName.of('Filter')), PDFName.of('DCTDecode'));
    assert(imageData(scanJpeg.ref).length < originalPhoto.length);

    const controller = new AbortController();
    await assert.rejects(scanCompression.compressScanImages(original, 100, () => controller.abort(), controller.signal),
      { name: 'AbortError' });

    document.setCreator('Microsoft Excel');
    const fromOffice = asPdfBlob(await document.save());
    assert.equal((await scanCompression.compressScanImages(fromOffice, 100, () => {})).blob, fromOffice);

    const scanner = await PDFDocument.create();
    const nestedImage = await scanner.embedJpg(originalPhoto);
    const protectedImage = await scanner.embedJpg(originalPhoto);
    const addForm = image => scanner.context.register(scanner.context.flateStream(
      'q\n500 0 0 370 0 0 cm\n/Scan Do\nQ\n',
      { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 500, 370], Resources: { XObject: { Scan: image.ref } } },
    ));
    const scanForm = addForm(nestedImage);
    const appearanceForm = addForm(protectedImage);
    const first = scanner.addPage([500, 370]);
    const second = scanner.addPage([500, 370]);
    for (const page of [first, second]) page.pushOperators(drawObject(PDFName.of('ScanForm')));
    first.pushOperators(drawObject(PDFName.of('AppearanceForm')));
    first.node.addAnnot(scanner.context.register(scanner.context.obj({
      Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 500, 370], AP: { N: appearanceForm },
    })));
    const resources = scanner.context.register(scanner.context.obj({
      XObject: { ScanForm: scanForm, AppearanceForm: appearanceForm },
    }));
    first.node.Parent().set(PDFName.of('Resources'), resources);
    first.node.delete(PDFName.of('Resources'));
    second.node.delete(PDFName.of('Resources'));

    const repeated = scanner.addPage([600, 370]);
    repeated.node.set(PDFName.of('Resources'), scanner.context.obj({}));
    const repeatedImage = await scanner.embedJpg(originalPhoto);
    const repeatName = repeated.node.newXObject('Tile', repeatedImage.ref);
    const placement = [0, 200, 400].map(x => `q\n200 0 0 370 ${x} 0 cm\n${repeatName} Do\nQ\n`).join('');
    repeated.node.set(PDFName.of('Contents'), scanner.context.register(scanner.context.flateStream(placement)));

    const packed = scanner.addPage([500, 370]);
    packed.node.set(PDFName.of('Resources'), scanner.context.obj({}));
    const width = 3501;
    const height = 1501;
    const bits = Uint8Array.from({ length: Math.ceil(width / 8) * height }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state >>> 24;
    });
    const packedImage = scanner.context.register(scanner.context.flateStream(bits, {
      Type: 'XObject', Subtype: 'Image', Width: width, Height: height,
      ColorSpace: 'DeviceGray', BitsPerComponent: 1, Decode: [1, 0],
    }));
    const packedName = packed.node.newXObject('Packed', packedImage);
    packed.node.set(PDFName.of('Contents'), scanner.context.register(scanner.context.flateStream(
      `q\n500 0 0 370 0 0 cm\n${packedName} Do\nQ\n`,
    )));
    const scannerOriginal = asPdfBlob(await scanner.save());
    const scannerCompressed = await scanCompression.compressScanImages(scannerOriginal, 100, () => {});
    assert.equal(scannerCompressed.scans, 3);
    assert(scannerCompressed.blob.size < scannerOriginal.size);
    const compressedScanner = await PDFDocument.load(await scannerCompressed.blob.arrayBuffer());
    for (const image of [nestedImage, repeatedImage]) {
      assert(compressedScanner.context.lookup(image.ref).getContentsSize() < originalPhoto.length);
    }
    assert.deepEqual(Buffer.from(compressedScanner.context.lookup(protectedImage.ref).getContents()), originalPhoto);
    const packedStream = compressedScanner.context.lookup(packedImage);
    assert.equal(packedStream.dict.get(PDFName.of('BitsPerComponent')).asNumber(), 8);
    assert.equal(packedStream.dict.has(PDFName.of('Decode')), false);
  } finally {
    delete global.document;
  }
}

async function readText(blob) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useSystemFonts: true }).promise;
  try {
    const pages = [];
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i);
      pages.push((await page.getTextContent()).items.map(item => item.str ?? '').join(' '));
    }
    return pages;
  } finally {
    await document.destroy();
  }
}

async function main() {
  const doc = await PDFDocument.create();
  doc.setTitle('Invoices');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const first = doc.addPage([400, 600]);
  first.drawText('Invoice A 12345.67', { font, x: 25, y: 500 });
  first.node.addContentStream(doc.context.register(doc.context.stream('% Safe to deflate\n'.repeat(400))));
  const second = doc.addPage([400, 600]);
  second.drawText('Invoice B 98765.43', { font, x: 25, y: 500 });
  const canvas = createCanvas(48, 64);
  const context = canvas.getContext('2d');
  context.fillStyle = '#125479';
  context.fillRect(0, 0, 48, 64);
  const jpeg = canvas.toBuffer('image/jpeg');
  second.drawImage(await doc.embedJpg(jpeg), { x: 20, y: 100, width: 48, height: 64 });
  const bytes = await doc.save({ useObjectStreams: false });

  const pages = [pageItem('a', 0), pageItem('a', 1)];
  const sources = { current: new Map([['a', { bytes, size: bytes.length, pdf: { numPages: 2 } }]]) };
  const generator = overrides => makeGenerator({
    ...compression, PDFDocument, degrees, asPdfBlob, pages, sources, signatures: [],
    exportCache: { current: null }, watermarkText: '', watermarkPlacement: 'center', watermarkOpacity: 30,
    addPageNumbers: false, cleanWatermarks: false, encryptPassword: '', exportFormat: 'pdf',
    numericCells: false, includeReferences: true, rasterizeEdits: false, compressionStrength: 0,
    cleanWord: false, ocrMode: 'scanned', ocrLanguage: 'ben+eng', setLoadingText() {},
    yieldUI: async () => {}, renderPageToCanvas() { throw new Error('Unexpected rasterization'); },
    ...overrides,
  });
  const generate = generator();
  const compressed = await generate();
  assert(compressed.size < bytes.length);
  assert.equal(await generate(), compressed);
  assert.deepEqual(await readText(compressed), ['Invoice A 12345.67', 'Invoice B 98765.43']);
  const saved = await PDFDocument.load(await compressed.arrayBuffer());
  assert.equal(saved.getTitle(), 'Invoices');
  const image = saved.context.enumerateIndirectObjects().map(([, object]) => object).find(object =>
    object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
  assert.equal(image.dict.get(PDFName.of('Filter')), PDFName.of('DCTDecode'));
  assert.deepEqual(Buffer.from(image.getContents()), jpeg);

  const reordered = [{ ...pages[1], rotation: 90 }, pages[0]];
  const edited = await generator({ pages: reordered })();
  const parsed = await PDFDocument.load(await edited.arrayBuffer());
  assert.equal(parsed.getPage(0).getRotation().angle, 90);
  assert.equal(parsed.getPage(0).getWidth(), 400);
  assert.deepEqual(await readText(edited), ['Invoice B 98765.43', 'Invoice A 12345.67']);
  assert.deepEqual(await readText(await generate([pages[1]])), ['Invoice B 98765.43']);
  await assert.rejects(generator({ pages: [{ ...pages[0], brightness: 20 }] })(), /pixel edits/);
  await assert.rejects(generator({ encryptPassword: 'password' })(), /Output encryption is unavailable/);

  const form = await PDFDocument.create();
  form.addPage();
  form.addPage();
  form.getForm().createTextField('customer');
  const formBytes = await form.save();
  const formSources = { current: new Map([['a', { bytes: formBytes, size: formBytes.length, pdf: { numPages: 2 } }]]) };
  const generateForm = generator({ sources: formSources });
  assert.deepEqual(new Uint8Array(await (await generateForm()).arrayBuffer()), formBytes);
  await assert.rejects(generateForm([pages[0]]), /interactive form/);
  await checkSmartCompression();
  console.log('PASS: lossless and scan compression, nested and repeated scan images, selectable text, protected artwork, page rotation, split, and forms.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
