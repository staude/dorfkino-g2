// Formatierung fuer die Brille. Monochrom, ein Blick genuegt: kurze
// Zeilen, Datum als Trennzeile sobald sich der Tag aendert. Listen-Items
// max. 64 Zeichen (SDK-Grenze). Die G2-Schrift kann Umlaute/ss (auf Hardware
// geprueft) -> UI-Texte und Film-Daten mit Umlauten. Zeiten: `when` ist eine
// naive UTC-Epoche der deutschen Wanduhrzeit (siehe dorfkino.ts) -> hier immer
// mit getUTC* lesen, damit 15:00 auch als 15:00 erscheint.

import type { Screening } from './dorfkino'
import { weekdays } from './i18n'

/** Auf max. `max` Zeichen kuerzen (ohne Ellipsis-Glyph, firmware-sicher). */
export function clamp(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max)
}

const WEEKDAYS = weekdays()

function hhmm(dt: Date): string {
  const h = String(dt.getUTCHours()).padStart(2, '0')
  const m = String(dt.getUTCMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

/** Menue-Zeile der Spielstaetten-Auswahl: "Kino K7  (3)" */
export function venueLabel(label: string, count: number): string {
  return clamp(`${label}  (${count})`, 64)
}

/**
 * Eine Programm-Listenzeile mit Datum: "Fr 07.08. 15:00  Titel" bzw. mit
 * Spielstaetten-Kuerzel "Fr 07.08. 15:00 K7  Titel" (in der "Alle"-Ansicht).
 * Das Datum steht in jeder Zeile, weil die Firmware-Liste auf 20 Eintraege
 * begrenzt ist - separate Datums-Trennzeilen wuerden zu viele Plaetze kosten.
 */
export function programRowLabel(s: Screening, showVenue: boolean): string {
  const dt = Number.isFinite(s.when) ? new Date(s.when) : null
  const date = dt
    ? `${WEEKDAYS[dt.getUTCDay()]} ${String(dt.getUTCDate()).padStart(2, '0')}.${String(
        dt.getUTCMonth() + 1,
      ).padStart(2, '0')}.`
    : ''
  const t = dt ? hhmm(dt) : '--:--'
  const tag = showVenue && s.cinema ? ` ${s.cinema}` : ''
  return clamp(`${date} ${t}${tag}  ${s.film.title}`, 64)
}

/** Volles Datum fuer die Detailseite: "Fr 07.08.2026  15:00" */
function fullWhen(dt: Date): string {
  const wd = WEEKDAYS[dt.getUTCDay()]
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  return `${wd} ${dd}.${mm}.${dt.getUTCFullYear()}  ${hhmm(dt)}`
}

/** Zeile "2005 . 81 min . FSK 0 . Animation, Familie" (nur vorhandene Teile). */
function metaLine(s: Screening): string {
  const parts: string[] = []
  if (s.film.year) parts.push(String(s.film.year))
  if (s.film.duration) parts.push(`${s.film.duration} min`)
  if (s.film.fsk != null && s.film.fsk !== '') parts.push(`FSK ${s.film.fsk}`)
  if (s.film.genres.length) parts.push(s.film.genres.slice(0, 3).join(', '))
  return parts.join(' . ')
}

/**
 * Kopfseite der Detailansicht: Titel, Meta, Zeit, Ort - ganz ohne
 * Inhaltsangabe. Bewusst kurz, damit sie neben dem Plakat sicher in eine
 * Bildschirmseite passt (auf der Brille scrollt ein Text-Container nicht,
 * lange Inhalte muessen paginiert werden -> descriptionPages()).
 */
export function detailHeader(s: Screening): string {
  const where = s.isExternal && s.externalLocation ? s.externalLocation : s.cinemaLabel
  const dt = Number.isFinite(s.when) ? new Date(s.when) : null
  const lines: string[] = []
  lines.push(s.film.title)
  const meta = metaLine(s)
  if (meta) lines.push(meta)
  lines.push('')
  if (dt) lines.push(fullWhen(dt))
  if (where) lines.push(where)
  return lines.join('\n')
}

/**
 * Inhaltsangabe in Seiten a ~`perPage` Zeichen aufteilen, an Wortgrenzen.
 * Leere Beschreibung -> leeres Array (dann gibt es nur die Kopfseite).
 * Auf `maxPages` begrenzt, damit sehr lange Texte die Navigation nicht sprengen.
 */
export function descriptionPages(s: Screening, perPage = 360, maxPages = 6): string[] {
  const text = s.film.description.replace(/\s+/g, ' ').trim()
  if (!text) return []
  const words = text.split(' ')
  const pages: string[] = []
  let cur = ''
  for (const w of words) {
    if (cur.length + w.length + 1 > perPage && cur) {
      pages.push(cur)
      cur = ''
      if (pages.length >= maxPages) break
    }
    cur = cur ? `${cur} ${w}` : w
  }
  if (cur && pages.length < maxPages) pages.push(cur)
  return pages
}
