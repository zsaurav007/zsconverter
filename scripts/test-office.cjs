const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const JSZip = require('jszip');
const Excel = require('exceljs');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { PDFDocument, StandardFonts, TextRenderingMode, beginText, endText, degrees, rgb,
  setFillingRgbColor, setFontAndSize, setTextMatrix, setTextRenderingMode, showText } = require('pdf-lib');

function pixel(context, x, y) {
  const scale = 200 / 72;
  return [...context.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data];
}

function assertSolidRegion(context, x, y, width, height, expected) {
  const scale = 200 / 72;
  const { data } = context.getImageData(Math.floor(x * scale), Math.floor(y * scale),
    Math.floor(width * scale), Math.floor(height * scale));
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], expected[0]);
    assert.equal(data[i + 1], expected[1]);
    assert.equal(data[i + 2], expected[2]);
    assert.equal(data[i + 3], 255);
  }
}

async function main() {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const compile = name => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components', name), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const scanOcr = {};
  new Function('require', 'exports', compile('scanOcr.ts'))(require, scanOcr);
  const office = {};
  const load = name => name === './pdfRuntime' ? { loadPdfJs: async () => pdfjs } : name === './scanOcr' ? scanOcr : require(name);
  new Function('require', 'exports', compile('pdfOffice.ts'))(load, office);
  const { convertPdfToOffice, extractOfficePages, excelValue, groupRows, writeExcel, writeWord } = office;
  const options = { format: 'docx', numericCells: true, includeReferences: false, onProgress() {} };

  for (const text of ['00123', '12345678901234567', '=SUM(A1:A2)', '12,345', '1e4', '-0']) {
    assert.equal(excelValue(text, true).value, text);
  }
  assert.deepEqual(excelValue('130.00', true), { value: 130, format: '0.00' });
  assert.equal(excelValue('12345.67', false).value, '12345.67');

  for (const [paper, drawing] of [['#203653', '#EEEEEE'], ['#DAAD72', '#252525']]) {
    const scan = createCanvas(320, 240).getContext('2d');
    scan.fillStyle = paper;
    scan.fillRect(0, 0, 320, 240);
    scan.fillStyle = drawing;
    scan.fillRect(35, 45, 250, 3);
    scan.fillRect(35, 45, 3, 150);
    const ink = scanOcr.normalizeScan(scan.getImageData(0, 0, 320, 240).data, 320, 240);
    const rules = scanOcr.detectPageRules(ink, 320, 240, 1, 1);
    assert.equal(ink[10 * 320 + 10], 0);
    assert(rules.some(line => line.width >= 245 && Math.abs(line.y - 46) <= 2));
    assert(rules.some(line => line.height >= 145 && Math.abs(line.x - 36) <= 2));
  }

  const span = (text, x, y, width) => ({ text, x, y, width, height: 12,
    fontSize: 12, font: 'Arial', bold: false, italic: false, color: '000000' });
  const spans = [
    span('Code', 40, 40, 35), span('Amount', 260, 40, 45),
    span('00123', 40, 70, 39), span('12345.67', 260, 70, 55), span('12.00', 280, 100, 35),
    span('Overlap A', 40, 140, 60), span('Overlap B', 41, 140, 60),
  ];
  assert.equal(groupRows(spans).length, 4);
  const overlapWorkbook = new Excel.Workbook();
  const overlap = await writeExcel([{ width: 595, height: 841, spans }], { ...options, format: 'xlsx' });
  await overlapWorkbook.xlsx.load(await overlap.arrayBuffer());
  const overlapSheet = overlapWorkbook.getWorksheet('Page 1');
  const cells = [];
  overlapSheet.eachRow(row => row.eachCell(cell => { if (cell.type !== Excel.ValueType.Merge) cells.push(cell); }));
  for (const value of ['Overlap A', 'Overlap B', '00123', 12345.67, 12]) assert(cells.some(cell => cell.value === value));
  assert.equal(cells.find(cell => cell.value === 12345.67).col, cells.find(cell => cell.value === 12).col);

  const fixture = await PDFDocument.create();
  const font = await fixture.embedFont(StandardFonts.Helvetica);
  const canvas = createCanvas(24, 24);
  const context = canvas.getContext('2d');
  context.fillStyle = '#125691';
  context.fillRect(0, 0, 24, 24);
  const sourceImage = await fixture.embedPng(canvas.toBuffer('image/png'));
  for (let i = 1; i <= 101; i++) {
    const page = fixture.addPage(i === 101 ? [260, 180] : [180, 260]);
    if (i === 1) {
      // Repeated images compact the render operator list ahead of subsequent text.
      for (let repeat = 0; repeat < 6; repeat++) {
        page.drawImage(sourceImage, { x: 14 + repeat * 24, y: 205, width: 16, height: 16 });
      }
      page.drawText('Invoice 1', { font, size: 10, x: 16, y: 129, color: rgb(0.6, 0.6, 0.6) });
      page.drawLine({ start: { x: 15, y: 98 }, end: { x: 140, y: 98 } });
      page.drawRectangle({ x: 10, y: 67, width: 150, height: 20, color: rgb(0, 0, 0) });
      page.drawText('White text on a dark panel', { font, size: 10, x: 15, y: 74, color: rgb(1, 1, 1) });
      page.pushOperators(beginText(), setFontAndSize(page.node.newFontDictionary('ColorTest', font.ref), 10),
        setTextMatrix(1, 0, 0, 1, 15, 48), setFillingRgbColor(1, 0, 0), showText(font.encodeText('Red')),
        setFillingRgbColor(0, 0, 1), showText(font.encodeText(' Blue')), endText());
    }
    page.drawText(`Invoice ${i}`, { font, size: 10, x: 15, y: 130 });
    page.drawText('00123', { font, size: 10, x: 15, y: 105 });
    page.drawText('130.00', { font, size: 10, x: 95, y: 105 });
  }
  const scan = fixture.addPage([180, 260]);
  scan.drawImage(sourceImage, { x: 10, y: 100, width: 24, height: 24 });
  const rotated = fixture.addPage([180, 260]);
  rotated.setRotation(degrees(90));
  rotated.drawText('Rotated text', { font, size: 10, x: 15, y: 130 });
  const annotatedScan = fixture.addPage([180, 260]);
  const scanCanvas = createCanvas(150, 30);
  const scanContext = scanCanvas.getContext('2d');
  scanContext.fillStyle = '#F5E2C6';
  scanContext.fillRect(0, 0, 150, 30);
  scanContext.fillStyle = 'black';
  scanContext.font = '10px Arial';
  scanContext.fillText('Recognized line', 5, 18);
  const scanImage = await fixture.embedPng(scanCanvas.toBuffer('image/png'));
  annotatedScan.drawImage(scanImage, { x: 10, y: 100, width: 150, height: 30 });
  annotatedScan.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  annotatedScan.drawText('Recognized line', { font, size: 10, x: 15, y: 112 });

  const pdf = await pdfjs.getDocument({ data: await fixture.save(), useSystemFonts: true }).promise;
  try {
    global.document = { createElement: () => createCanvas(1, 1) };
    const opened = [];
    const selected = await extractOfficePages({
      numPages: pdf.numPages,
      getPage(index) { opened.push(index); return pdf.getPage(index); },
    }, options, [103]);
    assert.deepEqual(opened, [103]);
    assert.match(selected.pages[0].spans.map(span => span.text).join(' '), /Rotated text/);
    const word = await convertPdfToOffice(pdf, options);
    assert.equal(word.pages, 104);
    assert(word.warnings.some(warning => warning.includes('Page 102') && warning.includes('OCR')));
    assert(word.warnings.some(warning => warning.includes('Page 104') && warning.includes('estimated')));
    const zip = await JSZip.loadAsync(await word.blob.arrayBuffer());
    const xml = await zip.file('word/document.xml').async('string');
    assert(xml.includes('Invoice 101'));
    assert(xml.includes('Rotated text'));
    assert(xml.includes('w:w="5200" w:h="3600" w:orient="landscape"'));
    assert.equal((xml.match(/<w:framePr /g) ?? []).length, 306);
    assert.equal((xml.match(/<w:sectPr>/g) ?? []).length, 104);
    assert.equal((xml.match(/>Invoice 1<\/w:t>/g) ?? []).length, 1);
    assert.equal((xml.match(/>Recognized line<\/w:t>/g) ?? []).length, 1);
    assert.match(xml, /<w:rPr>(?:(?!<\/w:rPr>).)*<w:color w:val="FFFFFF"\/(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>White text on a dark panel<\/w:t>/);
    assert.match(xml, /<w:color w:val="FF0000"[^>]*>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>Red <\/w:t>/);
    assert.match(xml, /<w:color w:val="0000FF"[^>]*>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>Blue<\/w:t>/);
    const media = zip.file(/^word\/media\/.*\.png$/);
    assert.equal(media.length, 3);
    const graphics = await Promise.all(media.map(async file => {
      const image = await loadImage(await file.async('nodebuffer'));
      const context = createCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      return context;
    }));
    const firstPage = graphics.find(art => pixel(art, 19, 45)[0] === 18);
    assert(firstPage, 'Original images are visible in the Word artwork');
    assert.deepEqual(pixel(firstPage, 19, 45), [18, 86, 145, 255]);
    assertSolidRegion(firstPage, 12, 118, 75, 21, [255, 255, 255]);
    assertSolidRegion(firstPage, 13, 175, 135, 16, [0, 0, 0]);
    assertSolidRegion(firstPage, 12, 200, 65, 16, [255, 255, 255]);
    const ocrPage = graphics.find(art => pixel(art, 150, 140)[0] === 245);
    assert(ocrPage, 'The scan artwork remains behind its editable OCR text');
    assertSolidRegion(ocrPage, 13, 139, 85, 14, [245, 226, 198]);

    const cleanedWord = await convertPdfToOffice({ numPages: 1, getPage: () => pdf.getPage(1) },
      { ...options, ocr: { mode: 'off', language: 'ben+eng', clean: true } });
    const cleanedZip = await JSZip.loadAsync(await cleanedWord.blob.arrayBuffer());
    assert.equal(cleanedZip.file(/^word\/media\//).length, 0);
    const cleanedXml = await cleanedZip.file('word/document.xml').async('string');
    assert.match(cleanedXml, /a:prstGeom prst="line"/);
    assert.match(cleanedXml, /<w:color w:val="000000"[^>]*>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>White text on a dark panel<\/w:t>/);

    const excel = await convertPdfToOffice(pdf, { ...options, format: 'xlsx' });
    assert.equal(excel.pages, 104);
    const workbook = new Excel.Workbook();
    await workbook.xlsx.load(await excel.blob.arrayBuffer());
    assert.equal(workbook.worksheets.length, 104);
    const values = [];
    workbook.getWorksheet('Page 101').eachRow(row => row.eachCell(cell => values.push(cell.value)));
    for (const value of ['Invoice 101', '00123', 130]) assert(values.includes(value));
    assert.equal(workbook.getWorksheet('Page 102').getImages().length, 1);
    const rotatedValues = [];
    workbook.getWorksheet('Page 103').eachRow(row => row.eachCell(cell => rotatedValues.push(cell.value)));
    assert(rotatedValues.includes('Rotated text'));
  } finally {
    await pdf.destroy();
    delete global.document;
  }

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(writeWord([{ width: 595, height: 841, spans }], { ...options, signal: controller.signal }), /cancelled/);
  console.log('PASS: Word artwork, OCR ink normalization and table rules, white Word cleanup, 104-page Word and Excel export, and cancellation.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
