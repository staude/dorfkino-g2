// Datenquelle: Planer-API des Dorfkinos im Buergertreff.
//   GET /api/v1/screenings  -> Liste der Vorstellungen (paginiert)
//
// Die API sendet CORS `*` und braucht keinen Key; der Host steht in der
// app.json-network-whitelist. Antwort: { data: Screening[], links, meta }.
// Es gibt zwei Spielstaetten (cinema): "K7" (Kino K7) und "BT"
// (Kino im Buergertreff). is_external markiert Sondervorstellungen an
// anderen Orten (external_location).

import { fetchJson } from './http'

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

function mapScreening(s: any): Screening {
  const film = s?.film ?? {}
  const genres = Array.isArray(film.genres)
    ? film.genres.map((g: any) => String(g?.name ?? '')).filter(Boolean)
    : []
  return {
    id: Number(s?.id ?? 0),
    title: String(s?.title ?? film.title ?? '?'),
    date: String(s?.date ?? ''),
    when: new Date(s?.date ?? 0).getTime(),
    cinema: String(s?.cinema ?? ''),
    cinemaLabel: String(s?.cinema_label ?? s?.cinema ?? ''),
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
  now = Date.now(),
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
  return [{ code: ALL_VENUES, label: 'Alle Spielstaetten', count: list.length }, ...venues]
}
