// "Studio shot": turn a casual photo of a garment into an e-commerce style product image.
// Everything runs on the device and nothing is generated:
//   1. background removal (segmentation model, @imgly/background-removal, runs in the browser)
//   2. lighting correction with plain image maths (white balance, exposure, levels, gentle contrast, vibrance)
//   3. compose: centred on a clean 4:5 studio backdrop with a soft drop shadow
// This file has no DOM dependencies, so it runs inside a Web Worker (see studio.worker.js)
// and the app stays responsive while photos are processed.

const OUT_W = 1200
const OUT_H = 1500
const WORK_MAX = 1280 // processing resolution (keeps phones fast)

export class StudioSkip extends Error { name = 'StudioSkip' }
/** The photo is already a clean product shot: nothing to remove, nothing to fix. */
export class AlreadyClean extends StudioSkip { name = 'AlreadyClean' }

/** Fraction of the outer ring of pixels (5% of the short side) that are transparent. */
function borderStats(data, w, h, visit) {
  const ring = Math.max(2, Math.round(Math.min(w, h) * 0.05))
  let n = 0, transparent = 0
  for (let y = 0; y < h; y++) {
    const edgeRow = y < ring || y >= h - ring
    for (let x = 0; x < w; x++) {
      if (!edgeRow && x >= ring && x < w - ring) { x = w - ring - 1; continue }
      const o = (y * w + x) * 4
      n++
      if (data[o + 3] < 16) transparent++
      else visit?.(data[o], data[o + 1], data[o + 2])
    }
  }
  return { n, transparent, ring }
}

/**
 * Quick look (on a ~200px copy, a few milliseconds) at whether a photo needs the studio treatment at all.
 *   'clean'   already a product shot: plain, light, evenly lit, neutral background around a visible piece
 *   'cutout'  background already removed (transparent PNG): only needs placing on the backdrop
 *   'process' everything else
 */
export async function assessPhoto(file) {
  let bmp
  try { bmp = await toBitmap(file) } catch { return 'process' }
  const s = Math.min(1, 200 / Math.max(bmp.width, bmp.height))
  const w = Math.max(16, Math.round(bmp.width * s)), h = Math.max(16, Math.round(bmp.height * s))
  const c = canvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  const d = ctx.getImageData(0, 0, w, h).data

  const ls = []
  let sumL = 0, sumC = 0
  const { n, transparent, ring } = borderStats(d, w, h, (r, g, b) => {
    const l = lum(r, g, b)
    ls.push(l); sumL += l; sumC += Math.max(r, g, b) - Math.min(r, g, b)
  })
  if (transparent / n > 0.6) return 'cutout'
  if (ls.length < n * 0.9) return 'process'

  const mean = sumL / ls.length
  const chroma = sumC / ls.length
  let varSum = 0, near = 0
  for (const l of ls) { varSum += (l - mean) ** 2; if (Math.abs(l - mean) <= 16) near++ }
  const std = Math.sqrt(varSum / ls.length)
  const plainLight = mean >= 215 && std <= 9 && chroma <= 12 && near / ls.length >= 0.93
  if (!plainLight) return 'process'

  // There has to be a piece standing out from that background (not a blank or washed-out photo).
  let stand = 0, inner = 0
  for (let y = ring; y < h - ring; y++) {
    for (let x = ring; x < w - ring; x++) {
      const o = (y * w + x) * 4
      inner++
      const r = d[o], g = d[o + 1], b = d[o + 2]
      if (Math.abs(lum(r, g, b) - mean) > 28 || Math.max(r, g, b) - Math.min(r, g, b) > 30) stand++
    }
  }
  return stand / Math.max(inner, 1) >= 0.04 ? 'clean' : 'process'
}

let libPromise = null
const loadLib = () => (libPromise ??= import('@imgly/background-removal'))

function bgConfig(onProgress, small) {
  return {
    // The small quantized model (~40 MB) on phones, the default (~80 MB) on computers.
    model: small ? 'isnet_quint8' : 'isnet_fp16',
    device: 'cpu',
    output: { format: 'image/png', type: 'foreground' },
    progress: (key, current, total) => {
      if (onProgress && total && /fetch/i.test(key)) onProgress(Math.min(1, current / total))
    },
  }
}

async function toBitmap(blob) {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }) } catch { /* fallback */ }
  if (typeof document === 'undefined') return await createImageBitmap(blob)
  const url = URL.createObjectURL(blob)
  try { const img = new Image(); img.src = url; await img.decode(); return img } finally { URL.revokeObjectURL(url) }
}

function canvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return c
}

function toBlob(c, type, quality) {
  if (c.convertToBlob) return c.convertToBlob({ type, quality })
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not render image'))), type, quality))
}

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b

function percentile(hist, total, p) {
  const target = total * p
  let acc = 0
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i }
  return 255
}

/**
 * Work out the lighting fix from the original photo and the cutout mask.
 * The removed background tells us about the room's light: its colour cast and how dim it was.
 */
function lightingLUT(orig, alpha) {
  const n = alpha.length
  let bR = 0, bG = 0, bB = 0, bN = 0
  const fgHist = new Uint32Array(256)
  let fN = 0
  for (let i = 0; i < n; i++) {
    const a = alpha[i], o = i * 4
    const r = orig[o], g = orig[o + 1], b = orig[o + 2]
    if (a < 16) {
      const l = lum(r, g, b)
      if (l > 12 && l < 248) { bR += r; bG += g; bB += b; bN++ } // skip clipped pixels
    } else if (a > 200) {
      fgHist[Math.round(lum(r, g, b))]++; fN++
    }
  }

  // 1. White balance from the background (clothing colours themselves are never used as a reference).
  let gains = [1, 1, 1]
  let bgL = null
  if (bN > n * 0.02) {
    const m = [bR / bN, bG / bN, bB / bN]
    const gray = (m[0] + m[1] + m[2]) / 3
    gains = m.map((v) => {
      const g = 1 + (gray / Math.max(v, 1) - 1) * 0.6 // correct 60% of the cast: keeps it natural
      return Math.min(1.2, Math.max(0.85, g))
    })
    bgL = lum(m[0] * gains[0], m[1] * gains[1], m[2] * gains[2])
  }

  // 2. Exposure: a dim room (dark background) means the whole shot was under-lit.
  const p50 = percentile(fgHist, fN, 0.5)
  const p995 = percentile(fgHist, fN, 0.995)
  const p005 = percentile(fgHist, fN, 0.005)
  let exp = bgL != null ? (0.8 * 255) / Math.max(bgL, 1) : 150 / Math.max(p50, 1)
  exp = Math.min(1.45, Math.max(1, exp))
  exp = Math.max(1, Math.min(exp, 250 / Math.max(p995, 1))) // never blow out the brightest fabric

  // 3. Levels: set a gentle black point so the piece doesn't look washed out.
  const bp = Math.min(p005 * exp, 18)
  const scale = 255 / (255 - bp)

  // 4. Gentle S-curve for a bit of studio "pop".
  const curve = (x) => x - 0.35 * x * (1 - x) * (1 - 2 * x)

  return gains.map((g) => {
    const lut = new Uint8ClampedArray(256)
    for (let v = 0; v < 256; v++) {
      const lv = Math.max(0, v * g * exp - bp) * scale
      lut[v] = Math.round(curve(Math.min(1, lv / 255)) * 255)
    }
    return lut
  })
}

/** Photo (File/Blob) → studio product shot (JPEG Blob, 1200×1500). Throws StudioSkip if no garment was found. */
export async function studioShotCore(file, { onProgress, backdrop = 'white', small = false } = {}) {
  // Work at a moderate resolution, orientation fixed.
  const bmp = await toBitmap(file)
  const s = Math.min(1, WORK_MAX / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s)
  const work = canvas(w, h)
  const wctx = work.getContext('2d', { willReadFrequently: true })
  wctx.drawImage(bmp, 0, 0, w, h)
  bmp.close?.()
  const orig = wctx.getImageData(0, 0, w, h)
  const cut = canvas(w, h)
  const cctx = cut.getContext('2d', { willReadFrequently: true })

  // 1. Background removal, unless the photo is already a cutout (transparent background):
  //    then its own transparency is the mask and its colours are left exactly as they are.
  const { n: ringN, transparent } = borderStats(orig.data, w, h)
  const preCut = transparent / ringN > 0.6
  if (preCut) {
    cctx.putImageData(orig, 0, 0)
  } else {
    const workBlob = await toBlob(work, 'image/png')
    const lib = await loadLib()
    const cutBlob = await lib.removeBackground(workBlob, bgConfig(onProgress, small))
    const cutBmp = await toBitmap(cutBlob)
    cctx.drawImage(cutBmp, 0, 0, w, h)
    cutBmp.close?.()
  }
  const cutData = cctx.getImageData(0, 0, w, h)
  const px = cutData.data

  // Mask + bounding box of the garment.
  const alpha = new Uint8Array(w * h)
  let minX = w, minY = h, maxX = -1, maxY = -1, covered = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const a = px[i * 4 + 3]
      alpha[i] = a
      if (a > 24) {
        covered++
        if (x < minX) minX = x; if (x > maxX) maxX = x
        if (y < minY) minY = y; if (y > maxY) maxY = y
      }
    }
  }
  const frac = covered / (w * h)
  if (maxX < 0 || frac < 0.02) throw new StudioSkip('No clothing found to cut out')
  if (frac > 0.97) throw new StudioSkip('Could not separate the piece from the background')

  // 2. Lighting correction on the garment pixels; slightly firm up soft edges to avoid halos.
  //    (Skipped for ready-made cutouts: they have no background to judge the light by and are usually edited already.)
  const [lr, lg, lb] = lightingLUT(orig.data, alpha)
  for (let i = 0; !preCut && i < alpha.length; i++) {
    const o = i * 4
    const a = alpha[i]
    if (a === 0) continue
    let r = lr[orig.data[o]], g = lg[orig.data[o + 1]], b = lb[orig.data[o + 2]]
    // Vibrance: lift muted colours a little, leave saturated ones alone.
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    const sat = mx === 0 ? 0 : (mx - mn) / mx
    const boost = 0.08 * (1 - sat)
    const avg = (r + g + b) / 3
    r += (r - avg) * boost; g += (g - avg) * boost; b += (b - avg) * boost
    px[o] = r; px[o + 1] = g; px[o + 2] = b
    const t = Math.min(1, Math.max(0, (a - 20) / 215)) // smoothstep 20..235
    px[o + 3] = Math.round(t * t * (3 - 2 * t) * 255)
  }
  cctx.putImageData(cutData, 0, 0)

  // 3. Compose on the studio backdrop.
  const out = canvas(OUT_W, OUT_H)
  const ctx = out.getContext('2d')
  if (backdrop === 'studio') {
    const grad = ctx.createRadialGradient(OUT_W / 2, OUT_H * 0.42, OUT_W * 0.1, OUT_W / 2, OUT_H * 0.5, OUT_H * 0.75)
    grad.addColorStop(0, '#fbfbf9'); grad.addColorStop(1, '#e9e8e4')
    ctx.fillStyle = grad
  } else {
    ctx.fillStyle = '#ffffff'
  }
  ctx.fillRect(0, 0, OUT_W, OUT_H)

  const bw = maxX - minX + 1, bh = maxY - minY + 1
  const fit = Math.min((OUT_W * 0.8) / bw, (OUT_H * 0.82) / bh, 3)
  const dw = bw * fit, dh = bh * fit
  const dx = (OUT_W - dw) / 2
  const dy = OUT_H * 0.48 - dh / 2
  ctx.imageSmoothingQuality = 'high'
  ctx.shadowColor = 'rgba(30, 26, 20, 0.16)'
  ctx.shadowBlur = 42
  ctx.shadowOffsetY = 18
  ctx.drawImage(cut, minX, minY, bw, bh, dx, dy, dw, dh)

  return await toBlob(out, 'image/jpeg', 0.9)
}
