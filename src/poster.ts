// Filmplakat -> 4-Bit-Graustufen fuer die Brille.
//
// Die G2 zeigt Bilder als 4-Bit-Graustufen (16 Stufen, Hardware rendert
// gruen) ueber einen ImageContainer (max. 288 x 144 px) plus
// bridge.updateImageRawData(). Der Host konvertiert gaengige Formate
// selbst nach "gray4"; Vorverarbeitung ist optional, verbessert bei Fotos
// (Plakate!) aber sichtbar das Ergebnis.
//
// Diese Pipeline laeuft komplett in der WebView:
//   fetch(Plakat) -> decode -> auf Container-Groesse skalieren (contain,
//   Rest schwarz=unbeleuchtet) -> Graustufen + Kontrast -> Floyd-Steinberg-
//   Dithering auf 16 Stufen -> als PNG (Container-Groesse) zuruueckgeben.
//
// Wir liefern PNG-Bytes statt roher Pixel: die Groesse passt dann exakt zum
// Container (sonst 'imageSizeInvalid'), und der Host uebernimmt das finale
// gray4-Packing formatunabhaengig. Die 16-Stufen-Quantisierung ist bereits
// drin, das Host-gray4 ist damit verlustfrei.
//
// WICHTIG - CORS: der Plakat-Host (planer.dorfkino-...) sendet KEINE
// Access-Control-Header. Ein Cross-Origin-fetch der Bytes wird daher in der
// WebView geblockt und diese Funktion liefert null (die App zeigt dann die
// Textseite ohne Bild). Sobald der Host fuer /storage/posters den Header
// "Access-Control-Allow-Origin: *" setzt (oder ein Proxy davor haengt),
// funktioniert die Pipeline ohne weitere Aenderung. Die Whitelist in
// app.json ist KEIN CORS-Bypass.

export interface PosterImage {
  data: number[] // PNG-Bytes (Container-Groesse), fuer updateImageRawData
  width: number
  height: number
}

/** Luminanz nach Rec. 601 (fuer Monochrom ausreichend und schnell). */
function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b
}

/** Kontrast um `f` (1 = neutral) um die Mitte 128 spreizen, geklemmt 0..255. */
function contrast(v: number, f: number): number {
  return Math.max(0, Math.min(255, (v - 128) * f + 128))
}

async function decode(url: string, timeoutMs: number): Promise<ImageBitmap> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    // fetch statt <img>: nur so bekommen wir lesbare Pixel (kein Canvas-Taint).
    // Scheitert bei fehlendem CORS-Header -> Aufrufer faengt das ab.
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    return await createImageBitmap(blob)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Plakat in ein `w` x `h` Graustufenbild wandeln. Portraet-Plakate werden
 * per "contain" eingepasst; freie Raender bleiben schwarz (unbeleuchtet).
 * Gibt null zurueck, wenn Laden/Decodieren scheitert (u. a. CORS).
 */
export async function loadPoster(
  url: string,
  w = 96,
  h = 144,
  opts: { contrast?: number; timeoutMs?: number } = {},
): Promise<PosterImage | null> {
  const cf = opts.contrast ?? 1.25
  const timeoutMs = opts.timeoutMs ?? 8000
  try {
    const bmp = await decode(url, timeoutMs)

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    // Hintergrund schwarz (= unbeleuchtet auf der Brille), dann Plakat contain.
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, h)
    const scale = Math.min(w / bmp.width, h / bmp.height)
    const dw = Math.max(1, Math.round(bmp.width * scale))
    const dh = Math.max(1, Math.round(bmp.height * scale))
    const dx = Math.floor((w - dw) / 2)
    const dy = Math.floor((h - dh) / 2)
    ctx.drawImage(bmp, dx, dy, dw, dh)
    bmp.close?.()

    const img = ctx.getImageData(0, 0, w, h)
    const px = img.data

    // 1) Graustufe + Kontrast in einen float-Puffer.
    const gray = new Float32Array(w * h)
    for (let i = 0, p = 0; i < px.length; i += 4, p++) {
      gray[p] = contrast(luma(px[i], px[i + 1], px[i + 2]), cf)
    }

    // 2) Floyd-Steinberg-Dithering auf 16 Stufen (0..15 -> 0..255 in 17er-Schritten).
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

    // 3) Zurueck ins ImageData als neutrales Grau (RGB gleich).
    for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
      const v = Math.max(0, Math.min(255, Math.round(gray[p])))
      px[i] = px[i + 1] = px[i + 2] = v
      px[i + 3] = 255
    }
    ctx.putImageData(img, 0, 0)

    // 4) Als PNG serialisieren (Container-Groesse, verlustfrei quantisiert).
    const bytes = await canvasToPngBytes(canvas)
    if (!bytes) return null
    return { data: Array.from(bytes), width: w, height: h }
  } catch {
    return null // CORS, Netz, Decode - Aufrufer faellt auf Text-only zurueck
  }
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) return resolve(null)
      blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf))).catch(() => resolve(null))
    }, 'image/png')
  })
}
