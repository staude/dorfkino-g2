// Filmplakat -> 16-Farben-4-Bit-Index-PNG fuer die Brille.
//
// WICHTIG (auf echter Hardware verifiziert, vgl. even-toolkit / even-app-one):
// updateImageRawData erwartet zwar PNG-Bytes, aber die Firmware dekodiert nur
// ein **16-Farben-4-Bit-Index-PNG** (Palette). Ein normales Truecolor/RGBA-PNG
// aus canvas.toBlob() kann sie NICHT dekodieren -> es erscheint nur Rauschen
// (fuer jedes Bild aehnlich, weil man die PNG-Struktur roh sieht). Wir erzeugen
// das Index-PNG daher mit UPNG.encode([rgba], w, h, 16) - genau das Format, das
// das hardware-erprobte even-toolkit sendet.
//
// Pipeline in der WebView: Plakat dekodieren -> auf Container-Groesse einpassen
// (contain, Rest schwarz) -> Graustufen + Kontrast + Floyd-Steinberg auf 16
// Stufen (grau = idx*17) -> UPNG als 16-Farben-Index-PNG. Geladen wird die
// CORS-faehige Proxy-URL (film.posterProxyUrl); das /storage-Plakat hat kein CORS.

import UPNG from 'upng-js'

export type PosterResult =
  | { ok: true; data: Uint8Array; width: number; height: number; note: string }
  | { ok: false; reason: string }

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

/**
 * Plakat-Bytes -> auf w x h eingepasstes, gedithertes 16-Farben-Index-PNG.
 * Wirft bei Canvas-/Encode-Fehlern (der Aufrufer meldet das als Status).
 */
async function toIndexedPng(
  bytes: Uint8Array,
  w: number,
  h: number,
  cf: number,
): Promise<Uint8Array> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    throw new Error('kein Canvas')
  }
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart]))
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
  bmp.close?.()

  const img = ctx.getImageData(0, 0, w, h)
  const px = img.data

  // Graustufe + Kontrast -> float-Puffer.
  const gray = new Float32Array(w * h)
  for (let i = 0, p = 0; i < px.length; i += 4, p++) {
    gray[p] = contrast(luma(px[i], px[i + 1], px[i + 2]), cf)
  }
  // Floyd-Steinberg auf 16 Stufen (0..15 -> grau = idx*17).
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
  // Zurueck als neutrales Grau (R=G=B, A=255) in den RGBA-Puffer.
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(gray[p])))
    px[i] = px[i + 1] = px[i + 2] = v
    px[i + 3] = 255
  }

  // 16-Farben-4-Bit-Index-PNG (Hardware-Format). cnum=16 erzwingt die Palette;
  // da die Daten exakt 16 Graustufen sind, bleibt die Quantisierung verlustfrei.
  const out = UPNG.encode([img.data.buffer], w, h, 16)
  const u8 = new Uint8Array(out)
  if (u8.length === 0) throw new Error('UPNG leer')
  return u8
}

/**
 * Plakat laden und als 16-Farben-Index-PNG fuer updateImageRawData liefern.
 * `{ ok:false, reason }` wenn fetch (u. a. CORS) oder das Encoding scheitert -
 * dann bleibt die Detailseite ohne Bild (besser als Rauschen).
 */
export async function loadPoster(
  url: string,
  w = 64,
  h = 100,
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
  try {
    const data = await toIndexedPng(bytes, w, h, cf)
    return { ok: true, data, width: w, height: h, note: 'idx4' }
  } catch (e) {
    return { ok: false, reason: `enc ${e instanceof Error ? e.message : String(e)}` }
  }
}
