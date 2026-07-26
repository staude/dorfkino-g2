// Minimaler PNG-Encoder -> 8-Bit-Truecolor-RGB (colorType 2), OHNE Alpha.
//
// Warum eigenes Encoding: canvas.toBlob('image/png') liefert IMMER RGBA
// (colorType 6, mit Alpha). Der PNG-Dekoder der Even-Firmware kann das NICHT
// (auf der Brille -> Rauschen), dekodiert aber colorType-2-RGB (so ist auch
// das offizielle Even-image-Sample kodiert: 288x144, colorType 2). Im
// Simulator faellt das nicht auf (der dekodiert RGBA problemlos).
//
// Wir bekommen Graustufen-Pixel (1 Byte/Pixel) und schreiben sie als R=G=B in
// ein colorType-2-PNG. Deflate via pako (zuverlaessig in jeder WebView, auch
// aelteren iOS-WKWebViews, wo CompressionStream fehlen kann).

import { deflate } from 'pako'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)])
  const body = new Uint8Array(typeBytes.length + data.length)
  body.set(typeBytes, 0)
  body.set(data, typeBytes.length)
  const out = new Uint8Array(4 + body.length + 4)
  out.set(u32(data.length), 0)
  out.set(body, 4)
  out.set(u32(crc32(body)), 4 + body.length)
  return out
}

/** Graustufen-Pixel (1 Byte/Pixel, row-major) -> colorType-2-RGB-PNG-Bytes. */
export function grayToRgbPng(gray: Uint8Array, w: number, h: number): Uint8Array {
  // Gefilterte Rohdaten: pro Zeile ein Filter-Byte (0 = None) + RGB-Tripel.
  const stride = w * 3
  const raw = new Uint8Array(h * (1 + stride))
  let o = 0
  for (let y = 0; y < h; y++) {
    raw[o++] = 0 // Filter: None
    const base = y * w
    for (let x = 0; x < w; x++) {
      const g = gray[base + x]
      raw[o++] = g
      raw[o++] = g
      raw[o++] = g
    }
  }
  const idatData = deflate(raw) // zlib (RFC 1950), passt in PNG-IDAT

  const ihdr = new Uint8Array(13)
  ihdr.set(u32(w), 0)
  ihdr.set(u32(h), 4)
  ihdr[8] = 8 // Bit-Tiefe
  ihdr[9] = 2 // colorType 2 = Truecolor RGB (kein Alpha)
  ihdr[10] = 0 // Kompression
  ihdr[11] = 0 // Filter
  ihdr[12] = 0 // kein Interlace

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', idatData), chunk('IEND', new Uint8Array(0))]
  const total = parts.reduce((n, p) => n + p.length, 0)
  const png = new Uint8Array(total)
  let p = 0
  for (const part of parts) {
    png.set(part, p)
    p += part.length
  }
  return png
}
