// dorfkino-g2 — Kinoprogramm des Dorfkinos im Buergertreff auf der Brille.
//
// Ablauf:  Programm laden -> Spielstaette waehlen (Kino K7 / Kino im
//          Buergertreff / Alle) -> Vorstellungsliste (nach Datum gruppiert)
//          -> Vorstellung antippen -> Detail (Titel, Zeit, Ort, Inhalt,
//          optional Plakat).
//
// Bedienung:
//   Swipe hoch/runter  Liste scrollen (Firmware, kein Event)
//   Einfachtipp        Spielstaette -> Programm, Vorstellung -> Detail
//   Doppeltipp         zurueck; auf der Spielstaetten-Auswahl: beenden
//
// Plakate: an. Geladen wird film.posterProxyUrl (/api/v1/films/{id}/poster),
// die im Gegensatz zum statischen /storage-Plakat CORS `*` sendet und daher
// aus der WebView lesbar ist. Die Graustufen-Pipeline liegt in src/poster.ts;
// scheitert ein Laden, bleibt die Textseite ohne Bild. Mit ?posters=0
// abschaltbar.

import { waitForEvenAppBridge, OsEventTypeList } from '@evenrealities/even_hub_sdk'
import {
  fetchScreenings,
  upcoming,
  byVenue,
  venueGroups,
  type Screening,
  type VenueGroup,
} from './dorfkino'
import { clamp, venueLabel, screeningRowList, detailText, type ScreeningRow } from './format'
import { loadPoster } from './poster'
import { Renderer, POSTER_BOX } from './render'

const TITLE = 'DORFKINO'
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
type DetailState = { name: 'detail'; from: ProgramState; screening: Screening }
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
      state = { name: 'detail', from, screening: s }
      // Text sofort zeigen; Plakat (falls aktiviert) danach nachladen.
      await view.detail(detailText(s))
      const posterUrl = s.film.posterProxyUrl ?? s.film.posterUrl
      if (POSTERS_ENABLED && posterUrl) {
        const poster = await loadPoster(posterUrl, POSTER_BOX.width, POSTER_BOX.height)
        // Nur nachziehen, wenn wir noch auf genau dieser Detailseite sind.
        if (poster && state.name === 'detail' && state.screening.id === s.id) {
          await view.detail(detailText(s), poster)
        }
      }
    } catch (e) {
      state = { name: 'error', message: errMsg(e) }
      await renderError()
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
    if (state.name !== 'detail') return
    await view.detail(detailText(state.screening))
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
