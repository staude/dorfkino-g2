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
  ALL_VENUES,
  type Screening,
  type VenueGroup,
} from './dorfkino'
import {
  clamp,
  venueLabel,
  programRowLabel,
  detailHeader,
  descriptionPages,
} from './format'
import { loadPoster, canvasToBytes, type PosterResult } from './poster'
import { initPhoneUi } from './phone'
import { Renderer } from './render'

// Even Hub: Scroll-Gesten kommen als textEvent (SCROLL_TOP=1, SCROLL_BOTTOM=2).
const SCROLL_TOP_EVENT = 1
const SCROLL_BOTTOM_EVENT = 2

const TITLE = 'Dorfkino Neuendettelsau'
// Poster: Pipeline kopiert exakt weather-even-g2 (funktioniert auf der
// Ziel-Hardware). Mit ?posters=0 abschaltbar; ?imgtest=1 zeigt beim Start
// ein Canvas-Testbild ueber denselben Weg.
const PARAMS =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
const POSTERS_ENABLED = PARAMS?.get('posters') !== '0'
const IMG_TEST = PARAMS?.get('imgtest') === '1'

type VenuesState = { name: 'venues'; all: Screening[]; groups: VenueGroup[] }
type ProgramState = {
  name: 'program'
  all: Screening[]
  groups: VenueGroup[]
  venue: VenueGroup
  screenings: Screening[] // kommende Vorstellungen der Spielstaette, sortiert
  page: number // Listenseite (Firmware-Liste max. 20 Eintraege)
}
type DetailState = {
  name: 'detail'
  from: ProgramState
  screening: Screening
  pages: string[] // Seite 0 = Kopf (Titel/Zeit/Ort), danach Inhaltsangabe
  page: number
  poster: PosterResult | null // null = noch nicht geladen; Bild nur auf Seite 0
  frameIdx: number // welche Groesse (0 = groesste) aktuell gesendet wird
  imgResult: string | null // letztes updateImageRawData-Ergebnis (Statuszeile)
}
type State =
  | { name: 'loading' }
  | VenuesState
  | ProgramState
  | DetailState
  | { name: 'error'; message: string }

async function main(): Promise<void> {
  // Handy-Seite ZUERST aufbauen (Review-Anforderung: WebView nie leer) -
  // waitForEvenAppBridge haengt im normalen Browser sonst vor leerer Seite.
  const phone = initPhoneUi()
  const bridge = await waitForEvenAppBridge()
  const view = new Renderer(bridge)

  let state: State = { name: 'loading' }
  let busy = false
  // Nach jedem Listenaufbau feuert die Firmware einen Auto-Select auf Index 0
  // (ohne Index im Protobuf, da 0 wegfaellt) - nicht von einem echten Tipp auf
  // Zeile 0 unterscheidbar. Loesung: Zeile 0 ist in JEDER Liste eine No-Op-
  // Kopfzeile, dann laeuft der Auto-Select (und ein Tipp darauf) ins Leere.
  // Echte Eintraege beginnen bei Index 1 und tragen immer ihren Index.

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
        phone.setStatus('Keine kommenden Vorstellungen gefunden.')
        state = { name: 'error', message: 'Keine kommenden Vorstellungen gefunden.' }
        await renderError()
        return
      }
      phone.setScreenings(all)
      state = { name: 'venues', all, groups: venueGroups(all) }
      await renderVenues()
    } catch (e) {
      phone.setStatus(`Fehler beim Laden: ${errMsg(e)}`)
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
      const screenings = byVenue(all, venue.code) // all ist bereits upcoming+sortiert
      state = { name: 'program', all, groups, venue, screenings, page: 0 }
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
      state = {
        name: 'detail', from, screening: s, pages, page: 0,
        poster: null, frameIdx: 0, imgResult: null,
      }
      // Kopfseite sofort zeigen (noch ohne Bild).
      await renderDetailPage()
    } catch (e) {
      state = { name: 'error', message: errMsg(e) }
      await renderError()
    } finally {
      busy = false
    }
    // Plakat asynchron nachladen und Groesse auf das Geraet kalibrieren.
    void loadPosterFor(s)
  }

  async function loadPosterFor(s: Screening): Promise<void> {
    if (!POSTERS_ENABLED || busy) return
    const url = s.film.posterProxyUrl ?? s.film.posterUrl
    if (!url) return
    busy = true // Laden/Kalibrieren serialisieren (keine parallelen Bild-Sends)
    try {
      const r = await loadPoster(url)
      if (!(state.name === 'detail' && state.screening.id === s.id)) return
      state.poster = r
      state.frameIdx = 0
      state.imgResult = null
      if (state.page !== 0) return
      // Budget-optimierte Variante senden; scheitert der Transfer trotzdem,
      // erst 1,5 s BLE-Erholung, dann EINMAL die bewaehrte kleine Variante.
      const res = await renderDetailPage()
      if (
        res === 'sendFailed' &&
        r.ok &&
        r.frames.length > 1 &&
        state.name === 'detail' &&
        state.screening.id === s.id &&
        state.page === 0
      ) {
        await new Promise((r2) => setTimeout(r2, 1500))
        state.frameIdx = 1
        await renderDetailPage()
      }
    } finally {
      busy = false
    }
  }

  /** Statuszeile: Seitenanzeige + Bedienhinweis. "Bild lädt" solange das
   *  Plakat aussteht; bei FEHLERN kurz die Ursache (Erfolg bleibt still).
   *  sendFailed heisst meist: BLE-Bildkanal verklemmt -> Even-App neu starten
   *  und Bluetooth aus/an. */
  function detailStatus(d: DetailState): string {
    const parts: string[] = []
    if (d.pages.length > 1) parts.push(`Seite ${d.page + 1}/${d.pages.length}`)
    if (d.page === 0 && POSTERS_ENABLED) {
      if (d.poster === null) parts.push('Bild lädt ...')
      else if (!d.poster.ok) parts.push(`Bild: ${d.poster.reason}`)
      else if (d.imgResult && d.imgResult !== 'success') parts.push(`Bild: ${d.imgResult}`)
    }
    parts.push(d.page < d.pages.length - 1 ? 'Tipp: weiter' : 'Doppeltipp: zurück')
    return parts.join('  |  ')
  }

  /** Aktuelle Detailseite rendern; Seite 0 traegt (falls geladen) das Plakat.
   *  Gibt das updateImageRawData-Ergebnis zurueck (fuer die Groessen-Kalibrierung). */
  async function renderDetailPage(): Promise<string | null> {
    if (state.name !== 'detail') return null
    const d = state
    const text = d.pages[d.page] ?? ''
    const frame = d.page === 0 && d.poster?.ok === true ? d.poster.frames[d.frameIdx] : null
    const posterArg = frame
      ? { data: frame.data, width: frame.width, height: frame.height }
      : undefined
    d.imgResult = null // "sende" anzeigen, bis das Ergebnis da ist
    const imgResult = await view.detail(text, detailStatus(d), posterArg)
    if (posterArg) {
      d.imgResult = imgResult
      await view.setStatus(detailStatus(d)) // Ergebnis in-place nachziehen
    }
    return imgResult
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
    // Zeile 0 = No-Op-Kopfzeile (faengt den Auto-Select ab), danach die Venues.
    const items = ['- Spielstätte wählen -', ...state.groups.map((g) => venueLabel(g.label, g.count))]
    await view.list(TITLE, items)
  }

  // Programm-Liste (Firmware-Grenze: 20 Eintraege; kleinere Seiten halten die
  // Rebuild-Payload klein). Zeile 0 ist immer die No-Op-Kopfzeile; bei mehreren
  // Seiten belegen "<< zurueck"/">> weiter" je einen Platz. `actions` bildet
  // jeden Listenindex auf Vorstellung/Blaettern/No-Op (null) ab.
  const PROGRAM_PAGE = 12
  type RowAction = Screening | 'next' | 'prev' | null
  function programView(d: ProgramState): { items: string[]; actions: RowAction[] } {
    const showVenue = d.venue.code === ALL_VENUES
    const list = d.screenings
    const totalPages = Math.max(1, Math.ceil(list.length / PROGRAM_PAGE))
    const page = Math.min(d.page, totalPages - 1)
    const items: string[] = [`- Programm ${page + 1}/${totalPages} -`]
    const actions: RowAction[] = [null] // Kopfzeile: faengt den Auto-Select ab
    const start = page * PROGRAM_PAGE
    if (page > 0) {
      items.push('<< zurueck')
      actions.push('prev')
    }
    for (const s of list.slice(start, start + PROGRAM_PAGE)) {
      items.push(programRowLabel(s, showVenue))
      actions.push(s)
    }
    if (start + PROGRAM_PAGE < list.length) {
      items.push('>> weiter')
      actions.push('next')
    }
    return { items, actions }
  }

  async function renderProgram(): Promise<void> {
    if (state.name !== 'program') return
    const title = clamp(`${state.venue.label}  ${state.venue.count}`, 60)
    const { items } = programView(state)
    await view.list(title, items)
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
      if (index === 0) return // No-Op-Kopfzeile / Auto-Select
      const g = state.groups[index - 1]
      if (g) void openProgram(g)
    } else if (state.name === 'program') {
      const action = programView(state).actions[index]
      if (action === 'next') void changeProgramPage(1)
      else if (action === 'prev') void changeProgramPage(-1)
      else if (action) void openDetail(action)
      // action === null: Kopfzeile / Auto-Select -> ignorieren
    }
  }

  async function changeProgramPage(delta: number): Promise<void> {
    if (busy || state.name !== 'program') return
    busy = true
    try {
      const pages = Math.ceil(state.screenings.length / PROGRAM_PAGE)
      state.page = Math.max(0, Math.min(pages - 1, state.page + delta))
      await renderProgram()
    } finally {
      busy = false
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
      // Index 0 (auch der Auto-Select nach dem Listenaufbau) trifft immer die
      // No-Op-Kopfzeile -> onListSelect ignoriert ihn dort.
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

  // Bild-Diagnose (?imgtest=1): Canvas-Testbild (Verlauf + "TEST") ueber die
  // weather-even-g2-Pipeline (toDataURL -> number[]) auf der Startseite.
  // NICHT das offizielle sample.png - das ist ein 16-Bit-PNG und wird von
  // manchen App-Versionen abgelehnt.
  if (IMG_TEST) {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 272
      canvas.height = 130
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, 272, 130)
        const g = ctx.createLinearGradient(0, 0, 272, 0)
        g.addColorStop(0, '#000')
        g.addColorStop(1, '#fff')
        ctx.fillStyle = g
        ctx.fillRect(8, 76, 256, 40)
        ctx.fillStyle = '#fff'
        ctx.font = 'bold 48px sans-serif'
        ctx.fillText('TEST', 70, 56)
        const bytes = canvasToBytes(canvas)
        const result = await view.splash(`${TITLE}\nBild-Test (weather-Pipeline)`, bytes)
        await view.setStatus(`Start-Bild: ${result} (${bytes.length}B)`)
        await new Promise((r) => setTimeout(r, 6000))
      }
    } catch (e) {
      console.error('splash test failed:', e)
    }
  }

  // Los geht's.
  await loadProgram()
}

main().catch((err) => console.error('dorfkino-g2:', err))
