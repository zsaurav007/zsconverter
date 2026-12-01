import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'

const output = new URL('../public/font-finder/index/', import.meta.url)
const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const size = 16
const recordSize = 2 + size * size / 8
const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
const scratch = createCanvas(96, 96).getContext('2d')
const scaled = createCanvas(size, size).getContext('2d')

async function request(url) {
  const response = await fetch(url, { headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(25000) })
  if (!response.ok) throw Error(`${response.status} ${url}`)
  return response
}

async function fontBytes(path) {
  let failure
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return Buffer.from(await (await request(`https://fonts.gstatic.com/s/${path}`)).arrayBuffer())
    } catch (error) {
      failure = error
      if (attempt < 2) await delay(300 * (attempt + 1))
    }
  }
  throw failure
}

function familyQuery(font) {
  const values = Object.keys(font.fonts)
  const weightAxis = font.axes.find(axis => axis.tag === 'wght')
  const tokens = ['normal', 'italic'].flatMap(style => {
    const weights = values.filter(key => key.endsWith('i') === (style === 'italic')).map(key => Number.parseInt(key, 10)).sort((a, b) => a - b)
    if (!weights.length) return []
    if (weightAxis && weights.length > 1) return [`${style === 'italic' ? 1 : 0},${weights[0]}..${weights.at(-1)}`]
    return weights.map(weight => `${style === 'italic' ? 1 : 0},${weight}`)
  })
  return tokens.length ? `${font.family}:ital,wght@${tokens.join(';')}` : font.family
}

async function fontRules(fonts) {
  const read = async values => {
    const query = new URLSearchParams(values.map(value => ['family', value]))
    return (await request(`https://fonts.googleapis.com/css2?${query}`)).text()
  }
  try {
    return await read(fonts.map(familyQuery))
  } catch {
    if (fonts.length === 1) return read([fonts[0].family]).catch(() => '')
    const middle = Math.floor(fonts.length / 2)
    const halves = await Promise.all([fontRules(fonts.slice(0, middle)), fontRules(fonts.slice(middle))])
    return halves.join('\n')
  }
}

async function parallel(items, count, work) {
  let next = 0
  const results = new Array(items.length)
  await Promise.all(Array.from({ length: Math.min(count, items.length) }, async () => {
    while (next < items.length) {
      const position = next++
      results[position] = await work(items[position], position)
    }
  }))
  return results
}

function parseFaces(css) {
  return [...css.matchAll(/\/\* (latin|bengali) \*\/\s*(@font-face\s*\{[^}]+\})/g)].flatMap(([, subset, rule]) => {
    const family = rule.match(/font-family: '([^']+)'/)?.[1]
    const weight = rule.match(/font-weight: (\d+)(?: (\d+))?;/)
    const url = rule.match(/url\(https:\/\/fonts\.gstatic\.com\/s\/([^)]+\.woff2)\)/)?.[1]
    if (!family || !weight || !url) return []
    const italic = /font-style: italic;/.test(rule)
    return [{ family, subset, italic, min: +weight[1], max: +(weight[2] ?? weight[1]), url }]
  })
}

function weightsOf({ italic, min, max }) {
  if (min === max) return [min]
  const known = (italic ? [400, 700] : [200, 300, 400, 500, 600, 700, 800, 900]).filter(weight => weight >= min && weight <= max)
  return known.length ? known : [min]
}

function glyphShape(character) {
  const metrics = scratch.measureText(character)
  const left = Math.ceil(metrics.actualBoundingBoxLeft)
  const width = Math.min(94, Math.max(1, left + Math.ceil(metrics.actualBoundingBoxRight)))
  const ascent = Math.ceil(metrics.actualBoundingBoxAscent)
  const height = Math.min(94, Math.max(1, ascent + Math.ceil(metrics.actualBoundingBoxDescent)))
  scratch.clearRect(0, 0, 96, 96)
  scratch.fillText(character, 1 + left, 1 + ascent)
  const image = scratch.getImageData(0, 0, width + 2, height + 2)
  let x0 = image.width, x1 = -1, y0 = image.height, y1 = -1
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const p = (y * image.width + x) * 4 + 3
      if (image.data[p] >= 123) {
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
        image.data[p] = 255
      } else image.data[p] = 0
    }
  }
  const glyph = Buffer.alloc(recordSize)
  if (x1 < x0 || y1 < y0) return glyph
  const w = x1 - x0 + 1, h = y1 - y0 + 1
  scratch.putImageData(image, 0, 0)
  scaled.clearRect(0, 0, size, size)
  scaled.drawImage(scratch.canvas, x0, y0, w, h, 0, 0, size, size)
  const { data } = scaled.getImageData(0, 0, size, size)
  glyph[0] = Math.max(0, Math.min(255, Math.round(Math.log(w / h) * 32 + 128)))
  glyph[1] = Math.min(255, Math.round(metrics.width * 4))
  for (let i = 0; i < size * size; i++) {
    if (data[i * 4 + 3] >= 128) glyph[2 + (i >> 3)] |= 1 << (i & 7)
  }
  return glyph
}

async function discoverCatalog() {
  const response = await request('https://fonts.google.com/metadata/fonts')
  const catalog = JSON.parse((await response.text()).replace(/^\)\]\}'\s*/, '')).familyMetadataList
  const families = catalog.filter(font => font.isOpenSource && font.subsets.some(subset => subset === 'latin' || subset === 'bengali'))
  const batches = Array.from({ length: Math.ceil(families.length / 10) }, (_, i) => families.slice(i * 10, (i + 1) * 10))
  const indexedGroups = await parallel(batches, 8, fontRules)
  const wanted = new Set(families.map(font => font.family))
  const rules = parseFaces(indexedGroups.join('\n')).filter(face => wanted.has(face.family))
  const faces = [...new Map(rules.map(face => [JSON.stringify(face), face])).values()]
  const bengaliFamilies = new Set(faces.filter(face => face.subset === 'bengali').map(face => face.family))
  return {
    latin: faces.filter(face => face.subset === 'latin'),
    bengali: faces.filter(face => bengaliFamilies.has(face.family))
      .map(({ family, subset, italic, min, max, url }) => [family, subset, Number(italic), min, max, url]),
    popularity: families.toSorted((a, b) => a.popularity - b.popularity).map(font => font.family),
  }
}

async function reuseCatalog() {
  const { rows, bengali, popularity } = JSON.parse(await readFile(new URL('catalog.json', output), 'utf8'))
  const faces = new Map()
  for (const [position, [family, weight, italic, url, min, max]] of rows.entries()) {
    const key = JSON.stringify([family, italic, url, min, max])
    if (!faces.has(key)) faces.set(key, { family, italic, url, min, max, variants: [] })
    faces.get(key).variants.push({ weight, position })
  }
  return { latin: [...faces.values()], bengali, popularity, previous: rows }
}

const reuse = process.argv.includes('--reuse-catalog')
const { latin, bengali, popularity, previous } = await (reuse ? reuseCatalog() : discoverCatalog())

let nextPosition = 0
const indexed = latin.map(face => ({
  ...face,
  variants: face.variants ?? weightsOf(face).map(weight => ({ weight, position: nextPosition++ })),
}))
const rowCount = indexed.reduce((n, face) => n + face.variants.length, 0)
const sharded = previous ? await Promise.all(Array.from(characters, async character => {
  const bytes = gunzipSync(await readFile(new URL(`${character.charCodeAt(0)}.bin.gz`, output)))
  if (bytes.length !== rowCount * recordSize) throw Error(`Invalid existing index shard for ${character}`)
  return bytes
})) : Array.from({ length: characters.length }, () => Buffer.alloc(rowCount * recordSize))
const rows = previous ?? new Array(rowCount)
const sources = previous ? indexed.filter(face => face.min !== face.max) : indexed
console.log(`Preparing ${sources.length} Latin font files in memory.`)
let processed = 0, failures = 0
await parallel(sources, 14, async (face, population) => {
  try {
    const bytes = await fontBytes(face.url)
    if (bytes.toString('ascii', 0, 4) !== 'wOF2') throw Error('Invalid WOFF2 file')
    const alias = `Index font ${population}`
    const key = GlobalFonts.register(bytes, alias)
    if (!key) throw Error('Font could not be rendered')
    try {
      for (const { weight, position } of face.variants) {
        scratch.font = `${face.italic ? 'italic' : 'normal'} ${weight} 48px "${alias}"`
        // A CSS weight alone can synthesize bold in the native canvas renderer.
        scratch.fontVariationSettings = face.min === face.max ? 'normal' : `"wght" ${weight}`
        for (let i = 0; i < characters.length; i++) glyphShape(characters[i]).copy(sharded[i], position * recordSize)
        rows[position] = [face.family, weight, Number(face.italic), face.url, face.min, face.max]
      }
    } finally {
      GlobalFonts.remove(key)
    }
  } catch (error) {
    failures++
    console.error(`${face.family}: ${error.message}`)
  }
  if (++processed % 250 === 0) console.log(`Processed ${processed}/${sources.length} files.`)
})

const present = rows.flatMap((row, position) => [{ row, position }])
const count = new Set(present.map(({ row }) => row[0])).size
if (count < 1200 || (reuse && failures) ||
  !present.some(({ row: [name, weight, italic] }) => name === 'Raleway' && weight === 500 && !italic)) {
  throw Error(`Incomplete Latin index (${count} families).`)
}
await mkdir(output, { recursive: true })
await Promise.all(sharded.map((bytes, index) => {
  const data = present.length === rows.length ? bytes : Buffer.concat(present.map(({ position }) =>
    bytes.subarray(position * recordSize, (position + 1) * recordSize)))
  return writeFile(new URL(`${characters.charCodeAt(index)}.bin.gz`, output), gzipSync(data, { level: 9 }))
}))
await writeFile(new URL('catalog.json', output), JSON.stringify({ characters, size, count, rows: present.map(({ row }) => row), bengali, popularity }))
console.log(`Indexed ${count} Latin families, ${present.length} variants, and ${new Set(bengali.map(row => row[0])).size} Bengali families.`)
