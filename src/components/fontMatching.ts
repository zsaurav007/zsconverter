import type { PercentCrop } from 'react-image-crop'
import type { RecognizeResult } from 'tesseract.js'
import { indexedGlyphSize, listBengaliFonts, rankLatinFonts } from './fontRecognitionCatalog'
import { independentFonts, kalpurush, type FontCandidate, type FontVariant } from './fontFinderSources'
import type { WebsiteFontPreview } from './fontFinderWebFonts'
import { cleanFontInk, straightenFontInk, type SampleInk } from './fontSampleInk'

type RankedFont = { id: string; score: number }
export type FontMatch = (FontCandidate | WebsiteFontPreview) & RankedFont
export type FontLanguage = 'auto' | 'eng' | 'ben'
export type FontGlyph = { left: number; right: number; text: string; spaceAfter?: boolean }

const registeredFaces = new Map<string, Promise<FontFace>>()
const maskWidth = 180
const maskHeight = 54
const detailGlyphSize = indexedGlyphSize * 2
const glyphDimensions = { width: detailGlyphSize, height: detailGlyphSize }
type Mask = { ink: Uint8ClampedArray; aspect: number; width: number; height: number; sourceWidth: number; sourceHeight: number }

function canvasContext(width: number, height: number, read = false) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: read })
  if (!context) throw new Error('The browser could not prepare the image.')
  return context
}

export function drawFontImage(image: HTMLImageElement, canvas: HTMLCanvasElement, rotation: number) {
  const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight))
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  const radians = rotation * Math.PI / 180
  const sin = Math.abs(Math.sin(radians)), cos = Math.abs(Math.cos(radians))
  canvas.width = Math.max(1, Math.round(width * cos + height * sin))
  canvas.height = Math.max(1, Math.round(width * sin + height * cos))
  const context = canvas.getContext('2d')
  if (!context) return
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate(radians)
  context.drawImage(image, -width / 2, -height / 2, width, height)
}

export function fontCrop(image: HTMLCanvasElement, crop: PercentCrop | undefined, brightness: number, contrast: number) {
  const x = Math.max(0, Math.floor(image.width * (crop?.x ?? 0) / 100))
  const y = Math.max(0, Math.floor(image.height * (crop?.y ?? 0) / 100))
  const width = Math.min(image.width - x, Math.ceil(image.width * (crop?.width ?? 100) / 100))
  const height = Math.min(image.height - y, Math.ceil(image.height * (crop?.height ?? 100) / 100))
  if (width < 12 || height < 8) throw new Error('Select a larger crop around one line of text.')
  const scale = Math.min(1, 1600 / width, 640 / height)
  const context = canvasContext(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), true)
  context.drawImage(image, x, y, width, height, 0, 0, context.canvas.width, context.canvas.height)
  if (brightness !== 100 || contrast !== 100) {
    const pixels = context.getImageData(0, 0, context.canvas.width, context.canvas.height)
    for (let p = 0; p < pixels.data.length; p += 4) {
      for (let c = p; c < p + 3; c++) pixels.data[c] = (Math.min(255, pixels.data[c] * brightness / 100) - 128) * contrast / 100 + 128
    }
    context.putImageData(pixels, 0, 0)
  }
  return context
}

function median(values: number[]) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
}

function edgeGradient({ data, width, height }: ImageData, edge: number[], background: number[]) {
  const bandWidth = Math.max(1, Math.min(12, Math.floor(width / 12)))
  const bandHeight = Math.max(1, Math.min(6, Math.floor(height / 12)))
  const corner = (left: number, top: number) => {
    const channels: number[][] = [[], [], [], []]
    for (let y = top; y < top + bandHeight; y++) {
      for (let x = left; x < left + bandWidth; x++) {
        const p = (y * width + x) * 4
        for (let c = 0; c < 4; c++) channels[c].push(data[p + c])
      }
    }
    return channels.map(median)
  }
  const topLeft = corner(0, 0), topRight = corner(width - bandWidth, 0)
  const bottomLeft = corner(0, height - bandHeight), bottomRight = corner(width - bandWidth, height - bandHeight)
  if ([topLeft, topRight, bottomLeft, bottomRight].some(color => color[3] < 230)) return
  const estimate = (x: number, y: number, c: number) => {
    const u = x / Math.max(1, width - 1), v = y / Math.max(1, height - 1)
    const top = topLeft[c] + (topRight[c] - topLeft[c]) * u
    const bottom = bottomLeft[c] + (bottomRight[c] - bottomLeft[c]) * u
    return top + (bottom - top) * v
  }
  let uniformError = 0, gradientError = 0
  for (const p of edge) {
    const i = p / 4, x = i % width, y = Math.floor(i / width)
    for (let c = 0; c < 3; c++) {
      uniformError += Math.min(60, Math.abs(data[p + c] - background[c]))
      gradientError += Math.min(60, Math.abs(data[p + c] - estimate(x, y, c)))
    }
  }
  if (uniformError > edge.length * 18 && gradientError < uniformError * 0.68) return estimate
}

function cropContrast(image: ImageData) {
  const { data, width, height } = image
  const border: number[][] = [[], [], [], []]
  const edge: number[] = []
  const sample = (x: number, y: number) => {
    const pixel = (y * width + x) * 4
    edge.push(pixel)
    for (let c = 0; c < 4; c++) border[c].push(data[pixel + c])
  }
  for (let x = 0; x < width; x += 2) {
    sample(x, 0)
    sample(x, height - 1)
  }
  for (let y = 1; y < height - 1; y += 2) {
    sample(0, y)
    sample(width - 1, y)
  }
  const background = border.map(median)
  const gradient = background[3] >= 90 ? edgeGradient(image, edge, background) : undefined
  const contrast = new Uint8Array(width * height)
  for (let i = 0; i < contrast.length; i++) {
    const p = i * 4
    const x = i % width, y = Math.floor(i / width)
    contrast[i] = background[3] < 90 ? data[p + 3] : Math.round(Math.max(
      Math.abs(data[p] - (gradient?.(x, y, 0) ?? background[0])),
      Math.abs(data[p + 1] - (gradient?.(x, y, 1) ?? background[1])),
      Math.abs(data[p + 2] - (gradient?.(x, y, 2) ?? background[2])),
    ) * (data[p + 3] / 255))
  }
  if (!gradient) return contrast

  // Estimate coverage relative to the text color so the same stroke stays equally
  // visible on both bright and shaded parts of an otherwise smooth background.
  const peak = contrastPeak(contrast)
  if (peak < 24) return contrast
  const strong: number[][] = [[], [], []]
  for (let i = 0; i < contrast.length; i++) {
    if (contrast[i] < peak * 0.85) continue
    for (let c = 0; c < 3; c++) strong[c].push(data[i * 4 + c])
  }
  const foreground = strong.map(median)
  for (let i = 0; i < contrast.length; i++) {
    const x = i % width, y = Math.floor(i / width), p = i * 4
    let projection = 0, squared = 0
    for (let c = 0; c < 3; c++) {
      const base = gradient(x, y, c)
      const difference = foreground[c] - base
      projection += (data[p + c] - base) * difference
      squared += difference * difference
    }
    if (squared >= 256) contrast[i] = Math.round(Math.max(0, Math.min(1, projection / squared)) * data[p + 3])
  }
  return contrast
}

function normalizeInk(
  values: Uint8Array | Uint8ClampedArray, width: number, height: number, threshold: number,
  columns = maskWidth, rows = maskHeight, maxCoverage = 0.8,
): Mask | undefined {
  let left = width, right = -1, top = height, bottom = -1, count = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (values[y * width + x] < threshold) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      count++
    }
  }
  if (count < 8 || count > values.length * maxCoverage || bottom - top < 4 || right - left < 1) return
  const w = right - left + 1, h = bottom - top + 1
  const source = canvasContext(w, h)
  const pixels = source.createImageData(w, h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (values[(top + y) * width + left + x] >= threshold) pixels.data[(y * w + x) * 4 + 3] = 255
    }
  }
  source.putImageData(pixels, 0, 0)
  const normalized = canvasContext(columns, rows, true)
  normalized.drawImage(source.canvas, 0, 0, columns, rows)
  const { data } = normalized.getImageData(0, 0, columns, rows)
  return { ink: Uint8ClampedArray.from({ length: columns * rows }, (_, i) => data[i * 4 + 3]),
    aspect: w / h, width: columns, height: rows, sourceWidth: w, sourceHeight: h }
}

function contrastPeak(values: Uint8Array) {
  const histogram = new Uint32Array(256)
  for (const value of values) histogram[value]++
  let peak = 255, remaining = Math.max(8, values.length * 0.012)
  for (; peak > 0 && remaining > histogram[peak]; peak--) remaining -= histogram[peak]
  return peak
}

function sampleInk(context: CanvasRenderingContext2D): SampleInk {
  const { width, height } = context.canvas
  const values = cropContrast(context.getImageData(0, 0, width, height))
  const peak = contrastPeak(values)
  if (peak < 16) throw new Error('Choose a higher-contrast line of text.')
  const ink = { values, width, height, threshold: Math.max(12, Math.round(peak * 0.48)) }
  cleanFontInk(ink)
  return ink
}

function columnCoverage({ values, width, height, threshold }: SampleInk) {
  const coverage = new Uint16Array(width)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (values[y * width + x] >= threshold) coverage[x]++
  }
  return coverage
}

function glyphRegions(coverage: Uint16Array) {
  const regions: FontGlyph[] = []
  let start = -1
  for (let x = 0; x <= coverage.length; x++) {
    if ((coverage[x] ?? 0) >= 2) {
      if (start < 0) start = x
    } else if (start >= 0) {
      if (x - start >= 2) regions.push({ left: start, right: x, text: '' })
      start = -1
    }
  }
  const widths = regions.map(glyph => glyph.right - glyph.left).sort((a, b) => a - b)
  const minimumSpace = Math.max(4, (widths[Math.floor(widths.length / 2)] ?? 0) * 0.55)
  return regions.map((glyph, index) => ({
    ...glyph, spaceAfter: !!regions[index + 1] && regions[index + 1].left - glyph.right >= minimumSpace,
  }))
}

export function detectFontGlyphs(context: CanvasRenderingContext2D) {
  const glyphs = glyphRegions(columnCoverage(sampleInk(context)))
  return glyphs.length <= 32 ? glyphs : []
}

function alignGlyphs(ink: SampleInk, text: string, confirmed: FontGlyph[]) {
  const characters = Array.from(text.replace(/\s/g, ''))
  if (confirmed.map(glyph => glyph.text).join('') === characters.join('')) return { glyphs: confirmed, approximate: false }
  const coverage = columnCoverage(ink)
  const regions = glyphRegions(coverage)
  if (regions.length === characters.length) {
    return { glyphs: regions.map((glyph, index) => ({ ...glyph, text: characters[index] })), approximate: false }
  }
  const start = coverage.findIndex(value => value >= 2)
  let end = coverage.length
  while (end > 0 && coverage[end - 1] < 2) end--
  if (start < 0 || end - start < characters.length * 2) return { glyphs: [], approximate: true }
  const widths = Array.from(text, character => /\s/u.test(character) ? 0.5 : /[ilI1.,!'|]/.test(character)
    ? 0.55 : /[mMwW@%]/.test(character) ? 1.45 : 1)
  const units = widths.reduce((sum, width) => sum + width, 0)
  const average = (end - start) / units
  const glyphs: FontGlyph[] = []
  let left = start, position = start
  for (const [index, character] of Array.from(text).entries()) {
    position += widths[index] * average
    if (/\s/u.test(character)) continue
    const remaining = characters.length - glyphs.length - 1
    const low = Math.max(left + 2, Math.round(position - average * 0.27))
    const high = Math.min(end - remaining * 2, Math.round(position + average * 0.27))
    let right = remaining ? Math.min(end - remaining * 2, Math.max(left + 2, Math.round(position))) : end
    let best = Infinity
    for (let x = low; remaining && x <= high; x++) {
      const cost = (coverage[x] + coverage[x - 1]) / ink.height + 0.45 * Math.abs(position - x) / average
      if (cost < best) { best = cost; right = x }
    }
    glyphs.push({ left, right, text: character })
    left = right
  }
  return { glyphs, approximate: true }
}

function sourceMask({ values, width, height, threshold }: SampleInk) {
  const mask = normalizeInk(values, width, height, threshold)
  if (!mask) throw new Error('Crop closely around one line of text on a plain background.')
  const columns = Math.min(432, Math.round(mask.aspect * 35))
  if (columns > mask.width) return normalizeInk(values, width, height, threshold, columns) ?? mask
  return mask
}

function bengaliWordSamples(ink: SampleInk, text: string, lineHeight: number) {
  const words = text.split(/\s+/u)
  if (words.length < 2) return []
  const coverage = columnCoverage(ink)
  const left = coverage.findIndex(value => value > 0)
  const right = coverage.findLastIndex(value => value > 0) + 1
  const gaps: { size: number; center: number }[] = []
  for (let x = left + 1; x < right; x++) {
    if (coverage[x]) continue
    const start = x
    while (x < right && !coverage[x]) x++
    const size = x - start
    if (size >= Math.max(2, lineHeight * 0.1)) gaps.push({ size, center: start + Math.floor(size / 2) })
  }
  gaps.sort((a, b) => b.size - a.size)
  const lastWordGap = gaps[words.length - 2]
  if (!lastWordGap || lastWordGap.size < (gaps[words.length - 1]?.size ?? 0) * 1.25) return []
  const boundaries = [left, ...gaps.slice(0, words.length - 1).map(gap => gap.center).sort((a, b) => a - b), right]
  return words.flatMap((word, index) => {
    const start = boundaries[index], end = boundaries[index + 1]
    const width = end - start
    const values = new Uint8Array(width * ink.height)
    for (let y = 0; y < ink.height; y++) {
      values.set(ink.values.subarray(y * ink.width + start, y * ink.width + end), y * width)
    }
    const columns = Math.max(40, Math.min(168, Math.round(width / lineHeight * 36)))
    const mask = normalizeInk(values, width, ink.height, ink.threshold, columns, 42, 1)
    if (!mask) return []
    const weight = Math.sqrt(mask.sourceWidth) * (/\p{Script=Bengali}/u.test(word) ? 1 : 0.35)
    return [{ text: word, mask, weight }]
  })
}

function fontRule(family: string, variant: FontVariant, pixels = 80) {
  return `${variant.style} ${variant.weight} ${pixels}px "${family}"`
}

function renderedMask(font: string, text: string, dimensions: Pick<Mask, 'width' | 'height'>, spacing = 0) {
  const context = canvasContext(1, 1, true)
  context.font = font
  if (spacing && !('letterSpacing' in context)) return
  if (spacing) context.letterSpacing = `${spacing.toFixed(2)}px`
  const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = context.measureText(text)
  const width = Math.ceil(left + right) + 12, height = Math.ceil(ascent + descent) + 12
  if (width < 12 || height < 12) return
  context.canvas.width = width
  context.canvas.height = height
  context.font = font
  if (spacing) context.letterSpacing = `${spacing.toFixed(2)}px`
  context.fillText(text, 6 + left, 6 + ascent)
  const { data } = context.getImageData(0, 0, width, height)
  const ink = Uint8ClampedArray.from({ length: width * height }, (_, p) => data[p * 4 + 3])
  return normalizeInk(ink, width, height, 123, dimensions.width, dimensions.height)
}

function inkDistance(a: Mask, b: Mask) {
  const { width, height } = a
  let difference = 0, total = 0, isolated = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const first = a.ink[i], second = b.ink[i]
      total += first + second
      if (first === second) continue
      difference += Math.abs(first - second)
      const other = first > second ? b.ink : a.ink
      const nearby = Math.max(other[i],
        x > 0 ? other[i - 1] : 0, x + 1 < width ? other[i + 1] : 0,
        y > 0 ? other[i - width] : 0, y + 1 < height ? other[i + width] : 0)
      isolated += Math.max(0, Math.max(first, second) - nearby)
    }
  }
  return (0.66 * difference + 0.21 * isolated) / total
}

function maskDistance(a: Mask, b: Mask, stretch = 0) {
  return inkDistance(a, b) + 0.13 * Math.min(1, Math.abs(Math.log(a.aspect / b.aspect) - stretch))
}

function wordMatchDistance(
  words: ReturnType<typeof bengaliWordSamples>, lineHeight: number, expectedHeight: number,
  expectedWord: (word: typeof words[number], index: number) => Mask | undefined,
) {
  let distance = 0, total = 0
  for (const [index, word] of words.entries()) {
    const expected = expectedWord(word, index)
    if (!expected) continue
    const { mask, weight } = word
    const heightRatio = (mask.sourceHeight / lineHeight) / (expected.sourceHeight / expectedHeight)
    distance += weight * (maskDistance(mask, expected) + 0.08 * Math.min(1, Math.abs(Math.log(heightRatio))))
    total += weight
  }
  return total ? distance / total : Infinity
}

async function findWebsiteMatches(text: string, source: Mask, words: ReturnType<typeof bengaliWordSamples>, signal: AbortSignal) {
  let previews: WebsiteFontPreview[]
  try {
    const response = await fetch('/api/font-finder/web-fonts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(7800)]),
    })
    if (!response.ok) return []
    previews = await response.json() as WebsiteFontPreview[]
  } catch {
    return []
  }

  const rendered = await Promise.all(previews.map(async (font): Promise<FontMatch | undefined> => {
    const { url, width, height } = font.websitePreview
    const image = new Image()
    image.src = url
    await image.decode().catch(() => {})
    if (signal.aborted || !image.naturalWidth) return
    const ctx = canvasContext(width, height, true)
    ctx.drawImage(image, 0, 0)
    const rgba = ctx.getImageData(0, 0, width, height).data
    const values = Uint8Array.from({ length: width * height }, (_, index) => rgba[index * 4 + 3])
    const threshold = 123
    const reference = normalizeInk(values, width, height, threshold, source.width, source.height)
    if (!reference) return
    let score = maskDistance(source, reference)
    if (words.length >= 2) {
      const expected = bengaliWordSamples({ values, width, height, threshold }, text, reference.sourceHeight)
      if (expected.length === words.length) {
        const distance = wordMatchDistance(words, source.sourceHeight, reference.sourceHeight, ({ mask, text: word }, index) => {
          if (word !== expected[index].text) return
          const { mask: target } = expected[index]
          return {
            ...target, ink: resizeMaskInk(target, mask.width, mask.height), width: mask.width, height: mask.height,
          }
        })
        score = Math.min(score, distance * 0.88 + score * 0.12)
      }
    }
    return { ...font, id: `${font.source}/${font.name.toLowerCase()}`, score }
  }))
  return rendered.filter(match => match !== undefined)
}

function resizeMaskInk(mask: Mask, width: number, height: number) {
  if (mask.width === width && mask.height === height) return mask.ink
  const source = canvasContext(mask.width, mask.height)
  const pixels = source.createImageData(mask.width, mask.height)
  for (const [index, value] of mask.ink.entries()) pixels.data[index * 4 + 3] = value
  source.putImageData(pixels, 0, 0)
  const target = canvasContext(width, height, true)
  target.drawImage(source.canvas, 0, 0, width, height)
  const { data } = target.getImageData(0, 0, width, height)
  return Uint8ClampedArray.from({ length: width * height }, (_, index) => data[index * 4 + 3])
}

export async function loadFontMatchPreview({ family, variant }: FontCandidate, text: string) {
  const { style, weight, localName, faces } = variant
  const parts = localName ? [{ range: String(weight), source: `local(${CSS.escape(localName)})`, unicodeRange: undefined }] : (faces ?? [])
    .filter(face => !face.unicodeRange || !face.unicodeRange.startsWith('U+0000') || /[\p{Script=Latin}\d]/u.test(text))
    .map(face => ({ ...face, source: `url("${face.url}")` }))
  if (!parts.length) return false
  const loaded = await Promise.all(parts.map(({ source, range, unicodeRange }) => {
    const key = `${family}/${style}/${range}/${unicodeRange ?? ''}/${source}`
    let pending = registeredFaces.get(key)
    if (!pending) {
      pending = new FontFace(family, source, { style, weight: range, unicodeRange }).load().then(face => {
        document.fonts.add(face)
        return face
      }).catch(error => { registeredFaces.delete(key); throw error })
      registeredFaces.set(key, pending)
    }
    return pending
  }))
  return loaded.length > 0
}

function coverageCheck(text: string, bengaliFallback: boolean) {
  const context = canvasContext(1, 1)
  const latin = text.replace(/[^\p{Script=Latin}0-9]/gu, '')
  const bengali = text.replace(/[^\p{Script=Bengali}\p{Mark}\u200c\u200d]/gu, '')
  const scripts = [latin, /\p{Script=Bengali}/u.test(bengali) ? bengali : ''].filter(Boolean)
  const fallbacks = bengaliFallback ? ['monospace', `"${kalpurush.family}"`] : ['monospace', 'serif']
  const measure = (font: string, value: string) => {
    context.font = font
    const { width, actualBoundingBoxLeft, actualBoundingBoxRight, actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText(value)
    return [width, actualBoundingBoxLeft, actualBoundingBoxRight, actualBoundingBoxAscent, actualBoundingBoxDescent].join('/')
  }
  const metrics = new Map<string, string>()
  return ({ family, variant }: FontCandidate) => scripts.every(value => fallbacks.some(fallback => {
    const style = `${variant.style} ${variant.weight} 80px`
    const baseline = `${style} ${fallback}`
    const key = `${baseline}/${value}`
    if (!metrics.has(key)) metrics.set(key, measure(baseline, value))
    return measure(`${fontRule(family, variant)}, ${fallback}`, value) !== metrics.get(key)
  }))
}

function confirmedMasks(ink: SampleInk, glyphs: FontGlyph[]) {
  const { values, width, height, threshold } = ink
  const samples = new Map<string, { text: string; weight: number } & Mask>()
  for (const glyph of glyphs) {
    if (!/^[A-Za-z0-9]$/.test(glyph.text) || samples.has(glyph.text)) continue
    const left = Math.max(0, Math.floor(glyph.left)), right = Math.min(width, Math.ceil(glyph.right))
    const columns = right - left
    if (columns < 2) continue
    const section = new Uint8Array(columns * height)
    for (let y = 0; y < height; y++) section.set(values.subarray(y * width + left, y * width + right), y * columns)
    const mask = normalizeInk(section, columns, height, threshold, detailGlyphSize, detailGlyphSize, 1)
    if (mask) samples.set(glyph.text, { text: glyph.text, weight: mask.aspect < 0.24 ? 0.4 : 1, ...mask })
    if (samples.size === 12) break
  }
  return [...samples.values()]
}

function indexMask(sample: ReturnType<typeof confirmedMasks>[number]) {
  const ink = new Uint8ClampedArray(indexedGlyphSize * indexedGlyphSize)
  for (let y = 0; y < indexedGlyphSize; y++) {
    for (let x = 0; x < indexedGlyphSize; x++) {
      const i = y * 2 * detailGlyphSize + x * 2
      ink[y * indexedGlyphSize + x] = (sample.ink[i] + sample.ink[i + 1] + sample.ink[i + detailGlyphSize] + sample.ink[i + detailGlyphSize + 1]) / 4
    }
  }
  return { ...sample, ink }
}

export async function findFontMatches(
  context: CanvasRenderingContext2D, text: string, signal: AbortSignal, glyphs: FontGlyph[],
  installed: Promise<FontCandidate[]>,
) {
  if (!/^[\p{Script=Latin}\p{Script=Bengali}\p{Mark}\p{Number}\p{Punctuation}\p{Symbol}\s\u200c\u200d]+$/u.test(text)) {
    throw new Error('Use a line of English or Bengali text.')
  }
  if (!/[\p{Letter}\p{Number}]/u.test(text)) {
    throw new Error('Enter a letter or number from the image.')
  }
  const ink = straightenFontInk(sampleInk(context))
  const source = sourceMask(ink)
  const bengali = /\p{Script=Bengali}/u.test(text)
  const aligned = bengali ? { glyphs: [], approximate: false } : alignGlyphs(ink, text, glyphs)
  const samples = confirmedMasks(ink, aligned.glyphs)
  const words = bengali ? bengaliWordSamples(ink, text, source.sourceHeight) : []
  const websiteRequest = findWebsiteMatches(text, source, words, signal).catch(() => [])
  const partial = aligned.glyphs === glyphs && glyphs.some(glyph => !glyph.text)
  const googleCatalog = bengali ? listBengaliFonts() : rankLatinFonts(samples.map(indexMask), signal, aligned.approximate)
  const canLoad = (candidate: FontCandidate) => loadFontMatchPreview(candidate, text).catch(() => false)
  const localRequest = installed.then(async fonts => {
    signal.throwIfAborted()
    const candidates = [...(bengali ? [kalpurush] : independentFonts), ...fonts]
    return { candidates, loaded: await Promise.all(candidates.map(canLoad)) }
  })
  const googleRequest = googleCatalog.catch(() => []).then(async catalog => {
    signal.throwIfAborted()
    const candidates = catalog.map(({ name, faces, style, weight }): FontCandidate => ({
      name, family: `Finder Google ${name}`, variant: { faces, style, weight }, source: 'google',
      href: `https://fonts.google.com/specimen/${encodeURIComponent(name).replaceAll('%20', '+')}`,
    }))
    let timeout: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), 4500) })
    try {
      const loaded = await Promise.all(candidates.map(candidate => Promise.race([canLoad(candidate), deadline])))
      return { candidates, loaded }
    } finally {
      clearTimeout(timeout)
    }
  })
  const [local, google] = await Promise.all([localRequest, googleRequest])
  signal.throwIfAborted()
  const candidates = [...local.candidates, ...google.candidates]
  const loaded = [...local.loaded, ...google.loaded]
  const hasCoverage = coverageCheck(text, bengali && loaded[0])
  const compareFace = (family: string, variant: FontVariant, reference: Mask, checkNearbySizes = false) => {
    const pixels = Math.max(9, Math.min(180, Math.round(80 * source.sourceHeight / reference.sourceHeight)))
    const gaps = Array.from(text).length - 1
    const scoreAtSize = (size: number, includeReference: boolean) => {
      const rule = fontRule(family, variant, size)
      const sized = size !== 80 ? renderedMask(rule, text, source) : reference
      const glyphs = samples.flatMap(sample => {
        const expected = renderedMask(rule, sample.text, glyphDimensions)
        if (!expected) return []
        const aspect = Math.log(sample.aspect / expected.aspect)
        const proportion = sized ? Math.abs(Math.log((sample.sourceHeight / source.sourceHeight) / (expected.sourceHeight / sized.sourceHeight))) : 0
        return [{ shape: inkDistance(sample, expected), aspect, proportion, weight: sample.weight }]
      })
      // A resized image can stretch every letter. Measure the shared stretch and
      // keep a penalty so naturally wide or narrow designs still rank correctly.
      const stableAspects = glyphs.filter(glyph => glyph.weight >= 0.8).map(glyph => glyph.aspect)
      const stretch = !aligned.approximate && source.sourceHeight >= 14 && stableAspects.length >= 4
        ? Math.max(-0.32, Math.min(0.32, median(stableAspects))) : 0
      const heightPenalty = sized ? 0.12 * Math.abs(Math.log(sized.sourceHeight / source.sourceHeight)) : 0
      const fallback = includeReference ? maskDistance(source, reference, stretch) : Infinity
      let wholeLine = Math.min(fallback, sized ? maskDistance(source, sized, stretch) + heightPenalty : Infinity)
      if (sized && words.length >= 2) {
        // Render and compare entire words so conjuncts and vowel marks keep their shaping.
        const fitted = wordMatchDistance(words, source.sourceHeight, sized.sourceHeight, ({ text, mask }) => renderedMask(rule, text, mask)) + heightPenalty
        wholeLine = Math.min(wholeLine, fitted * 0.88 + wholeLine * 0.12)
      }
      if (sized && gaps >= 2 && !bengali && !partial) {
        const spacing = (source.aspect * sized.sourceHeight / Math.exp(stretch) - sized.sourceWidth) / gaps
        if (Math.abs(spacing) >= 0.35 && Math.abs(spacing) <= size * 0.35) {
          const fitted = renderedMask(rule, text, source, spacing)
          if (fitted) wholeLine = Math.min(wholeLine, maskDistance(source, fitted, stretch) + heightPenalty + 0.04 * Math.abs(spacing) / size)
        }
      }
      wholeLine += 0.07 * Math.abs(stretch)
      let distance = 0, confidence = 0
      for (const { shape, aspect, proportion, weight } of glyphs) {
        distance += weight * (shape + 0.13 * Math.min(1, Math.abs(aspect - stretch)) + 0.08 * Math.min(1, proportion) + 0.07 * Math.abs(stretch))
        confidence += weight
      }
      if (!confidence) return wholeLine
      const individual = distance / confidence
      const glyphWeight = partial ? 0.9 : aligned.approximate ? 0.23 : 0.48
      return (1 - glyphWeight) * wholeLine + glyphWeight * individual
    }
    const score = scoreAtSize(pixels, true)
    if (!checkNearbySizes || pixels > 34) return score
    // Small glyphs change noticeably when their strokes snap to the pixel grid.
    const nearby = [-2, -1, 1, 2].filter(offset => pixels + offset >= 8)
    return Math.min(score, ...nearby.map(offset => scoreAtSize(pixels + offset, false)))
  }
  const bestByFamily = new Map<string, FontCandidate & RankedFont>()
  const batchPause = async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
    signal.throwIfAborted()
  }
  const prepared: { candidate: FontCandidate; reference: Mask; distance: number }[] = []
  for (const [index, candidate] of candidates.entries()) {
    if (index % 24 === 0) await batchPause()
    if (!loaded[index] || (candidate.source === 'installed' && !hasCoverage(candidate))) continue
    const reference = renderedMask(fontRule(candidate.family, candidate.variant), text, source)
    if (reference) prepared.push({ candidate, reference, distance: maskDistance(source, reference) })
  }
  const installedShortlist = new Map<string, number>()
  const byDistance = prepared.sort((a, b) => a.distance - b.distance)
  for (const [index, { candidate, reference }] of byDistance.entries()) {
    if (index % 12 === 0) await batchPause()
    const { name, source: sourceName, family, variant } = candidate
    const id = `${sourceName}/${name.toLowerCase()}`
    if (sourceName === 'installed') {
      const variants = installedShortlist.get(id) ?? 0
      if ((!variants && installedShortlist.size >= 40) || variants >= 3) continue
      installedShortlist.set(id, variants + 1)
    }
    const score = compareFace(family, variant, reference)
    if (score < (bestByFamily.get(id)?.score ?? Infinity)) bestByFamily.set(id, { ...candidate, id, score })
  }
  const top = [...bestByFamily.values()].sort((a, b) => a.score - b.score).slice(0, source.sourceHeight < 22 ? 16 : 10)
  for (const match of top) {
    await batchPause()
    const { family, variant, id } = match
    const [min, max] = variant.faces?.[0]?.range.split(' ').map(Number) ?? []
    const adjacent = max ? [-100, -50, 50, 100].map(offset => variant.weight + offset)
      .filter(weight => weight >= min && weight <= max) : []
    for (const weight of [variant.weight, ...adjacent]) {
      const adjusted = { ...variant, weight }
      const reference = renderedMask(fontRule(family, adjusted), text, source)
      if (!reference) continue
      const score = compareFace(family, adjusted, reference, true)
      if (score < (bestByFamily.get(id)?.score ?? Infinity)) bestByFamily.set(id, { ...match, variant: adjusted, score })
    }
  }
  const websiteMatches = await websiteRequest
  signal.throwIfAborted()
  const ranked = [...bestByFamily.values(), ...websiteMatches].sort((a, b) => a.score - b.score)
  if (!ranked.length) throw Error('No fonts could be compared. Check your connection and try again.')
  const sourceCounts = new Map<FontMatch['source'], number>()
  const familyIds = new Set<string>()
  const matches = ranked.filter(match => {
    if (familyIds.has(match.id)) return false
    familyIds.add(match.id)
    const count = sourceCounts.get(match.source) ?? 0
    sourceCounts.set(match.source, count + 1)
    return count < 30
  })
  return { matches, googleAvailable: sourceCounts.has('google'), websitesAvailable: websiteMatches.length > 0 }
}

const ocrPadding = 12

function ocrImage(
  { values, width, height, threshold }: SampleInk, targetHeight: number, trim: boolean, binary = false,
) {
  let left = 0, right = width, top = 0, bottom = height
  if (trim) {
    left = width
    right = 0
    top = height
    bottom = 0
    for (let i = 0; i < values.length; i++) {
      if (values[i] < threshold) continue
      const x = i % width, y = Math.floor(i / width)
      left = Math.min(left, x)
      right = Math.max(right, x + 1)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y + 1)
    }
    left = Math.max(0, left - 1)
    top = Math.max(0, top - 1)
    right = Math.min(width, right + 1)
    bottom = Math.min(height, bottom + 1)
  }
  const w = right - left, h = bottom - top
  const scale = Math.min(trim ? 5 : 3, 2200 / w, Math.max(1, targetHeight / h))
  const input = canvasContext(Math.round(w * scale) + 2 * ocrPadding, Math.round(h * scale) + 2 * ocrPadding)
  input.fillStyle = '#fff'
  input.fillRect(0, 0, input.canvas.width, input.canvas.height)
  const peak = Math.max(threshold, contrastPeak(values))
  const grayscale = canvasContext(width, height)
  const pixels = grayscale.createImageData(width, height)
  for (let i = 0; i < values.length; i++) {
    const value = binary ? (values[i] >= threshold ? 0 : 255) : 255 - Math.min(255, values[i] * 255 / peak)
    pixels.data.fill(value, i * 4, i * 4 + 3)
    pixels.data[i * 4 + 3] = 255
  }
  grayscale.putImageData(pixels, 0, 0)
  const scaledWidth = input.canvas.width - 2 * ocrPadding
  input.drawImage(grayscale.canvas, left, top, w, h, ocrPadding, ocrPadding, scaledWidth, input.canvas.height - 2 * ocrPadding)
  return { canvas: input.canvas, cropX: (x: number) => left + (x - ocrPadding) * w / scaledWidth }
}

function reviewOcr(data: RecognizeResult['data'], cropX: (x: number) => number, coverage: Uint16Array, language: FontLanguage) {
  const text = data.text.normalize('NFC').trim().replace(/\s+/gu, ' ')
  const words = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)))
  const marked = new Uint8Array(coverage.length)
  let weakest = 100
  for (const { bbox, confidence } of words) {
    const left = Math.max(0, Math.floor(cropX(bbox.x0)))
    const right = Math.min(coverage.length, Math.ceil(cropX(bbox.x1)))
    marked.fill(1, left, right)
    weakest = Math.min(weakest, confidence)
  }
  let covered = 0, total = 0
  for (const [x, count] of coverage.entries()) {
    total += count
    covered += count * marked[x]
  }
  const fraction = covered / Math.max(1, total)
  const bengali = /\p{Script=Bengali}/u.test(text)
  const valid = /[\p{Letter}\p{Number}]/u.test(text) && (language !== 'ben' || bengali || !/\p{Letter}/u.test(text))
  return {
    text, words, cropX, bengali,
    score: valid ? data.confidence * 0.8 + weakest * 0.2 - 90 * (1 - fraction) : -Infinity,
    confident: valid && data.confidence >= 93 && weakest >= 85 && fraction >= 0.95,
  }
}

export async function readFontText(
  crop: CanvasRenderingContext2D, language: FontLanguage, signal: AbortSignal, progress: (message: string) => void,
) {
  const { createWorker, OEM, PSM } = await import('tesseract.js')
  signal.throwIfAborted()
  const ink = straightenFontInk(sampleInk(crop))
  const coverage = columnCoverage(ink)

  let worker: Awaited<ReturnType<typeof createWorker>> | undefined
  let finished = false
  let fail: (reason: Error) => void = () => {}
  const interruption = new Promise<never>((_, reject) => { fail = reject })
  const abort = () => fail(new DOMException('Font search canceled.', 'AbortError'))
  const timeout = setTimeout(() => fail(new Error('Text recognition timed out. Enter the text to search.')), 35000)
  signal.addEventListener('abort', abort, { once: true })
  try {
    const origin = window.location.origin
    const startup = createWorker(language === 'auto' ? 'eng+ben' : language, OEM.LSTM_ONLY, {
      workerPath: `${origin}/ocr-runtime/worker.min.js`,
      corePath: `${origin}/ocr-runtime`,
      langPath: `${origin}/font-finder/ocr`,
      workerBlobURL: false,
      cachePath: 'zs-font-ocr-compact-v1',
      logger: ({ status, progress: fraction }) => {
        if (!finished && !signal.aborted && status === 'recognizing text') progress(`Reading text… ${Math.round(fraction * 100)}%`)
      },
      errorHandler: () => fail(new Error('Text recognition could not load or finish. Enter the text to search.')),
    }).then(async created => {
      if (finished) await created.terminate()
      return created
    })
    worker = await Promise.race([startup, interruption])
    const engine = worker
    const recognition = (async () => {
      await engine.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
      const recognize = async (height: number, trim = false, binary = false) => {
        const { canvas, cropX } = ocrImage(ink, height, trim, binary)
        const { data } = await engine.recognize(canvas, {}, { text: true, blocks: true })
        return reviewOcr(data, cropX, coverage, language)
      }
      let best = await recognize(90)
      if (language !== 'eng' && !best.confident) {
        // A tighter crop and a different pixel size can recover conjuncts and mixed-script words.
        const attempts = [best]
        for (const [height, binary] of [[53, false], [76, false], [88, false], [76, true]] as const) {
          signal.throwIfAborted()
          const candidate = await recognize(height, true, binary)
          attempts.push(candidate)
          if (candidate.confident && candidate.score > best.score + 4) break
        }
        const agreement = new Map<string, number>()
        for (const { text } of attempts) agreement.set(text, (agreement.get(text) ?? 0) + 1)
        const score = (attempt: typeof best) => attempt.score + 3 * ((agreement.get(attempt.text) ?? 1) - 1)
        for (const candidate of attempts.slice(1)) {
          if (score(candidate) > score(best)) best = candidate
        }
      }
      const { text, words, cropX, bengali } = best
      if (bengali) return { text, glyphs: [] }
      if (language === 'ben' && /\p{Letter}/u.test(text)) {
        throw new Error('No Bengali letters were recognized. Crop around one line of Bengali text or type it in.')
      }
      const glyphs = words.flatMap(word => word.symbols.map((symbol, position) => ({
        left: Math.max(0, Math.floor(cropX(symbol.bbox.x0))),
        right: Math.min(ink.width, Math.ceil(cropX(symbol.bbox.x1))),
        text: symbol.text.trim(),
        spaceAfter: position === word.symbols.length - 1,
      }))).filter(glyph => glyph.right - glyph.left >= 2 && glyph.text)
      for (let i = 1; i < glyphs.length; i++) {
        const previous = glyphs[i - 1], current = glyphs[i]
        if (previous.right > current.left) {
          const boundary = Math.max(previous.left + 1, Math.min(current.right - 1, Math.round((previous.right + current.left) / 2)))
          previous.right = boundary
          current.left = boundary
        }
      }
      return { text, glyphs: glyphs.length <= 32 ? glyphs.filter(glyph => glyph.right - glyph.left >= 2) : [] }
    })()
    return await Promise.race([recognition, interruption])
  } finally {
    finished = true
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    await worker?.terminate().catch(() => {})
  }
}
