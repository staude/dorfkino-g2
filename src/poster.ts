// Filmplakat -> kleines Graustufen-PNG fuer die Brille.
//
// Die Pipeline kopiert EXAKT weather-even-g2 (nickustinov) - die einzige App,
// die auf Franks Brille nachweislich Grafiken anzeigt:
//   Canvas zeichnen (schwarzer Grund + Motiv) -> canvas.toDataURL('image/png')
//   -> atob -> number[] -> updateImageRawData, SOFORT nach dem Rebuild,
//   ohne Delays/Retries. Bild-Container per rebuildPageContainer sind ok
//   (weather nutzt sogar 272x130).
//
// Gelernt (Hardware): Evens offizielles sample.png ist ein 16-Bit-PNG
// (bitDepth 16) und wird von manchen App-Versionen abgelehnt (sendFailed) -
// als Referenz unbrauchbar. Ein Kalibrier-Loop (mehrere Sends nacheinander)
// flutet BLE - eine Groesse, ein Send. Posterisierung (8 Stufen, kein Dither)
// haelt das PNG klein.
//
// Geladen wird die CORS-faehige Proxy-URL (film.posterProxyUrl).

export interface PosterFrame {
  data: number[]
  width: number
  height: number
  note: string // "66x100/1234B" - fuer Statuszeile/Diagnose
}

export type PosterResult =
  | { ok: true; frames: PosterFrame[] }
  | { ok: false; reason: string }

// BLE-Byte-Budget: 4133B (66x100/8 Stufen) ging auf der Hardware durch,
// 7388B (96x144/8) scheiterte. Statt Groessen zu raten, wird clientseitig
// (gratis) Groesse x Stufen durchprobiert, bis das PNG unters Budget passt -
// gesendet wird dann genau EINMAL. Fallback bleibt 66x100/8 (bewiesen).
const BYTE_BUDGET = 4000 // strikt unter dem bewiesenen Gutfall (4133B)
const SIZES: Array<[number, number]> = [
  [96, 144],
  [88, 132],
  [80, 120],
  [72, 108],
  [66, 100],
]
const LEVEL_STEPS = [8, 6, 4]
const FALLBACK: [number, number, number] = [66, 100, 8] // w, h, Stufen

/**
 * Canvas -> PNG-Bytes als number[], EXAKT wie weather-even-g2/g2/icons.ts
 * (canvasToBytes): toDataURL('image/png') -> atob -> number[].
 */
export function canvasToBytes(canvas: HTMLCanvasElement): number[] {
  const dataUrl = canvas.toDataURL('image/png')
  const binary = atob(dataUrl.split(',')[1])
  const bytes: number[] = []
  for (let i = 0; i < binary.length; i++) {
    bytes.push(binary.charCodeAt(i))
  }
  return bytes
}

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
 * Plakat laden, auf 66x100 einpassen (contain, Rest schwarz), Graustufen +
 * Kontrast + 8-Stufen-Posterisierung, als Canvas-PNG (number[]).
 * `{ ok:false, reason }` wenn fetch/Decode scheitert (u. a. CORS) - dann
 * bleibt die Detailseite ohne Bild.
 */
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
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart]))

    const encode = (w: number, h: number, levels: number): PosterFrame => {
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
      // Graustufen + Kontrast + Posterisierung in-place, dann Canvas-PNG.
      const img = ctx.getImageData(0, 0, w, h)
      const px = img.data
      const step = levels > 1 ? 255 / (levels - 1) : 255
      for (let i = 0; i < px.length; i += 4) {
        let v = contrast(luma(px[i], px[i + 1], px[i + 2]), cf)
        v = Math.round(Math.round(v / step) * step)
        px[i] = px[i + 1] = px[i + 2] = Math.max(0, Math.min(255, Math.round(v)))
        px[i + 3] = 255
      }
      ctx.putImageData(img, 0, 0)
      const data = canvasToBytes(canvas)
      return { data, width: w, height: h, note: `${w}x${h}/${data.length}B` }
    }

    // Groesste Kombination finden, die unters Byte-Budget passt (Reihenfolge:
    // erst Groesse halten und Stufen senken, dann kleinere Groesse).
    let chosen: PosterFrame | null = null
    outer: for (const [w, h] of SIZES) {
      for (const levels of LEVEL_STEPS) {
        const f = encode(w, h, levels)
        if (f.data.length <= BYTE_BUDGET) {
          chosen = f
          break outer
        }
      }
    }
    const [fw, fh, fl] = FALLBACK
    const fallback = encode(fw, fh, fl)
    bmp.close?.()
    if (!chosen) chosen = fallback
    const frames =
      chosen.width === fallback.width && chosen.height === fallback.height
        ? [chosen]
        : [chosen, fallback]
    return { ok: true, frames }
  } catch (e) {
    return { ok: false, reason: `enc ${e instanceof Error ? e.message : String(e)}` }
  }
}
