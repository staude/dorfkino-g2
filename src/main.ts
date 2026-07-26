// dorfkino-g2 — Kinoprogramm des Dorfkinos im Buergertreff auf der Brille.
//
// Ablauf:  Programm laden -> Spielstaette waehlen (Kino K7 / Kino im
//          Buergertreff / Alle) -> Vorstellungsliste (nach Datum gruppiert)
//          -> Vorstellung antippen -> Detail (Titel, Zeit, Ort, Inhalt,
//          optional Plakat).
//
// Bedienung:
//   Swipe hoch/runter  Liste scrollen (Firmware, kein Event)
//   Einfachtipp        Spielstaette -> Programm, Vorstellung -> Detail,
//                      im Detail: naechste Seite (Inhaltsangabe blaettern)
//   Doppeltipp         zurueck; auf der Spielstaetten-Auswahl: beenden
//
// Detail ist paginiert (Kopfseite mit Plakat, dann Inhaltsangabe seitenweise):
// Text-Container scrollen auf der Brille nicht, lange Texte muessen als Seiten
// kommen. Plakate: an. Geladen wird film.posterProxyUrl (CORS `*`); die
// Statuszeile unten zeigt das Ergebnis des Bild-Uploads. Mit ?posters=0 aus.

import { waitForEvenAppBridge, OsEventTypeList } from '@evenrealities/even_hub_sdk'
import {
  fetchScreenings,
  upcoming,
  byVenue,
  venueGroups,
  type Screening,
  type VenueGroup,
} from './dorfkino'
import {
  clamp,
  venueLabel,
  screeningRowList,
  detailHeader,
  descriptionPages,
  type ScreeningRow,
} from './format'
import { loadPoster, type PosterResult } from './poster'
import { Renderer, POSTER_BOX } from './render'

// Even Hub: Scroll-Gesten kommen als textEvent (SCROLL_TOP=1, SCROLL_BOTTOM=2).
const SCROLL_TOP_EVENT = 1
const SCROLL_BOTTOM_EVENT = 2

const TITLE = 'Dorfkino Neuendettelsau'
const POSTERS_ENABLED =
  typeof window === 'undefined' ||
  new URLSearchParams(window.location.search).get('posters') !== '0'

type VenuesState = { name: 'venues'; all: Screening[]; groups: VenueGroup[] }
type ProgramState = {
  name: 'program'
  all: Screening[]
  groups: VenueGroup[]
  venue: VenueGroup
  rows: ScreeningRow[]
}
type DetailState = {
  name: 'detail'
  from: ProgramState
  screening: Screening
  pages: string[] // Seite 0 = Kopf (Titel/Zeit/Ort), danach Inhaltsangabe
  page: number
  poster: PosterResult | null // null = noch nicht geladen; Bild nur auf Seite 0
}
type State =
  | { name: 'loading' }
  | VenuesState
  | ProgramState
  | DetailState
  | { name: 'error'; message: string }

async function main(): Promise<void> {
  const bridge = await waitForEvenAppBridge()
  const view = new Renderer(bridge)

  let state: State = { name: 'loading' }
  let busy = false

  function errMsg(e: unknown): string {
    const m = e instanceof Error ? e.message : String(e)
    return clamp(m, 120)
  }

  // ----- Uebergaenge -------------------------------------------------------

  async function loadProgram(): Promise<void> {
    if (busy) return
    busy = true
    try {
      state = { name: 'loading' }
      await view.text(TITLE, 'Programm wird geladen ...')
      const all = upcoming(await fetchScreenings())
      if (all.length === 0) {
        state = { name: 'error', message: 'Keine kommenden Vorstellungen gefunden.' }
        await renderError()
        return
      }
      state = { name: 'venues', all, groups: venueGroups(all) }
      await renderVenues()
    } catch (e) {
      state = { name: 'error', message: errMsg(e) }
      await renderError()
    } finally {
      busy = false
    }
  }

  async function openProgram(venue: VenueGroup): Promise<void> {
    if (busy || state.name !== 'venues') return
    const { all, groups } = state
    busy = true
    try {
      const list = byVenue(all, venue.code)
      const rows = screeningRowList(list, venue.code, 20)
      state = { name: 'program', all, groups, venue, rows }
      await renderProgram()
    } catch (e) {
      state = { name: 'error', message: errMsg(e) }
      await renderError()
    } finally {
      busy = false
    }
  }

  async function openDetail(s: Screening): Promise<void> {
    if (busy || state.name !== 'program') return
    const from = state
    busy = true
    try {
      const pages = [detailHeader(s), ...descriptionPages(s)]
      state = { name: 'detail', from, screening: s, pages, page: 0, poster: null }
      // Kopfseite sofort zeigen (noch ohne Bild).
      await renderDetailPage()
    } catch (e) {
      state = { name: 'error', message: errMsg(e) }
      await renderError()
    } finally {
      busy = false
    }
    // Plakat asynchron nachladen und Seite 0 damit neu rendern.
    void loadPosterFor(s)
  }

  async function loadPosterFor(s: Screening): Promise<void> {
    if (!POSTERS_ENABLED) return
    const url = s.film.posterProxyUrl ?? s.film.posterUrl
    if (!url) return
    const poster = await loadPoster(url, POSTER_BOX.width, POSTER_BOX.height)
    // Nur uebernehmen, wenn wir noch auf genau dieser Detailseite sind.
    if (state.name === 'detail' && state.screening.id === s.id) {
      state.poster = poster
      if (state.page === 0) await renderDetailPage()
    }
  }

  /** Statuszeile: Seitenanzeige + Bild-Status (nur Seite 0). */
  function detailStatus(d: DetailState, imgResult?: string | null): string {
    const parts: string[] = []
    if (d.pages.length > 1) parts.push(`Seite ${d.page + 1}/${d.pages.length}`)
    if (d.page === 0) {
      if (d.poster === null) parts.push('Bild: laedt')
      else if (!d.poster.ok) parts.push(`Bild: ${d.poster.reason}`)
      else if (imgResult) parts.push(`Bild: ${imgResult} (${d.poster.note})`)
    }
    parts.push(d.page < d.pages.length - 1 ? 'Tipp>weiter' : 'DoppelTipp>zurueck')
    return parts.join('  |  ')
  }

  /** Aktuelle Detailseite rendern; Seite 0 traegt (falls geladen) das Plakat. */
  async function renderDetailPage(): Promise<void> {
    if (state.name !== 'detail') return
    const d = state
    const text = d.pages[d.page] ?? ''
    const withPoster = d.page === 0 && d.poster?.ok === true ? d.poster : null
    const posterArg = withPoster
      ? { data: withPoster.data, width: withPoster.width, height: withPoster.height }
      : undefined
    const imgResult = await view.detail(text, detailStatus(d), posterArg)
    // Nach dem Bild-Upload das Ergebnis in die Statuszeile schreiben (in-place).
    if (posterArg && imgResult) await view.setStatus(detailStatus(d, imgResult))
  }

  async function turnDetailPage(delta: number): Promise<void> {
    if (busy || state.name !== 'detail' || state.pages.length < 2) return
    busy = true
    try {
      const n = state.pages.length
      state.page = (state.page + delta + n) % n
      await renderDetailPage()
    } finally {
      busy = false
    }
  }

  // ----- Rendering der aktuellen State ------------------------------------

  async function renderVenues(): Promise<void> {
    if (state.name !== 'venues') return
    const items = state.groups.map((g) => venueLabel(g.label, g.count))
    await view.list(TITLE, items)
  }

  async function renderProgram(): Promise<void> {
    if (state.name !== 'program') return
    const title = clamp(`${state.venue.label}  ${state.venue.count}`, 60)
    const items = state.rows.map((r) => r.label)
    await view.list(title, items.length ? items : ['Keine Vorstellungen'])
  }

  async function renderDetail(): Promise<void> {
    await renderDetailPage()
  }

  async function renderError(): Promise<void> {
    if (state.name !== 'error') return
    await view.text('FEHLER', `${state.message}\n\nTipp: erneut versuchen\nDoppeltipp: beenden`)
  }

  async function rerender(): Promise<void> {
    switch (state.name) {
      case 'venues':
        return renderVenues()
      case 'program':
        return renderProgram()
      case 'detail':
        return renderDetail()
      case 'error':
        return renderError()
      case 'loading':
        return view.text(TITLE, 'Programm wird geladen ...')
    }
  }

  // ----- Eingaben ----------------------------------------------------------

  function onListSelect(index: number): void {
    if (busy) return
    if (state.name === 'venues') {
      const g = state.groups[index]
      if (g) void openProgram(g)
    } else if (state.name === 'program') {
      const row = state.rows[index]
      if (row && row.screening) void openDetail(row.screening)
      // Datums-Trennzeile (row.screening === null): ignorieren
    }
  }

  function onSingleClick(): void {
    // Klicks auf Text-Container kommen als sysEvent (nicht textEvent).
    if (busy) return
    if (state.name === 'error') void loadProgram()
    else if (state.name === 'detail') void turnDetailPage(1) // weiterblaettern
  }

  function onScroll(direction: number): void {
    // Swipe im Detail-Text blaettert (Text-Container scrollen selbst nicht).
    if (busy || state.name !== 'detail') return
    if (direction === SCROLL_BOTTOM_EVENT) void turnDetailPage(1)
    else if (direction === SCROLL_TOP_EVENT) void turnDetailPage(-1)
  }

  function onDoubleClick(): void {
    if (busy) return // waehrend Ladevorgang keinen harten Abbruch
    if (state.name === 'detail') {
      state = state.from
      void renderProgram()
    } else if (state.name === 'program') {
      state = { name: 'venues', all: state.all, groups: state.groups }
      void renderVenues()
    } else {
      // Spielstaetten-Auswahl / Fehler / loading: Plugin beenden.
      bridge.shutDownPageContainer(1)
    }
  }

  const unsubscribe = bridge.onEvenHubEvent((event: any) => {
    if (event.listEvent) {
      onListSelect(event.listEvent.currentSelectItemIndex ?? 0)
      return
    }
    if (event.textEvent) {
      // Scroll-Gesten auf Text-Containern (Detail-Blaettern).
      onScroll(event.textEvent.eventType ?? 0)
      return
    }
    if (event.sysEvent) {
      switch (event.sysEvent.eventType ?? 0) {
        case OsEventTypeList.CLICK_EVENT:
          onSingleClick()
          break
        case OsEventTypeList.DOUBLE_CLICK_EVENT:
          onDoubleClick()
          break
        case OsEventTypeList.FOREGROUND_ENTER_EVENT:
          void rerender()
          break
        case OsEventTypeList.ABNORMAL_EXIT_EVENT:
        case OsEventTypeList.SYSTEM_EXIT_EVENT:
          unsubscribe()
          break
      }
    }
  })

  window.addEventListener('beforeunload', () => unsubscribe())

  // Los geht's.
  await loadProgram()
}

main().catch((err) => console.error('dorfkino-g2:', err))
