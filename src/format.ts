// Formatierung fuer die Brille. Monochrom, ein Blick genuegt: kurze
// Zeilen, Datum als Trennzeile sobald sich der Tag aendert. Listen-Items
// max. 64 Zeichen (SDK-Grenze). Die G2-Schrift kann Umlaute/ss (auf Hardware
// geprueft) -> UI-Texte und Film-Daten mit Umlauten. Zeiten: `when` ist eine
// naive UTC-Epoche der deutschen Wanduhrzeit (siehe dorfkino.ts) -> hier immer
// mit getUTC* lesen, damit 15:00 auch als 15:00 erscheint.

import type { Screening } from './dorfkino'
import { ALL_VENUES } from './dorfkino'

/** Auf max. `max` Zeichen kuerzen (ohne Ellipsis-Glyph, firmware-sicher). */
export function clamp(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max)
}

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

function hhmm(dt: Date): string {
  const h = String(dt.getUTCHours()).padStart(2, '0')
  const m = String(dt.getUTCMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

function localDateKey(dt: Date): string {
  return `${dt.getUTCFullYear()}-${dt.getUTCMonth()}-${dt.getUTCDate()}`
}

/** Datums-Trennzeile, z. B. "-- Fr 07.08. --" */
function dateHeader(dt: Date): string {
  const wd = WEEKDAYS[dt.getUTCDay()]
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  return `-- ${wd} ${dd}.${mm}. --`
}

/** Menue-Zeile der Spielstaetten-Auswahl: "Kino K7  (3)" */
export function venueLabel(label: string, count: number): string {
  return clamp(`${label}  (${count})`, 64)
}

/** Eine Listenzeile im Programm: Label plus zugehoerige Vorstellung.
 *  `screening === null` markiert eine Datums-Trennzeile (nicht anwaehlbar). */
export interface ScreeningRow {
  label: string
  screening: Screening | null
}

/** "15:00  Felix - Ein Hase" bzw. mit Spielstaetten-Kuerzel "15:00 K7  ..." */
function screeningLabel(s: Screening, showVenue: boolean): string {
  const t = Number.isFinite(s.when) ? hhmm(new Date(s.when)) : '--:--'
  const tag = showVenue && s.cinema ? ` ${s.cinema}` : ''
  return clamp(`${t}${tag}  ${s.film.title}`, 64)
}

/**
 * Programmliste mit Datumszeilen: vor dem ersten Eintrag und immer dann,
 * wenn sich das (lokale) Datum aendert, eine Trennzeile. Auf `max` Zeilen
 * begrenzt, endet nie auf einer Trennzeile. Jede Zeile traegt ihre
 * Vorstellung mit, damit ein Tipp die richtige Vorstellung aufloest.
 * `venueCode === ALL_VENUES` blendet das Spielstaetten-Kuerzel je Zeile ein.
 */
export function screeningRowList(
  list: Screening[],
  venueCode: string,
  max = 20,
): ScreeningRow[] {
  const showVenue = venueCode === ALL_VENUES
  const rows: ScreeningRow[] = []
  let lastKey = ''
  for (const s of list) {
    const dt = Number.isFinite(s.when) ? new Date(s.when) : null
    if (dt) {
      const k = localDateKey(dt)
      if (k !== lastKey) {
        rows.push({ label: dateHeader(dt), screening: null })
        lastKey = k
      }
    }
    rows.push({ label: screeningLabel(s, showVenue), screening: s })
  }
  if (rows.length > max) rows.length = max
  while (rows.length && rows[rows.length - 1].screening === null) rows.pop()
  return rows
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
