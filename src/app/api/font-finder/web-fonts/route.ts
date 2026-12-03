import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import type { WebsiteFontPreview, WebsiteFontSource } from '@/components/fontFinderWebFonts'
import { catalog, type Entry } from './catalog'

export const runtime = 'nodejs'

const supportedText = /^[\p{Script=Latin}\p{Script=Bengali}\p{Mark}\p{Number}\p{Punctuation}\p{Symbol}\s\u200c\u200d]+$/u
const bengaliText = /\p{Script=Bengali}/u
const fonts = new Map<string, Promise<string | undefined>>()
let nextFontId = 0

function getFont(url: string) {
  let pending = fonts.get(url)
  if (!pending) {
    const family = `Finder website ${++nextFontId}`
    pending = (async () => {
      const response = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4000) })
      if (!response.ok || !response.body) return
      const reader = response.body.getReader()
      const parts: Uint8Array[] = []
      let length = 0
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          length += value.length
          if (length > 2 * 1024 * 1024) return
          parts.push(value)
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
      return GlobalFonts.register(Buffer.concat(parts, length), family) ? family : undefined
    })().catch(() => undefined).then(family => {
      if (!family) fonts.delete(url)
      return family
    })
    fonts.set(url, pending)
  }
  return pending
}

async function makePreview(source: WebsiteFontSource, [name, href, asset, weight = 400, italic = 0]: Entry, text: string): Promise<WebsiteFontPreview | undefined> {
  const family = await getFont(asset)
  if (!family) return
  const style = italic ? 'italic' : 'normal'
  const probe = createCanvas(1, 1).getContext('2d')
  const rule = (size: number) => `${style} ${weight} ${size}px "${family}"`
  const script = text.replace(bengaliText.test(text) ? /[^\p{Script=Bengali}\u200c\u200d]/gu : /[^\p{Script=Latin}\p{Number}]/gu, '')
  probe.font = '56px monospace'
  const fallback = probe.measureText(script)
  probe.font = `${rule(56)}, monospace`
  const styled = probe.measureText(script)
  if (fallback.width === styled.width && fallback.actualBoundingBoxRight === styled.actualBoundingBoxRight) return

  probe.font = rule(56)
  const { width: advance } = probe.measureText(text)
  const size = Math.max(8, Math.min(56, Math.floor(56 * 1500 / Math.max(1, advance))))
  probe.font = rule(size)
  const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = probe.measureText(text)
  const width = Math.ceil(left + right) + 6
  const height = Math.ceil(ascent + descent) + 6
  if (width < 8 || width > 1600 || height < 8 || height > 144) return
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.font = rule(size)
  context.fillStyle = '#0f172a'
  context.fillText(text, left + 3, ascent + 3)
  const url = canvas.toDataURL('image/png')
  return { name, href, source, variant: { style, weight }, websitePreview: { url, width, height, text } }
}

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null)
  const text = body && typeof body === 'object' && 'text' in body && typeof body.text === 'string' ? body.text.trim().replace(/\s+/gu, ' ').normalize('NFC') : ''
  if (!text || text.length > 80 || !supportedText.test(text) || !/[\p{Letter}\p{Number}]/u.test(text)) {
    return Response.json({ error: 'Enter one line of English or Bengali text.' }, { status: 400 })
  }
  const selected = bengaliText.test(text) ? catalog.bengali : catalog.english
  const tasks = (Object.entries(selected) as [WebsiteFontSource, Entry[]][]).flatMap(([source, entries]) => entries.map(entry => makePreview(source, entry, text).catch(() => undefined)))
  return Response.json((await Promise.all(tasks)).filter(Boolean), { headers: { 'Cache-Control': 'no-store' } })
}
