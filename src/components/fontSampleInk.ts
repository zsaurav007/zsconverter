export type SampleInk = { values: Uint8Array; width: number; height: number; threshold: number }

export function cleanFontInk({ values, width, height, threshold }: SampleInk) {
  const seen = new Uint8Array(values.length)
  const pixels = new Int32Array(values.length)
  const components: { start: number; end: number; left: number; right: number; top: number; bottom: number }[] = []
  let end = 0
  for (let first = 0; first < values.length; first++) {
    if (seen[first] || values[first] < threshold) continue
    const start = end
    let top = Math.floor(first / width), bottom = top, left = first % width, right = left
    seen[first] = 1
    pixels[end++] = first
    for (let index = start; index < end; index++) {
      const pixel = pixels[index], x = pixel % width, y = Math.floor(pixel / width)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      left = Math.min(left, x)
      right = Math.max(right, x)
      for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
        for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
          const next = row * width + col
          if (seen[next] || values[next] < threshold) continue
          seen[next] = 1
          pixels[end++] = next
        }
      }
    }
    components.push({ start, end, left, right, top, bottom })
  }

  // Use the ink-weighted height of the connected strokes so a stray pixel or an
  // accent mark cannot set the scale for the entire line.
  const heights = new Uint32Array(height + 1)
  for (const part of components) heights[part.bottom - part.top + 1] += part.end - part.start
  let typicalHeight = 1, area = 0
  for (; typicalHeight < height; typicalHeight++) {
    area += heights[typicalHeight]
    if (area >= end / 2) break
  }
  if (typicalHeight < 5) return
  const minimumArea = Math.max(5, Math.min(32, Math.round(typicalHeight ** 2 * 0.004)))
  const nearStrokeTop = new Uint16Array(width).fill(height)
  const nearStrokeBottom = new Int16Array(width).fill(-1)
  const sidePadding = Math.max(1, Math.round(typicalHeight * 0.1))
  const verticalPadding = Math.max(1, Math.round(typicalHeight * 0.26))
  const solidStrokeArea = Math.max(6, minimumArea * 2)
  let hasSolidStroke = false
  for (const { start, end, left, right, top, bottom } of components) {
    if (end - start < solidStrokeArea || bottom - top < 3) continue
    hasSolidStroke = true
    for (let x = Math.max(0, left - sidePadding); x <= Math.min(width - 1, right + sidePadding); x++) {
      nearStrokeTop[x] = Math.min(nearStrokeTop[x], top)
      nearStrokeBottom[x] = Math.max(nearStrokeBottom[x], bottom)
    }
  }
  if (!hasSolidStroke) return

  for (const { start, end, left, right, top, bottom } of components) {
    if (end - start >= minimumArea) continue
    // Small dots and accents are part of the type when they sit near a letter.
    let nearStroke = false
    for (let x = left; x <= right && !nearStroke; x++) {
      nearStroke = nearStrokeBottom[x] >= 0 && bottom + verticalPadding >= nearStrokeTop[x] && top - verticalPadding <= nearStrokeBottom[x]
    }
    if (!nearStroke) for (let index = start; index < end; index++) values[pixels[index]] = 0
  }
}

export function straightenFontInk(ink: SampleInk): SampleInk {
  const { values, width, height, threshold } = ink
  let left = width, right = -1, top = height, bottom = -1
  const points: number[] = []
  for (let index = 0; index < values.length; index++) {
    if (values[index] < threshold) continue
    const x = index % width, y = Math.floor(index / width)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    points.push(index)
  }
  if (points.length < 100 || right - left < 2.6 * (bottom - top) || bottom - top < 8) return ink

  const center = (left + right) / 2
  const stride = Math.max(1, Math.ceil(points.length / 28000))
  const maxPadding = Math.ceil(width * 0.09) + 2
  const projection = new Float64Array(height + 2 * maxPadding)
  const score = (degrees: number) => {
    const slope = Math.tan(degrees * Math.PI / 180)
    projection.fill(0)
    for (let i = 0; i < points.length; i += stride) {
      const pixel = points[i]
      const row = Math.floor(pixel / width) + maxPadding - (pixel % width - center) * slope
      const y = Math.floor(row), fraction = row - y
      projection[y] += 1 - fraction
      projection[y + 1] += fraction
    }
    let energy = 0
    for (let y = 1; y < projection.length - 1; y++) energy += (projection[y + 1] - projection[y - 1]) ** 2
    return energy
  }

  const initial = score(0)
  let bestAngle = 0, bestScore = initial
  const consider = (angle: number) => {
    const energy = score(angle)
    if (energy > bestScore) {
      bestScore = energy
      bestAngle = angle
    }
  }
  for (let degrees = -5; degrees <= 5; degrees += 0.5) if (degrees) consider(degrees)
  const coarse = bestAngle
  for (const offset of [-0.3, -0.15, 0.15, 0.3]) consider(coarse + offset)
  if (Math.abs(bestAngle) < 0.35 || bestScore < initial * 1.09) return ink

  // A vertical shear keeps character-review coordinates aligned with the crop.
  const slope = Math.tan(bestAngle * Math.PI / 180)
  const padding = Math.ceil(Math.max(center, width - center) * Math.abs(slope))
  const straight = new Uint8Array(width * (height + 2 * padding))
  for (let x = left; x <= right; x++) {
    const offset = padding - (x - center) * slope
    const y0 = Math.floor(offset), fraction = offset - y0
    for (let y = top; y <= bottom + 1; y++) {
      const first = values[y * width + x] ?? 0
      const previous = y > 0 ? values[(y - 1) * width + x] : 0
      straight[(y + y0) * width + x] = Math.round(first * (1 - fraction) + previous * fraction)
    }
  }
  return { ...ink, values: straight, height: height + 2 * padding }
}
