import type { CatalogFace } from './fontRecognitionCatalog'

export type FontSource = 'google' | 'independent' | 'installed' | 'file'
export type FontVariant = {
  weight: number
  style: 'normal' | 'italic'
  localName?: string
  faces?: CatalogFace[]
  fileFace?: FontFace
}
export type FontCandidate = {
  name: string
  family: string
  source: FontSource
  variant: FontVariant
  styleLabel?: string
  href?: string
}

type InstalledFont = { family: string; postscriptName: string; style: string }
type FontAccessWindow = Window & { queryLocalFonts?: () => Promise<InstalledFont[]> }

const standardStyles = [
  { label: 'Regular', weight: 400, style: 'normal' },
  { label: 'Bold', weight: 700, style: 'normal' },
  { label: 'Italic', weight: 400, style: 'italic' },
  { label: 'Bold Italic', weight: 700, style: 'italic' },
] as const

const installedWeights = [
  [/thin/, 100], [/(?:extra|ultra)\s*light/, 200], [/light/, 300], [/medium/, 500],
  [/(?:semi|demi)\s*bold/, 600], [/(?:extra|ultra)\s*bold/, 800], [/black|heavy/, 900], [/bold/, 700],
] as const

function localCandidate(name: string, localName: string, variant: FontVariant, styleLabel?: string): FontCandidate {
  const identifier = Array.from(localName, character => character.codePointAt(0)!.toString(36)).join('-')
  return { name, family: `Finder local ${identifier}`, source: 'installed', variant: { ...variant, localName }, styleLabel }
}

export const standardInstalledFonts = [
  'Arial', 'Aptos', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia',
  'Helvetica', 'Helvetica Neue', 'Palatino', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
  'Kohinoor Bangla', 'Bangla MN', 'Bangla Sangam MN', 'Nirmala UI', 'Vrinda', 'Kalpurush', 'SolaimanLipi', 'Siyam Rupali',
].flatMap(name => standardStyles.map(({ label, weight, style }) =>
  localCandidate(name, label === 'Regular' ? name : `${name} ${label}`, { weight, style })))

export function canSearchInstalledFonts() {
  return typeof window !== 'undefined' && typeof (window as FontAccessWindow).queryLocalFonts === 'function'
}

export async function getInstalledFonts() {
  const fonts = await (window as FontAccessWindow).queryLocalFonts?.()
  if (!fonts?.length) throw Error('The browser did not provide any installed fonts.')
  return [...new Map(fonts.map(font => [font.postscriptName, font])).values()].map(font => {
    const label = font.style.toLowerCase().replace(/[-_]/g, ' ')
    const weight = installedWeights.find(([pattern]) => pattern.test(label))?.[1] ?? 400
    return localCandidate(font.family, font.postscriptName, { weight, style: /italic|oblique/.test(label) ? 'italic' : 'normal' }, font.style)
  })
}

const liberationLink = 'https://github.com/liberationfonts/liberation-fonts'
export const kalpurush: FontCandidate = {
  name: 'Kalpurush', family: 'Finder independent Kalpurush', source: 'independent', href: 'https://github.com/potasiyam/Kalpurush',
  variant: { weight: 400, style: 'normal', faces: [{ url: '/font-finder/fonts/Kalpurush.ttf', range: '400' }] },
}

export const independentFonts: FontCandidate[] = [
  kalpurush,
  ...['Sans', 'Serif', 'Mono'].flatMap(type => standardStyles.map(({ label, weight, style }): FontCandidate => {
    const name = `Liberation ${type}`
    const directory = type === 'Sans' ? '/pdfjs/standard_fonts' : '/font-finder/fonts'
    return {
      name, family: `Finder independent ${name}`, source: 'independent', href: liberationLink,
      variant: { weight, style, faces: [{ url: `${directory}/Liberation${type}-${label.replace(' ', '')}.ttf`, range: String(weight) }] },
    }
  })),
]

let nextFileId = 0

export async function loadFontFile(file: File): Promise<FontCandidate> {
  if (!/\.(?:ttf|otf|woff2?)$/i.test(file.name) || !file.size || file.size > 20 * 1024 * 1024) throw Error('Invalid font file')
  const name = file.name.replace(/\.[^.]+$/, '')
  const family = `Finder file ${++nextFileId}`
  const fileFace = await new FontFace(family, await file.arrayBuffer()).load()
  return { name, family, source: 'file', variant: { weight: 400, style: 'normal', fileFace } }
}
