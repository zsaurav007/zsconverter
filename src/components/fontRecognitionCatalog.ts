export type CatalogFace = {
  url: string
  range: string
  unicodeRange?: string
}

type LatinRow = [name: string, weight: number, italic: 0 | 1, path: string, min: number, max: number]
type BengaliRow = [name: string, subset: 'latin' | 'bengali', italic: 0 | 1, min: number, max: number, path: string]
type RecognitionIndex = {
  characters: string
  size: number
  count: number
  rows: LatinRow[]
  bengali: BengaliRow[]
  popularity: string[]
}

export type CatalogCandidate = {
  name: string
  weight: number
  style: 'normal' | 'italic'
  faces: CatalogFace[]
  score?: number
  common?: boolean
}

type GlyphSample = { text: string; ink: Uint8ClampedArray; aspect: number; sourceWidth: number; weight: number }
const indexPath = '/font-finder/index'
let catalogRequest: Promise<RecognitionIndex> | undefined
const shards = new Map<string, Promise<Uint8Array>>()

function getCatalog() {
  if (!catalogRequest) {
    catalogRequest = fetch(`${indexPath}/catalog.json`).then(async response => {
      if (!response.ok) throw Error('The font catalog could not load. Try again.')
      return await response.json() as RecognitionIndex
    }).catch(error => { catalogRequest = undefined; throw error })
  }
  return catalogRequest
}

export const indexedGlyphSize = 16
const recordSize = 2 + indexedGlyphSize * indexedGlyphSize / 8
const commonFamilies = ['Raleway', 'Roboto', 'Inter', 'Open Sans', 'Montserrat', 'Poppins', 'Lato', 'Oswald',
  'DM Sans', 'Playfair Display', 'Merriweather', 'Roboto Mono', 'Pacifico', 'Bebas Neue']

function fontFace(path: string, min: number, max: number, unicodeRange?: string): CatalogFace {
  return { url: `https://fonts.gstatic.com/s/${path}`, range: min === max ? String(min) : `${min} ${max}`, unicodeRange }
}

function readShard(character: string, count: number) {
  let request = shards.get(character)
  if (!request) {
    request = fetch(`${indexPath}/${character.charCodeAt(0)}.bin.gz`).then(async response => {
      if (!response.ok || !response.body) throw Error('A part of the font index could not load. Try again.')
      const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
      const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
      if (bytes.length !== count * recordSize) throw Error('The font index is outdated. Refresh and try again.')
      return bytes
    }).catch(error => { shards.delete(character); throw error })
    shards.set(character, request)
  }
  return request
}

function bitCount(byte: number) {
  byte -= (byte >>> 1) & 0x55
  byte = (byte & 0x33) + ((byte >>> 2) & 0x33)
  return (byte + (byte >>> 4)) & 0x0f
}

function packRows(ink: Uint8ClampedArray) {
  const packed = new Uint16Array(indexedGlyphSize)
  for (let i = 0; i < ink.length; i++) {
    if (ink[i] >= 128) packed[i >> 4] |= 1 << (i & 15)
  }
  return packed
}

function expandRow(row: number, before: number, after: number) {
  return row | (row << 1) | (row >>> 1) | before | after
}

const bitCounts = Uint8Array.from({ length: 256 }, (_, value) => bitCount(value))
const countRow = (row: number) => bitCounts[row & 255] + bitCounts[(row >>> 8) & 255]
const glyphRow = (data: Uint8Array, offset: number) => data[offset] | (data[offset + 1] << 8)

export async function rankLatinFonts(input: GlyphSample[], signal: AbortSignal) {
  const catalog = await getCatalog()
  const samples = input.filter(({ text }) => text.length === 1 && catalog.characters.includes(text))
  const glyphs = await Promise.all(samples.map(async ({ text, ink, aspect, sourceWidth, weight }) => {
    const mask = packRows(ink)
    const expanded = mask.map((row, y) => expandRow(row, mask[y - 1] ?? 0, mask[y + 1] ?? 0))
    return { data: await readShard(text, catalog.rows.length), mask, expanded, aspect: Math.log(aspect), width: sourceWidth, weight }
  }))
  signal.throwIfAborted()
  const totalWidth = glyphs.reduce((sum, sample) => sum + sample.width, 0)
  const totalWeight = glyphs.reduce((sum, sample) => sum + sample.weight, 0)
  const scoreRow = (row: number) => {
    const offset = row * recordSize
    let error = 0, advance = 0
    for (const glyph of glyphs) advance += glyph.data[offset + 1]
    for (const { data, mask, expanded, aspect, width, weight } of glyphs) {
      let difference = 0, unmatched = 0, coverage = 0
      let before = 0, candidate = glyphRow(data, offset + 2)
      for (let y = 0; y < mask.length; y++) {
        const after = y + 1 < mask.length ? glyphRow(data, offset + 4 + y * 2) : 0
        difference += countRow(mask[y] ^ candidate)
        unmatched += countRow(candidate & ~expanded[y]) + countRow(mask[y] & ~expandRow(candidate, before, after))
        coverage += countRow(mask[y]) + countRow(candidate)
        before = candidate
        candidate = after
      }
      const extent = Math.abs((data[offset] - 128) / 32 - aspect)
      const relativeWidth = Math.abs(width / totalWidth - data[offset + 1] / Math.max(1, advance))
      const shape = (0.65 * difference + 0.35 * unmatched) / Math.max(1, coverage)
      error += weight * (shape + 0.18 * Math.min(1, extent) + 0.18 * relativeWidth)
    }
    return error / Math.max(1, totalWeight)
  }
  const popularity = new Map(catalog.popularity.map((name, position) => [name, position]))
  const ranked = catalog.rows.map((row, position) => ({ row, score: scoreRow(position) }))
  ranked.sort((a, b) => a.score - b.score || (popularity.get(a.row[0]) ?? Infinity) - (popularity.get(b.row[0]) ?? Infinity))
  const shortlist = new Map<string, CatalogCandidate[]>()
  const additional = new Set(commonFamilies)
  for (const { row: [name, weight, italic, path, min, max], score } of ranked) {
    const common = additional.has(name)
    let variants = shortlist.get(name)
    if (!variants) {
      if (shortlist.size >= (glyphs.length ? 38 : 18) && !common) continue
      shortlist.set(name, variants = [])
    }
    if (variants.length >= (common ? 4 : 2)) continue
    const defaultWeights = common ? [300, 400, 500, 700] : [400, 700]
    if (!glyphs.length && (italic || (min !== max && !defaultWeights.includes(weight)))) continue
    variants.push({ name, weight, style: italic ? 'italic' : 'normal', faces: [fontFace(path, min, max)], score: glyphs.length ? score : undefined, common })
  }
  return [...shortlist.values()].flat()
}

export async function listBengaliFonts() {
  const { bengali } = await getCatalog()
  const roman = new Map(bengali.filter(([, subset]) => subset === 'latin')
    .map(([name, , italic, min, max, path]) => [`${name}/${italic}/${min}/${max}`, path]))
  return bengali.filter(([, subset]) => subset === 'bengali').flatMap(([name, , italic, min, max, path]) => {
    const latin = roman.get(`${name}/${italic}/${min}/${max}`)
    const faces = [fontFace(path, min, max, 'U+0980-09FF, U+1CD0-1CFF, U+200C-200D, U+25CC')]
    if (latin) faces.push(fontFace(latin, min, max, 'U+0000-024F, U+0300-036F, U+2000-200B, U+200E-206F'))
    const weights = min === max ? [min] : [300, 400, 500, 600, 700, 800].filter(weight => weight >= min && weight <= max)
    return (weights.length ? weights : [min]).map((weight): CatalogCandidate => ({ name, weight, style: italic ? 'italic' : 'normal', faces }))
  })
}
