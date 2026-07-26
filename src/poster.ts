// Filmplakat -> kleine Graustufen-Truecolor-PNGs fuer die Brille.
//
// Erkenntnisse (auf Hardware verifiziert):
// - Die Firmware DEKODIERT ein normales Truecolor-PNG (canvas.toBlob) und macht
//   daraus gray4 - genau wie das offizielle Even-image-Template (288x144, ~1KB).
//   KEIN Index-PNG (fuehrte zu sendFailed), KEINE Roh-Pixel.
// - Der BLE-Transfer hat ein Byte-Limit: ~1 KB (offizielles Sample) geht, 17 KB
//   -> sendFailed. Der Grenzwert ist nicht dokumentiert, daher erzeugen wir
//   MEHRERE Kandidaten (gross -> klein) und der Aufrufer sendet den groessten,
//   der durchgeht (Selbst-Kalibrierung auf das Geraet).
// - Klein bleibt das PNG durch Posterisierung auf wenige Graustufen OHNE Dither
//   (Dither = hohe Entropie = grosses PNG und sah wie Rauschen aus). Grosse,
//   gleichfarbige Flaechen komprimieren gut.
// - WICHTIG: als PNG NICHT canvas.toBlob (liefert RGBA/colorType 6 -> die
//   Firmware dekodiert das nicht -> Rauschen), sondern selbst als colorType-2-
//   RGB (siehe png.ts) - so wie das offizielle Even-Sample.
//
// Geladen wird die CORS-faehige Proxy-URL (film.posterProxyUrl).

import { grayToRgbPng } from './png'

export interface PosterFrame {
  data: Uint8Array
  width: number
  height: number
  note: string // "64x96/3718B" - fuer Statuszeile/Diagnose
}

export type PosterResult =
  | { ok: true; frames: PosterFrame[] } // groesster zuerst
  | { ok: false; reason: string }

// Kandidatengroessen (Portraet 2:3), gross -> klein. Der groesste, der ueber
// BLE durchgeht, wird genommen. Posterisierung auf 8 Graustufen.
const SIZES: Array<[number, number]> = [
  [80, 120],
  [64, 96],
  [48, 72],
  [40, 60],
]
const LEVELS = 8

async function fetchBytes(url: string, timeoutMs: number): Promise<Uint8Array> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return new Uint8Array(await res.arrayBuffer())
  } finally {
    clearTimeout(timer)
  }
}

function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b
}

function contrast(v: number, f: number): number {
  return Math.max(0, Math.min(255, (v - 128) * f + 128))
}

/** Plakat auf w x h einpassen, in Graustufen posterisieren, als RGB-PNG. */
async function encode(
  bmp: ImageBitmap,
  w: number,
  h: number,
  levels: number,
  cf: number,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('kein 2d-Context')

  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  const scale = Math.min(w / bmp.width, h / bmp.height)
  const dw = Math.max(1, Math.round(bmp.width * scale))
  const dh = Math.max(1, Math.round(bmp.height * scale))
  ctx.drawImage(bmp, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh)

  // Canvas nur zum Skalieren; Graustufen (1 Byte/Pixel) selbst extrahieren und
  // ueber png.ts als colorType-2-RGB kodieren (KEIN toBlob -> kein Alpha).
  const px = ctx.getImageData(0, 0, w, h).data
  const gray = new Uint8Array(w * h)
  const step = levels > 1 ? 255 / (levels - 1) : 255
  for (let i = 0, p = 0; i < px.length; i += 4, p++) {
    let v = contrast(luma(px[i], px[i + 1], px[i + 2]), cf)
    v = Math.round(Math.round(v / step) * step) // posterisieren, kein Dither
    gray[p] = Math.max(0, Math.min(255, v))
  }
  return grayToRgbPng(gray, w, h)
}

/**
 * Plakat laden und mehrere Groessen-Kandidaten (gross -> klein) als
 * Graustufen-PNG liefern. `{ ok:false, reason }` nur wenn fetch/Decode
 * scheitert (u. a. CORS) - dann bleibt die Detailseite ohne Bild.
 */
/**
 * DIAGNOSE: liefert das offizielle Even-Sample (public/sample.png, gruener
 * Verlauf, bekannt funktionierend) als einzelnen Frame - um zu testen, ob die
 * Firmware ueberhaupt PNG dekodiert. 200x100-Container wie im offiziellen
 * image-Template (das 288x144-Sample wird vom Host skaliert).
 */
export async function loadSample(): Promise<PosterResult> {
  try {
    const res = await fetch('/sample.png')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = new Uint8Array(await res.arrayBuffer())
    // 200x100-Container wie im offiziellen Template (Host skaliert das
    // 288x144-Sample selbst) - identisch zum Splash-Test, damit der einzige
    // Unterschied createStartUp vs. rebuild ist.
    return { ok: true, frames: [{ data, width: 200, height: 100, note: `SAMPLE/${data.length}B` }] }
  } catch (e) {
    return { ok: false, reason: `sample ${e instanceof Error ? e.message : String(e)}` }
  }
}

export async function loadPoster(
  url: string,
  opts: { contrast?: number; timeoutMs?: number } = {},
): Promise<PosterResult> {
  const cf = opts.contrast ?? 1.2
  const timeoutMs = opts.timeoutMs ?? 8000
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return { ok: false, reason: 'kein Canvas' }
  }
  let bytes: Uint8Array
  try {
    bytes = await fetchBytes(url, timeoutMs)
  } catch (e) {
    return { ok: false, reason: `fetch ${e instanceof Error ? e.message : String(e)}` }
  }
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
  } catch (e) {
    return { ok: false, reason: `decode ${e instanceof Error ? e.message : String(e)}` }
  }
  const frames: PosterFrame[] = []
  for (const [w, h] of SIZES) {
    try {
      const data = await encode(bmp, w, h, LEVELS, cf)
      frames.push({ data, width: w, height: h, note: `${w}x${h}/${data.length}B` })
    } catch {
      // diese Groesse ueberspringen
    }
  }
  bmp.close?.()
  if (!frames.length) return { ok: false, reason: 'encode' }
  return { ok: true, frames }
}
