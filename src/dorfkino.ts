// Datenquelle: Planer-API des Dorfkinos im Buergertreff.
//   GET /api/v1/screenings  -> Liste der Vorstellungen (paginiert)
//
// Die API sendet CORS `*` und braucht keinen Key; der Host steht in der
// app.json-network-whitelist. Antwort: { data: Screening[], links, meta }.
// Es gibt zwei Spielstaetten (cinema): "K7" (Kino K7) und "BT"
// (Kino im Buergertreff). is_external markiert Sondervorstellungen an
// anderen Orten (external_location).

import { fetchJson } from './http'
import { t } from './i18n'

const API = 'https://planer.dorfkino-im-buergertreff.de/api/v1'

export interface Film {
  id: number
  title: string
  description: string
  year: number | null
  fsk: string | null
  duration: number | null // Minuten
  posterUrl: string | null // statisch (/storage/...), OHNE CORS -> nur native App
  posterProxyUrl: string | null // /api/v1/films/{id}/poster, sendet CORS -> WebView
  genres: string[]
}

export interface Screening {
  id: number
  title: string
  date: string // ISO 8601
  when: number // ms seit Epoch (aus date)
  cinema: string // "K7" | "BT" | ...
  cinemaLabel: string // "Kino K7" | "Kino im Buergertreff"
  isExternal: boolean
  externalLocation: string | null
  film: Film
}

export interface VenueGroup {
  code: string // "K7" | "BT" | "*" fuer "Alle"
  label: string // Anzeigename
  count: number // Anzahl kommender Vorstellungen
}

/** Sammel-Code fuer die "Alle Spielstaetten"-Auswahl. */
export const ALL_VENUES = '*'

/**
 * "Naive" Wanduhr-Zeit aus dem API-Zeitstempel. Wichtig: die API taggt die
 * Zeit als `+00:00`, MEINT aber deutsche Ortszeit (die Wanduhrzeit, zu der der
 * Film laeuft) - unabhaengig von Sommer-/Winterzeit. Wir lesen daher nur die
 * Komponenten und bauen daraus eine UTC-Epoche, sodass spaeter getUTC* wieder
 * exakt die Wanduhrzeit liefert (kein Runtime-Zeitzonen-Versatz, kein +00:00).
 */
function naiveEpoch(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(iso)
  if (!m) return NaN
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0)
}

/** Aktuelle deutsche Wanduhrzeit als naive UTC-Epoche (zum Vergleich mit when). */
export function nowNaive(): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date())
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0')
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'))
}

function mapScreening(s: any): Screening {
  const film = s?.film ?? {}
  const genres = Array.isArray(film.genres)
    ? film.genres.map((g: any) => String(g?.name ?? '')).filter(Boolean)
    : []
  return {
    id: Number(s?.id ?? 0),
    title: String(s?.title ?? film.title ?? '?'),
    date: String(s?.date ?? ''),
    when: naiveEpoch(String(s?.date ?? '')), // deutsche Wanduhrzeit (siehe naiveEpoch)
    cinema: String(s?.cinema ?? ''),
    // API liefert ASCII "Buergertreff" -> auf der Brille mit Umlaut zeigen.
    cinemaLabel: String(s?.cinema_label ?? s?.cinema ?? '').replace(/Buergertreff/g, 'Bürgertreff'),
    isExternal: s?.is_external === true,
    externalLocation: s?.external_location ?? null,
    film: {
      id: Number(film.id ?? 0),
      title: String(film.title ?? s?.title ?? '?'),
      description: String(film.description ?? ''),
      year: typeof film.year === 'number' ? film.year : null,
      fsk: film.fsk != null ? String(film.fsk) : null,
      duration: typeof film.duration === 'number' ? film.duration : null,
      posterUrl: film.poster_url ? String(film.poster_url) : null,
      posterProxyUrl: film.poster_proxy_url ? String(film.poster_proxy_url) : null,
      genres,
    },
  }
}

/**
 * Alle Vorstellungen ueber alle Seiten holen (folgt links.next). Mit
 * harten Obergrenzen fuer Seiten und Eintraege, damit ein defekter
 * Pagination-Cursor die App nicht in eine Endlosschleife schickt.
 */
export async function fetchScreenings(maxItems = 300): Promise<Screening[]> {
  const out: Screening[] = []
  let url: string | null = `${API}/screenings`
  let pages = 0
  while (url && pages < 20 && out.length < maxItems) {
    pages++
    const data = (await fetchJson(url)) as any
    const arr: any[] = Array.isArray(data?.data) ? data.data : []
    for (const s of arr) out.push(mapScreening(s))
    url = typeof data?.links?.next === 'string' ? data.links.next : null
  }
  return out
}

/**
 * Kommende Vorstellungen, aufsteigend sortiert. Vorstellungen, deren
 * Beginn mehr als `graceMin` Minuten zurueckliegt, fallen raus (eine
 * gerade laufende bleibt also noch eine Weile sichtbar).
 */
export function upcoming(
  list: Screening[],
  now = nowNaive(),
  graceMin = 120,
): Screening[] {
  const cutoff = now - graceMin * 60_000
  return list
    .filter((s) => Number.isFinite(s.when) && s.when >= cutoff)
    .sort((a, b) => a.when - b.when)
}

/** Nach Spielstaette filtern; `ALL_VENUES` liefert alles zurueck. */
export function byVenue(list: Screening[], code: string): Screening[] {
  if (code === ALL_VENUES) return list
  return list.filter((s) => s.cinema === code)
}

/**
 * Spielstaetten, die in `list` vorkommen, mit Anzahl. Vorangestellt die
 * "Alle"-Auswahl. Reihenfolge: Alle, dann Spielstaetten alphabetisch.
 */
export function venueGroups(list: Screening[]): VenueGroup[] {
  const m = new Map<string, VenueGroup>()
  for (const s of list) {
    const key = s.cinema || '?'
    const g = m.get(key)
    if (g) g.count++
    else m.set(key, { code: key, label: s.cinemaLabel || s.cinema || '?', count: 1 })
  }
  const venues = [...m.values()].sort((a, b) => a.label.localeCompare(b.label, 'de'))
  return [{ code: ALL_VENUES, label: t('allVenues'), count: list.length }, ...venues]
}
