'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ExternalLink, Link2, LoaderCircle, ScanText, Scissors, Search, Upload, X } from 'lucide-react'
import NextImage from 'next/image'
import { useDropzone } from 'react-dropzone'
import ReactCrop, { type PercentCrop } from 'react-image-crop'
import { canSearchInstalledFonts, getInstalledFonts, loadFontFile, type FontCandidate, type FontSource } from './fontFinderSources'
import { detectFontGlyphs, drawFontImage, findFontMatches, fontCrop, loadFontMatchPreview, readFontText, type FontGlyph, type FontLanguage, type FontMatch } from './fontMatching'
import 'react-image-crop/dist/ReactCrop.css'

const accept = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
}
const maxSize = 20 * 1024 * 1024
const fileHelp = 'Choose one PNG, JPG, WebP, or GIF image up to 20 MB.'
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#44667e]'
const secondary = `${button} border border-slate-300 bg-white text-slate-700 hover:border-slate-400`
const primary = `${button} bg-[#365b75] text-white hover:bg-[#284960]`
const input = 'w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 focus:border-[#44667e] focus:outline-2 focus:outline-offset-1 focus:outline-[#44667e]'
const weights: Record<number, string> = { 100: 'Thin', 200: 'Extra light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' }
const sourceLabels: Record<FontSource, string> = { google: 'Google Fonts', independent: 'Independent fonts', installed: 'Installed fonts', file: 'Added font files' }
const initialAdjustments = { rotation: 0, brightness: 100, contrast: 100 }
const emptyReference = { text: '', fromOcr: false }
type ImageSource = { image: HTMLImageElement; name: string }
type Task = (signal: AbortSignal, update: (message: string) => void) => Promise<void>
type MatchFilter = 'all' | FontSource
type SearchResults = Awaited<ReturnType<typeof findFontMatches>> & { reference: { url: string; width: number; height: number } }

function joinedText(glyphs: FontGlyph[]) {
  return glyphs.map(({ text, spaceAfter }) => text + (spaceAfter ? ' ' : '')).join('').trim()
}

function labelGlyphs(glyphs: FontGlyph[], reference: string) {
  const characters = Array.from(reference.trim())
  const labels = characters.flatMap((text, index) => /\s/u.test(text) ? [] : [{
    text, spaceAfter: /\s/u.test(characters[index + 1] ?? ''),
  }])
  return labels.length === glyphs.length ? glyphs.map((glyph, index) => ({ ...glyph, ...labels[index] })) : glyphs
}

async function loadImage(blob: Blob, name: string): Promise<ImageSource> {
  if (!blob.size || blob.size > maxSize || (blob.type && !(blob.type in accept) && blob.type !== 'application/octet-stream')) throw Error(fileHelp)
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  const signature = String.fromCharCode(...header)
  const supported = signature.startsWith('\u0089PNG\r\n\u001a\n') || signature.startsWith('GIF87a') || signature.startsWith('GIF89a')
    || (signature.startsWith('RIFF') && signature.slice(8) === 'WEBP') || (header[0] === 255 && header[1] === 216 && header[2] === 255)
  if (!supported) throw Error(fileHelp)
  const image = new Image()
  const url = URL.createObjectURL(blob)
  try {
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw Error()
    return { image, name }
  } catch {
    throw Error('This image could not be opened. Try another file.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function imageFromUrl(value: string, signal: AbortSignal) {
  let url: URL
  try { url = new URL(value) } catch { throw Error('Enter a complete image URL.') }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('Enter a public HTTP or HTTPS image URL.')
  const response = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal })
    .catch(() => { throw Error('This site did not allow the image to load. Paste a screenshot or choose the file instead.') })
  if (!response.ok || !response.body) throw Error('The image URL could not be opened.')
  const type = response.headers.get('content-type')?.split(';')[0] ?? ''
  const reader = response.body.getReader()
  let size = 0
  const chunks: Uint8Array<ArrayBuffer>[] = []
  try {
    while (true) {
      const { done, value: chunk } = await reader.read()
      if (done) break
      size += chunk.length
      if (size > maxSize) throw Error(fileHelp)
      chunks.push(Uint8Array.from(chunk))
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  const name = (response.url ? new URL(response.url) : url).pathname.split('/').pop() || 'Linked image'
  return loadImage(new Blob(chunks, { type }), name)
}

function GlyphPreview({ canvas, glyph, marker }: { canvas: HTMLCanvasElement; glyph: FontGlyph; marker?: number }) {
  const preview = useRef<HTMLCanvasElement>(null)
  const { left, right } = glyph
  const width = right - left
  useEffect(() => {
    const target = preview.current
    if (!target) return
    target.width = width
    target.height = canvas.height
    target.getContext('2d')?.drawImage(canvas, left, 0, width, canvas.height, 0, 0, width, canvas.height)
  }, [canvas, left, width])
  return (
    <div className="grid min-h-[4.5rem] place-items-center overflow-hidden rounded-md bg-white">
      <div className="relative max-w-full">
        <canvas ref={preview} aria-label="Character image" className="block h-auto max-h-[4.5rem] max-w-full" />
        {marker !== undefined && <div className="pointer-events-none absolute inset-y-0 border-l-2 border-dashed border-rose-600"
          style={{ left: `${100 * (marker - left) / width}%` }} />}
      </div>
    </div>
  )
}

function MatchPreview({ match, text }: { match: FontMatch; text: string }) {
  const [available, setAvailable] = useState(true)
  useEffect(() => {
    let current = true
    void loadFontMatchPreview(match, text).then(
      loaded => { if (current) setAvailable(loaded) },
      () => { if (current) setAvailable(false) },
    )
    return () => { current = false }
  }, [match, text])
  if (!available) return <p className="text-sm text-slate-600">Preview unavailable</p>
  return <p className="min-w-0 break-words text-2xl leading-normal text-slate-900 sm:text-3xl"
    style={{ fontFamily: `"${match.family}"`, fontWeight: match.variant.weight, fontStyle: match.variant.style, fontSynthesis: 'none' }}>{text}</p>
}

export default function FontFinder() {
  const [source, setSource] = useState<ImageSource>()
  const [url, setUrl] = useState('')
  const [crop, setCrop] = useState<PercentCrop>()
  const [adjustments, setAdjustments] = useState(initialAdjustments)
  const [language, setLanguage] = useState<FontLanguage>('auto')
  const [sample, setSample] = useState<CanvasRenderingContext2D>()
  const [reference, setReference] = useState(emptyReference)
  const { text } = reference
  const [glyphs, setGlyphs] = useState<FontGlyph[]>([])
  const [split, setSplit] = useState<{ index: number; x: number }>()
  const [review, setReview] = useState(false)
  const [results, setResults] = useState<SearchResults>()
  const [previewText, setPreviewText] = useState('')
  const [installedFonts, setInstalledFonts] = useState<FontCandidate[]>()
  const [fontFiles, setFontFiles] = useState<FontCandidate[]>([])
  const [installedAccess] = useState(canSearchInstalledFonts)
  const [filter, setFilter] = useState<MatchFilter>('all')
  const [limit, setLimit] = useState(12)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const editor = useRef<HTMLCanvasElement>(null)
  const urlField = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  const addedFaces = useRef(new Set<FontFace>())
  const busy = !!progress

  useEffect(() => {
    const faces = addedFaces.current
    return () => {
      active.current?.abort()
      for (const face of faces) document.fonts.delete(face)
      faces.clear()
    }
  }, [])
  useEffect(() => {
    if (source && editor.current) drawFontImage(source.image, editor.current, adjustments.rotation)
  }, [source, adjustments.rotation])

  const run = useCallback(async (label: string, task: Task) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    const update = (message: string) => { if (!signal.aborted) setProgress(message) }
    setError('')
    update(label)
    try { await task(signal, update) }
    catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : 'Something went wrong. Try again.')
    } finally {
      if (active.current === controller) {
        active.current = null
        setProgress('')
      }
    }
  }, [])

  const invalidateSample = useCallback(() => {
    setSample(undefined)
    setReference(current => current.fromOcr ? emptyReference : current)
    setGlyphs([])
    setSplit(undefined)
    setResults(undefined)
    setReview(false)
  }, [])

  const startImage = useCallback((next?: ImageSource) => {
    setSource(next)
    setCrop(undefined)
    setAdjustments(initialAdjustments)
    setReference(emptyReference)
    setUrl('')
    invalidateSample()
  }, [invalidateSample])

  const startFile = useCallback((file: File) => {
    void run('Opening image…', async signal => {
      const next = await loadImage(file, file.name || 'Pasted image')
      signal.throwIfAborted()
      startImage(next)
    })
  }, [run, startImage])

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if (active.current || event.defaultPrevented) return
      const clipboard = event.clipboardData
      const file = Array.from(clipboard?.items ?? []).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile()
        ?? Array.from(clipboard?.files ?? []).find(item => item.type.startsWith('image/'))
      if (file) {
        event.preventDefault()
        startFile(file)
        return
      }
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
      const value = clipboard?.getData('text/plain').trim()
      if (!value || !/^https?:\/\/\S+$/i.test(value)) return
      event.preventDefault()
      setUrl(value)
      urlField.current?.focus()
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [startFile])

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    accept, multiple: false, maxSize, noClick: !!source, noKeyboard: !!source, disabled: busy,
    onDrop: ([file], rejections) => {
      if (file) startFile(file)
      else if (rejections.length) setError(fileHelp)
    },
  })

  const prepare = async (reference: string, signal: AbortSignal, update: (message: string) => void) => {
    if (!editor.current) throw Error('Choose an image first.')
    const current = sample ?? fontCrop(editor.current, crop?.width && crop.height ? crop : undefined, adjustments.brightness, adjustments.contrast)
    if (sample && reference) return { sample: current, glyphs, text: reference }

    let recognized: Awaited<ReturnType<typeof readFontText>> | undefined
    if (!reference) {
      update('Loading text recognition…')
      recognized = await readFontText(current, language, signal, update)
      reference = recognized.text
      if (!reference) throw Error('Text recognition could not read this crop. Type the text to search.')
    }
    signal.throwIfAborted()
    if (reference.length > 80) throw Error('Crop a shorter line of text with up to 80 characters.')
    const regions = /\p{Script=Bengali}/u.test(reference) ? [] : recognized?.glyphs.length
      ? recognized.glyphs : labelGlyphs(detectFontGlyphs(current), reference)
    setGlyphs(regions)
    if (recognized) {
      setReference({ text: reference, fromOcr: true })
      setResults(undefined)
      setSplit(undefined)
      setReview(false)
    }
    setSample(current)
    return { sample: current, glyphs: regions, text: reference }
  }

  const toggleReview = () => {
    if (review) { setReview(false); return }
    if (sample) { setReview(true); return }
    void run('Preparing the crop…', async (signal, update) => {
      const prepared = await prepare(text.trim().replace(/\s+/g, ' '), signal, update)
      setReview(!/\p{Script=Bengali}/u.test(prepared.text))
    })
  }

  const editGlyphs = (updated: FontGlyph[]) => {
    setGlyphs(updated)
    setReference({ text: joinedText(updated), fromOcr: false })
    setResults(undefined)
  }

  const replaceGlyphs = (index: number, remove: number, ...replacement: FontGlyph[]) => {
    editGlyphs([...glyphs.slice(0, index), ...replacement, ...glyphs.slice(index + remove)])
    setSplit(undefined)
  }

  const editText = (nextText: string) => {
    setReference({ text: nextText, fromOcr: false })
    setResults(undefined)
    setError('')
    setGlyphs(current => labelGlyphs(current, nextText))
    if (/\p{Script=Bengali}/u.test(nextText)) setReview(false)
  }

  const enableInstalledFonts = () => {
    void run('Opening installed fonts…', async signal => {
      const fonts = await getInstalledFonts().catch(() => { throw Error('Installed font access is unavailable. You can still add font files.') })
      signal.throwIfAborted()
      setInstalledFonts(fonts)
      setResults(undefined)
    })
  }

  const addFontFiles = (files: File[]) => {
    if (!files.length) return
    void run('Opening font files…', async signal => {
      const imports = await Promise.allSettled(files.map(loadFontFile))
      signal.throwIfAborted()
      const candidates = imports.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      for (const { variant: { fileFace } } of candidates) {
        if (!fileFace) continue
        document.fonts.add(fileFace)
        addedFaces.current.add(fileFace)
      }
      if (candidates.length) {
        setFontFiles(current => [...current, ...candidates])
        setResults(undefined)
      }
      if (candidates.length < files.length) throw Error('Some font files could not be opened. Choose TTF, OTF, WOFF, or WOFF2 files up to 20 MB each.')
    })
  }

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!source) return
    void run('Preparing the crop…', async (signal, update) => {
      const prepared = await prepare(text.trim().replace(/\s+/g, ' '), signal, update)
      update('Comparing letter shapes…')
      const found = await findFontMatches(prepared.sample, prepared.text, signal, prepared.glyphs, installedFonts, fontFiles)
      signal.throwIfAborted()
      const { canvas } = prepared.sample
      setResults({ ...found, reference: { url: canvas.toDataURL(), width: canvas.width, height: canvas.height } })
      setPreviewText(prepared.text)
      setFilter('all')
      setLimit(12)
    })
  }

  const visibleMatches = results?.matches.filter(match => filter === 'all' || match.source === filter) ?? []

  return (
    <section aria-labelledby="font-finder-heading" className="space-y-5">
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="flex items-start gap-3 border-b border-slate-100 px-5 py-5 sm:px-7">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-[#44667e]"><ScanText size={22} aria-hidden="true" /></div>
          <div>
            <h2 id="font-finder-heading" className="text-xl font-semibold tracking-tight text-slate-800">Font Finder</h2>
            <p className="mt-1 text-sm text-slate-600">Find similar fonts from a screenshot or photo of English or Bengali text.</p>
          </div>
        </header>

        <div className="grid items-start gap-5 p-5 sm:p-7 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:gap-7">
          <div className="min-w-0 space-y-3">
            {source && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 truncate text-sm font-medium text-slate-700" title={source.name}>{source.name}</p>
                <button type="button" className={secondary} onClick={open} disabled={busy}>Replace image</button>
                <button type="button" className={secondary} aria-label="Remove image" disabled={busy} onClick={() => { startImage(); setError('') }}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            )}
            <div {...getRootProps({
              role: source ? 'region' : 'button',
              'aria-label': source ? 'Image preview' : 'Upload image',
              'aria-disabled': busy || undefined,
              className: source
                ? `grid min-h-32 place-items-center overflow-hidden rounded-xl border bg-slate-100 p-3 ${isDragActive ? 'border-[#6384A3]' : 'border-slate-200'}`
                : `flex min-h-64 flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-8 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#44667e] ${busy ? 'cursor-wait' : 'cursor-pointer'} ${isDragActive ? 'border-[#6384A3] bg-blue-50' : 'border-slate-300 bg-slate-50 hover:border-[#6384A3]'}`,
            })}>
              <input {...getInputProps({ 'aria-label': 'Upload a text image' })} />
              {source ? (
                <ReactCrop crop={crop} disabled={busy} minWidth={8} minHeight={8}
                  onChange={(_, percent) => { setCrop(percent); invalidateSample() }}>
                  <canvas ref={editor} aria-label="Image to crop" className="block h-auto max-h-[25rem] max-w-full"
                    style={{ filter: `brightness(${adjustments.brightness}%) contrast(${adjustments.contrast}%)` }} />
                </ReactCrop>
              ) : (
                <>
                  <Upload size={25} className="mb-3 text-[#44667e]" aria-hidden="true" />
                  <p className="font-semibold text-slate-800">Click or drop an image here</p>
                  <p className="mt-1 text-sm text-slate-600">Paste a screenshot with Ctrl+V or ⌘V</p>
                  <p className="mt-2 text-xs text-slate-500">PNG, JPG, WebP, or GIF · up to 20 MB</p>
                </>
              )}
            </div>

            {source && (
              <>
                <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600">
                  <p>Drag a box around one line of text.</p>
                  {!!(crop?.width && crop.height) && <button type="button" className="font-semibold text-[#44667e] hover:underline" disabled={busy}
                    onClick={() => { setCrop(undefined); invalidateSample() }}>Use full image</button>}
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="mb-2 flex items-center justify-between gap-2 text-sm">
                    <h3 className="font-semibold text-slate-800">Image adjustments</h3>
                    <button type="button" className="py-1 font-semibold text-[#44667e] hover:underline disabled:opacity-40"
                      disabled={busy || (adjustments.brightness === 100 && adjustments.contrast === 100 && adjustments.rotation === 0)}
                      onClick={() => {
                        if (adjustments.rotation) setCrop(undefined)
                        setAdjustments(initialAdjustments)
                        invalidateSample()
                      }}>Reset adjustments</button>
                  </div>
                  <div className="grid gap-x-4 gap-y-2 min-[460px]:grid-cols-3">
                    {([
                      { key: 'brightness', label: 'Brightness', min: 60, max: 180, unit: '%' },
                      { key: 'contrast', label: 'Contrast', min: 60, max: 180, unit: '%' },
                      { key: 'rotation', label: 'Straighten', min: -180, max: 180, unit: '°' },
                    ] as const).map(({ key, label, min, max, unit }) => (
                      <label key={key} className="min-w-0 text-sm font-semibold text-slate-800">
                        <span className="flex justify-between gap-1">{label} <span className="font-normal tabular-nums text-slate-600">{adjustments[key]}{unit}</span></span>
                        <input type="range" aria-label={label} aria-valuetext={`${adjustments[key]}${unit}`} min={min} max={max} step="1"
                          className="mt-1 block w-full accent-[#365b75]" disabled={busy} value={adjustments[key]}
                          onChange={event => {
                            const value = Number(event.target.value)
                            setAdjustments(current => ({ ...current, [key]: value }))
                            if (key === 'rotation') setCrop(undefined)
                            invalidateSample()
                          }} />
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}

            <form className="flex items-end gap-2" onSubmit={event => {
              event.preventDefault()
              void run('Loading image from URL…', async signal => {
                const next = await imageFromUrl(url.trim(), signal)
                signal.throwIfAborted()
                startImage(next)
              })
            }}>
              <label className="min-w-0 flex-1 text-sm font-semibold text-slate-800">
                Image URL
                <input ref={urlField} type="url" className={`mt-1 ${input}`} value={url} disabled={busy}
                  onChange={event => setUrl(event.target.value)} placeholder="Paste an image URL" />
              </label>
              <button type="submit" className={`shrink-0 ${secondary}`} disabled={busy || !url.trim()}><Link2 size={16} aria-hidden="true" /> Use URL</button>
            </form>
          </div>

          <form onSubmit={search} className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5">
            <div>
              <label htmlFor="reference-text" className="text-sm font-semibold text-slate-800">Text in the image</label>
              <input id="reference-text" className={`mt-2 ${input}`} value={text} maxLength={80}
                placeholder="Type the cropped text" aria-describedby="font-text-help" disabled={busy || !source}
                onChange={event => editText(event.target.value)} />
              <p id="font-text-help" className="mt-2 text-sm text-slate-600">Leave blank to read the text when you search, or use Read text to check it first.</p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-40 flex-1 text-sm font-semibold text-slate-800">
                Text recognition language
                <select className={`mt-2 ${input}`} value={language} disabled={busy} onChange={event => {
                  setLanguage(event.target.value as FontLanguage)
                  setError('')
                  if (reference.fromOcr) invalidateSample()
                }}>
                  <option value="auto">Auto (English and বাংলা)</option>
                  <option value="ben">Bengali (বাংলা)</option>
                  <option value="eng">English</option>
                </select>
              </label>
              <button type="button" className={secondary} disabled={busy || !source} onClick={() => {
                void run('Reading text…', async (signal, update) => { await prepare('', signal, update) })
              }}>Read text</button>
            </div>
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                {installedAccess && !installedFonts && <button type="button" className={secondary} disabled={busy}
                  onClick={enableInstalledFonts}>Include installed fonts</button>}
                <label className={`relative cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#44667e] ${secondary} ${busy ? 'pointer-events-none opacity-40' : ''}`}>
                  Add font files
                  <input type="file" className="sr-only" accept=".ttf,.otf,.woff,.woff2" multiple disabled={busy}
                    onChange={event => { addFontFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} />
                </label>
              </div>
              {(installedFonts || !!fontFiles.length) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                {installedFonts && <span>{installedFonts.length} installed font faces included</span>}
                {!!fontFiles.length && <>
                  <span>{fontFiles.length} font {fontFiles.length === 1 ? 'file' : 'files'} added</span>
                  <button type="button" className="font-semibold text-[#44667e] hover:underline disabled:opacity-40" disabled={busy}
                    onClick={() => {
                      for (const face of addedFaces.current) document.fonts.delete(face)
                      addedFaces.current.clear()
                      setFontFiles([])
                      setResults(undefined)
                    }}>Clear added fonts</button>
                </>}
              </div>}
            </div>
            <button type="submit" disabled={!source || busy} className={`min-h-11 w-full ${primary}`}>
              {busy ? <LoaderCircle className="animate-spin" size={17} aria-hidden="true" /> : <Search size={17} aria-hidden="true" />}
              {progress || 'Find matching fonts'}
            </button>
            {source && (text ? !/\p{Script=Bengali}/u.test(text) : language !== 'ben') && (
              <button type="button" className="text-sm font-semibold text-[#44667e] hover:underline disabled:opacity-40"
                aria-expanded={review} aria-controls={review ? 'font-character-review' : undefined}
                disabled={busy} onClick={toggleReview}>{review ? 'Hide character review' : 'Review characters'}</button>
            )}
            <p className="text-xs text-slate-600">Your image and added font files stay in this browser.</p>
            <div role="status" className="sr-only">{progress || (results ? `${results.matches.length} font matches found.` : '')}</div>
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">{error}</p>}
          </form>
        </div>
      </div>

      {review && sample && (
        <div id="font-character-review" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <h3 className="font-semibold text-slate-800">Character review</h3>
          {!glyphs.length && <p className="text-sm text-slate-600">Crop around a short word to review individual characters.</p>}
          {!!glyphs.length && (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">Correct any character below. Split joined letters or merge parts of one character.</p>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(5.75rem,1fr))] gap-2">
                {glyphs.map((glyph, index) => (
                  <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2" key={glyph.left}>
                    <GlyphPreview canvas={sample.canvas} glyph={glyph} marker={split?.index === index ? split.x : undefined} />
                    <input type="text" aria-label={`Character ${index + 1}`} maxLength={4} value={glyph.text} disabled={busy}
                      onChange={event => editGlyphs(glyphs.map((item, i) => i === index ? { ...item, text: event.target.value.trim() } : item))}
                      className={`text-center ${input}`} />
                    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs font-semibold text-[#365b75]">
                      {glyph.right - glyph.left > 5 && <button type="button" aria-label={`Split character ${index + 1}`} disabled={busy} className="hover:underline"
                        onClick={() => setSplit({ index, x: Math.round((glyph.left + glyph.right) / 2) })}>Split</button>}
                      {index < glyphs.length - 1 && <button type="button" aria-label={`Merge character ${index + 1} with next`} disabled={busy} className="hover:underline"
                        onClick={() => {
                          const next = glyphs[index + 1]
                          replaceGlyphs(index, 2, { left: glyph.left, right: next.right, text: glyph.text + next.text, spaceAfter: next.spaceAfter })
                        }}>Merge</button>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {split && glyphs[split.index] && (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 p-3">
              <label className="min-w-32 flex-1 text-sm font-semibold text-slate-800">
                Split position for character {split.index + 1}
                <input type="range" className="mt-2 block w-full accent-[#365b75]" min={glyphs[split.index].left + 2} max={glyphs[split.index].right - 2}
                  value={split.x} disabled={busy} onChange={event => setSplit({ ...split, x: +event.target.value })} />
              </label>
              <button type="button" className={primary} disabled={busy} onClick={() => {
                const glyph = glyphs[split.index]
                replaceGlyphs(split.index, 1,
                  { ...glyph, right: split.x, spaceAfter: false },
                  { ...glyph, left: split.x, text: '' })
              }}><Scissors size={15} aria-hidden="true" /> Apply split</button>
              <button type="button" className={secondary} disabled={busy} onClick={() => setSplit(undefined)}>Cancel</button>
            </div>
          )}
        </div>
      )}

      {results && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-900">Closest matches</h3>
              {!results.googleAvailable && <p className="mt-0.5 text-sm text-slate-600">Google Fonts could not load for this search.</p>}
            </div>
            <label className="text-sm font-semibold text-slate-800">
              Show
              <select className="ml-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                value={filter} onChange={event => { setFilter(event.target.value as MatchFilter); setLimit(12) }}>
                <option value="all">All matches</option>
                {Object.entries(sourceLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
          <label className="block max-w-md text-sm font-semibold text-slate-800">
            Preview text
            <input className={`mt-1 ${input}`} value={previewText} maxLength={80} onChange={event => setPreviewText(event.target.value)} />
          </label>
          {!visibleMatches.length && <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">No matches in this filter.</p>}
          {!!visibleMatches.length && <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200">
            {visibleMatches.slice(0, limit).map(match => (
              <li key={match.id} className="grid min-w-0 items-start gap-2 px-4 py-4 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:gap-4">
                <div className="min-w-0 break-words">
                  <h4 className="font-semibold text-slate-900">{match.name}</h4>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {match.source !== 'file' && `${match.styleLabel || `${weights[match.variant.weight] ?? match.variant.weight}${match.variant.style === 'italic' ? ' italic' : ''}`} · `}
                    {sourceLabels[match.source]}
                  </p>
                </div>
                <div className="min-w-0 space-y-2">
                  <MatchPreview match={match} text={previewText || text} />
                  <figure className="space-y-1 border-t border-slate-200 pt-2">
                    <figcaption className="text-xs font-medium text-slate-600">Reference image</figcaption>
                    <NextImage unoptimized src={results.reference.url} width={results.reference.width} height={results.reference.height}
                      alt="Cropped text used for matching" className="block h-auto max-h-24 w-auto max-w-full rounded-sm object-contain object-left" />
                  </figure>
                </div>
                {match.href && <a className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[#365b75] hover:underline"
                  href={match.href} target="_blank" rel="noreferrer"
                  aria-label={`Get ${match.name}`}>Get font <ExternalLink size={14} aria-hidden="true" /></a>}
              </li>
            ))}
          </ul>}
          {visibleMatches.length > limit && <button type="button" className={secondary} onClick={() => setLimit(current => current + 12)}>Show more matches</button>}
        </div>
      )}
    </section>
  )
}
