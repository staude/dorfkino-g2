// Filmplakat -> Bytes fuer die Brille.
//
// Die G2 zeigt Bilder als 4-Bit-Graustufen (16 Stufen, Hardware rendert gruen)
// ueber einen ImageContainer (max. 288 x 144 px) plus updateImageRawData().
// Wichtig (auf echter Hardware verifiziert am offiziellen image-Template):
// updateImageRawData erwartet **kodierte Bildbytes** (PNG/JPEG) als
// Uint8Array/number[]; der Host dekodiert, skaliert auf die Container-Groesse
// und macht das finale gray4. Roh-Pixel sind NICHT noetig.
//
// Zwei Wege, in dieser Reihenfolge:
//   1. Vorverarbeitung in der WebView: Plakat dekodieren, auf Container-Groesse
//      einpassen, Graustufen + Kontrast + Floyd-Steinberg-Dithering auf 16
//      Stufen, als kleines PNG (exakt Container-Groesse -> wenig BLE, kein
//      imageSizeInvalid). Bestes Ergebnis, aber Canvas-Schritte koennen in
//      manchen WebViews (iOS WKWebView) fehlschlagen.
//   2. Fallback: die unveraenderten Plakat-Bytes durchreichen; der Host macht
//      Skalierung + gray4 selbst. Robust, wenn (1) scheitert.
//
// Geladen wird immer die CORS-faehige Proxy-URL (film.posterProxyUrl); das
// statische /storage-Plakat hat keine CORS-Header (siehe dorfkino.ts).

export type PosterResult =
  | { ok: true; data: Uint8Array; width: number; height: number; note: string }
  | { ok: false; reason: string }

async function fetchBytes(url: string, timeoutMs: number): Promise<Uint8Array> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = await res.arrayBuffer()
    return new Uint8Array(buf)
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

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) return resolve(null)
      blob
        .arrayBuffer()
        .then((buf) => resolve(new Uint8Array(buf)))
        .catch(() => resolve(null))
    }, 'image/png')
  })
}

/**
 * Weg 1: Plakat-Bytes -> auf w x h eingepasstes, gedithertes PNG. Gibt null
 * zurueck, wenn ein Canvas-Schritt fehlschlaegt (dann Fallback auf Roh-Bytes).
 */
async function ditherToPng(
  bytes: Uint8Array,
  w: number,
  h: number,
  cf: number,
): Promise<Uint8Array | null> {
  try {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
      return null
    }
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, h)
    const scale = Math.min(w / bmp.width, h / bmp.height)
    const dw = Math.max(1, Math.round(bmp.width * scale))
    const dh = Math.max(1, Math.round(bmp.height * scale))
    ctx.drawImage(bmp, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh)
    bmp.close?.()

    const img = ctx.getImageData(0, 0, w, h)
    const px = img.data
    const gray = new Float32Array(w * h)
    for (let i = 0, p = 0; i < px.length; i += 4, p++) {
      gray[p] = contrast(luma(px[i], px[i + 1], px[i + 2]), cf)
    }
    // Floyd-Steinberg auf 16 Stufen (0..15 -> 0..255 in 17er-Schritten).
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x
        const old = gray[p]
        const level = Math.max(0, Math.min(15, Math.round((old / 255) * 15)))
        const neu = level * 17
        gray[p] = neu
        const err = old - neu
        if (x + 1 < w) gray[p + 1] += (err * 7) / 16
        if (y + 1 < h) {
          if (x > 0) gray[p + w - 1] += (err * 3) / 16
          gray[p + w] += (err * 5) / 16
          if (x + 1 < w) gray[p + w + 1] += (err * 1) / 16
        }
      }
    }
    for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
      const v = Math.max(0, Math.min(255, Math.round(gray[p])))
      px[i] = px[i + 1] = px[i + 2] = v
      px[i + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    return await canvasToPngBytes(canvas)
  } catch {
    return null
  }
}

/**
 * Plakat laden und als Bytes fuer updateImageRawData liefern. Erst Weg 1
 * (gedithertes PNG in Container-Groesse), bei Canvas-Fehler Weg 2 (Roh-Bytes).
 * `note` sagt, welcher Weg genommen wurde ("gray4" | "raw"). Nur wenn schon der
 * fetch scheitert (u. a. CORS/Netz), kommt `{ ok:false, reason }`.
 */
export async function loadPoster(
  url: string,
  w = 96,
  h = 144,
  opts: { contrast?: number; timeoutMs?: number } = {},
): Promise<PosterResult> {
  const cf = opts.contrast ?? 1.25
  const timeoutMs = opts.timeoutMs ?? 8000
  let bytes: Uint8Array
  try {
    bytes = await fetchBytes(url, timeoutMs)
  } catch (e) {
    return { ok: false, reason: `fetch ${e instanceof Error ? e.message : String(e)}` }
  }
  const png = await ditherToPng(bytes, w, h, cf)
  if (png && png.length > 0) {
    return { ok: true, data: png, width: w, height: h, note: 'gray4' }
  }
  // Fallback: Roh-Bytes, Host skaliert + gray4 selbst.
  return { ok: true, data: bytes, width: w, height: h, note: 'raw' }
}
