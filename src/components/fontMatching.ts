import type { PercentCrop } from 'react-image-crop'
import { indexedGlyphSize, listBengaliFonts, rankLatinFonts, type CatalogCandidate, type CatalogFace } from './fontRecognitionCatalog'

type Variant = { weight: number; style: 'normal' | 'italic'; localName?: string; faces?: CatalogFace[] }
export type FontMatch = { name: string; family: string; weight: number; style: Variant['style']; local: boolean; variant: Variant; ready: boolean }
export type FontLanguage = 'eng' | 'ben'
export type FontGlyph = { left: number; right: number; text: string; spaceAfter?: boolean }

const localFonts = [
  'Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Tahoma', 'Times New Roman', 'Verdana',
].flatMap(name => ['normal', 'italic'].flatMap(style => [400, 700].map(weight => ({
  name,
  variant: { weight, style: style as Variant['style'],
    localName: [name, weight === 700 ? 'Bold' : '', style === 'italic' ? 'Italic' : ''].filter(Boolean).join(' ') },
}))))

const registeredFaces = new Map<string, Promise<FontFace>>()
const maskWidth = 180
const maskHeight = 54
const detailGlyphSize = indexedGlyphSize * 2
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

function sampleInk(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas
  const values = cropContrast(context.getImageData(0, 0, width, height))
  const peak = contrastPeak(values)
  if (peak < 16) throw new Error('Choose a higher-contrast line of text.')
  return { values, width, height, threshold: Math.max(12, Math.round(peak * 0.48)) }
}

type SampleInk = ReturnType<typeof sampleInk>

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
  if (regions.length > 32) return []
  const widths = regions.map(glyph => glyph.right - glyph.left).sort((a, b) => a - b)
  const minimumSpace = Math.max(4, (widths[Math.floor(widths.length / 2)] ?? 0) * 0.55)
  return regions.map((glyph, index) => ({
    ...glyph, spaceAfter: !!regions[index + 1] && regions[index + 1].left - glyph.right >= minimumSpace,
  }))
}

export function detectFontGlyphs(context: CanvasRenderingContext2D) {
  return glyphRegions(columnCoverage(sampleInk(context)))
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
  if (start < 0 || end - start < characters.length * 2 || characters.length > 32) return { glyphs: [], approximate: true }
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

function sourceMask({ values, width, height, threshold }: ReturnType<typeof sampleInk>) {
  const mask = normalizeInk(values, width, height, threshold)
  if (!mask) throw new Error('Crop closely around one line of text on a plain background.')
  return mask
}

function fontRule(family: string, variant: Variant, pixels = 80) {
  return `${variant.style} ${variant.weight} ${pixels}px "${family}"`
}

function renderedMask(font: string, text: string, size?: number, spacing = 0) {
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
  return normalizeInk(ink, width, height, 123, size, size)
}

function maskDistance(a: Mask, b: Mask) {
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
  return (0.66 * difference + 0.21 * isolated) / total + 0.13 * Math.min(1, Math.abs(Math.log(a.aspect / b.aspect)))
}

async function loadFont(family: string, variant: Variant, text: string) {
  const { style, weight, localName, faces } = variant
  const parts = localName ? [{ range: String(weight), source: `local("${localName}")`, unicodeRange: undefined }] : (faces ?? [])
    .filter(face => !face.unicodeRange || !face.unicodeRange.startsWith('U+0000') || /[\p{Script=Latin}\d]/u.test(text))
    .map(face => ({ ...face, source: `url("${face.url}") format("woff2")` }))
  if (!parts.length) return false
  const loaded = await Promise.all(parts.map(({ source, range, unicodeRange }) => {
    const key = `${family}/${style}/${range}/${source}`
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

export function loadFontMatchPreview(match: FontMatch, text: string) {
  return loadFont(match.family, match.variant, text)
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
): Promise<FontMatch[]> {
  if (!/^[\p{Script=Latin}\p{Script=Bengali}\p{Mark}\p{Number}\p{Punctuation}\p{Symbol}\s\u200c\u200d]+$/u.test(text)) {
    throw new Error('Use a line of English or Bengali text.')
  }
  if (!/[\p{Letter}\p{Number}]/u.test(text)) {
    throw new Error('Enter a letter or number from the image.')
  }
  const ink = sampleInk(context)
  const source = sourceMask(ink)
  const bengali = /\p{Script=Bengali}/u.test(text)
  const aligned = bengali ? { glyphs: [], approximate: false } : alignGlyphs(ink, text, glyphs)
  const samples = confirmedMasks(ink, aligned.glyphs)
  const partial = aligned.glyphs === glyphs && glyphs.some(glyph => !glyph.text)
  const catalog = bengali ? await listBengaliFonts() : await rankLatinFonts(samples.map(indexMask), signal)
  signal.throwIfAborted()
  const indexed = catalog.map(({ name, score, common, ...variant }: CatalogCandidate, index) => ({
    name, variant: variant as Variant, score, refine: bengali || index < 40 || common || score === undefined,
  }))
  const candidates = [...indexed, ...(bengali ? [] : localFonts.map(candidate => ({ ...candidate, score: undefined, refine: true })))]
  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), 4500) })
  const bestByFamily = new Map<string, FontMatch & { score: number }>()
  const compareFace = (family: string, variant: Variant, checkNearbySizes = false) => {
    const reference = renderedMask(fontRule(family, variant), text)
    if (!reference) return undefined
    const pixels = Math.max(16, Math.min(180, Math.round(80 * source.sourceHeight / reference.sourceHeight)))
    const gaps = Array.from(text).length - 1
    const referenceDistance = maskDistance(source, reference)
    const scoreAtSize = (size: number, fallback: number) => {
      const rule = fontRule(family, variant, size)
      const sized = size !== 80 ? renderedMask(rule, text) : reference
      const heightPenalty = sized ? 0.12 * Math.abs(Math.log(sized.sourceHeight / source.sourceHeight)) : 0
      let wholeLine = Math.min(fallback, sized ? maskDistance(source, sized) + heightPenalty : Infinity)
      if (sized && gaps >= 2 && !bengali && !partial) {
        const spacing = (source.sourceWidth - sized.sourceWidth) / gaps
        if (Math.abs(spacing) >= 0.35 && Math.abs(spacing) <= size * 0.35) {
          const fitted = renderedMask(rule, text, undefined, spacing)
          if (fitted) wholeLine = Math.min(wholeLine, maskDistance(source, fitted) + heightPenalty + 0.04 * Math.abs(spacing) / size)
        }
      }
      let distance = 0, confidence = 0
      for (const sample of samples) {
        const expected = renderedMask(rule, sample.text, detailGlyphSize)
        if (!expected) continue
        distance += sample.weight * maskDistance(sample, expected)
        confidence += sample.weight
      }
      if (!confidence) return wholeLine
      const individual = distance / confidence
      const glyphWeight = partial ? 0.9 : aligned.approximate ? 0.23 : 0.48
      return (1 - glyphWeight) * wholeLine + glyphWeight * individual
    }
    const score = scoreAtSize(pixels, referenceDistance)
    if (!checkNearbySizes || pixels > 34) return score
    // Small glyphs change noticeably when their strokes snap to the pixel grid.
    const nearby = [-2, -1, 1, 2].filter(offset => pixels + offset >= 12)
    return Math.min(score, ...nearby.map(offset => scoreAtSize(pixels + offset, Infinity)))
  }
  try {
    const results = await Promise.all(candidates.map(async candidate => {
      const { name, variant, score: rough, refine } = candidate
      const family = `Finder ${name}`
      const ready = refine && await Promise.race([loadFont(family, variant, text).catch(() => false), deadline])
      let score = rough === undefined ? Infinity : 0.12 + rough * 0.82
      if (ready && !signal.aborted) score = compareFace(family, variant) ?? score
      return { name, family, variant, local: !!variant.localName, weight: variant.weight, style: variant.style, ready, score }
    }))
    signal.throwIfAborted()
    for (const match of results) {
      if (match.score < (bestByFamily.get(match.name)?.score ?? Infinity)) bestByFamily.set(match.name, match)
    }
    const top = [...bestByFamily.values()].sort((a, b) => a.score - b.score).slice(0, 6)
    for (const match of top) {
      if (!match.ready) continue
      const range = match.variant.faces?.[0]?.range
      const [min, max] = range?.split(' ').map(Number) ?? []
      const adjacent = max ? [match.weight - 100, match.weight + 100].filter(weight => weight >= min && weight <= max) : []
      for (const weight of [match.weight, ...adjacent]) {
        const variant = { ...match.variant, weight }
        const score = compareFace(match.family, variant, true)
        if (score !== undefined && score < (bestByFamily.get(match.name)?.score ?? Infinity)) {
          bestByFamily.set(match.name, { ...match, variant, weight, score })
        }
      }
    }
  } finally {
    clearTimeout(timeout)
  }
  if (!bestByFamily.size) throw Error('The fonts needed to compare this sample could not load. Try again when you are online.')
  return [...bestByFamily.values()].sort((a, b) => a.score - b.score).slice(0, 30)
}

export async function readFontText(
  crop: CanvasRenderingContext2D, language: FontLanguage, signal: AbortSignal, progress: (message: string) => void,
) {
  const { createWorker, OEM, PSM } = await import('tesseract.js')
  signal.throwIfAborted()
  const { width, height } = crop.canvas
  const scale = Math.min(3, 2200 / width, Math.max(1, 90 / height))
  const input = canvasContext(Math.round(width * scale) + 24, Math.round(height * scale) + 24)
  input.fillStyle = '#fff'
  input.fillRect(0, 0, input.canvas.width, input.canvas.height)
  const contrast = cropContrast(crop.getImageData(0, 0, width, height))
  const peak = contrastPeak(contrast)
  if (peak < 16) throw new Error('Choose a higher-contrast line of text.')
  const pixels = crop.createImageData(width, height)
  for (let i = 0; i < contrast.length; i++) {
    const value = 255 - Math.min(255, contrast[i] * 255 / peak)
    pixels.data.fill(value, i * 4, i * 4 + 3)
    pixels.data[i * 4 + 3] = 255
  }
  const grayscale = canvasContext(width, height)
  grayscale.putImageData(pixels, 0, 0)
  input.drawImage(grayscale.canvas, 12, 12, input.canvas.width - 24, input.canvas.height - 24)

  let worker: Awaited<ReturnType<typeof createWorker>> | undefined
  let finished = false
  let fail: (reason: Error) => void = () => {}
  const interruption = new Promise<never>((_, reject) => { fail = reject })
  const abort = () => fail(new DOMException('Font search canceled.', 'AbortError'))
  const timeout = setTimeout(() => fail(new Error('Text recognition timed out. Enter the text to search.')), 35000)
  signal.addEventListener('abort', abort, { once: true })
  try {
    const origin = window.location.origin
    const startup = createWorker(language, OEM.LSTM_ONLY, {
      workerPath: `${origin}/ocr-runtime/worker.min.js`,
      corePath: `${origin}/ocr-runtime`,
      workerBlobURL: false,
      cachePath: 'zs-word-ocr-compact',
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
      const { data } = await engine.recognize(input.canvas, {}, { text: true, blocks: language === 'eng' })
      const text = data.text.trim().replace(/\s+/g, ' ')
      const words = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)))
      const glyphs = words.flatMap(word => word.symbols.map((symbol, position) => ({
        left: Math.max(0, Math.floor((symbol.bbox.x0 - 12) * width / (input.canvas.width - 24))),
        right: Math.min(width, Math.ceil((symbol.bbox.x1 - 12) * width / (input.canvas.width - 24))),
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
