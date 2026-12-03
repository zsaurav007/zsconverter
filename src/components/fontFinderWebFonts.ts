export const websiteFontSources = {
  lipighor: 'Lipighor',
  fontbd: 'FontBD',
  fontshare: 'Fontshare',
  fontlibrary: 'Font Library',
  fontsquirrel: 'Font Squirrel',
  dafont: 'DaFont',
  fontspace: 'FontSpace',
  '1001fonts': '1001 Fonts',
} as const

export type WebsiteFontSource = keyof typeof websiteFontSources
export type WebsiteFontPreview = {
  name: string
  source: WebsiteFontSource
  href: string
  variant: { style: 'normal' | 'italic'; weight: number }
  websitePreview: { url: string; width: number; height: number; text: string }
}
