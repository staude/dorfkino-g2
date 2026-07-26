// Rendering auf die Brille. Kapselt den einmaligen createStartUpPageContainer
// und alle folgenden rebuildPageContainer (Listen/Layouts lassen sich nicht
// in-place aendern -> jeder Seitenwechsel ist ein Rebuild).
//
// Layouts:
//   text()   Vollbild-Text-Container (Laden/Fehler/Meldung), faengt Events.
//   list()   Titelzeile oben (ohne Event) + Listen-Container darunter (Event).
//   detail() Vorstellungs-Detail: Text links (Event-Layer), unten eine
//            Statuszeile (Seitenanzeige / Bild-Status), optional Plakat-Bild
//            rechts. Bilddaten kommen nach dem Rebuild per updateImageRawData
//            (Bild-Container starten leer) -> detail() gibt das Ergebnis
//            zurueck, damit der Aufrufer Fehler auf der Brille anzeigen kann.

import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  RebuildPageContainer,
  TextContainerProperty,
} from '@evenrealities/even_hub_sdk'
import { clamp } from './format'

type PageSpec = {
  containerTotalNum: number
  textObject?: TextContainerProperty[]
  listObject?: ListContainerProperty[]
  imageObject?: ImageContainerProperty[]
}

export interface PosterBytes {
  data: Uint8Array | number[]
  width: number
  height: number
}

// Statuszeile unten; Text-/Plakat-Bereich darueber.
const STATUS_H = 34
const BODY_H = 288 - STATUS_H // 254

// Rechter Rand fuer das Plakat; die konkrete Bildgroesse variiert (der Aufrufer
// waehlt die groesste, die ueber BLE durchgeht) -> Position dynamisch.
const POSTER_MARGIN = 8

export class Renderer {
  private started = false
  private lastWasList = false // fuer den Liste->Liste-Break (siehe list())

  constructor(private bridge: any) {}

  /**
   * DIAGNOSE-Startseite, exakter Nachbau des offiziellen image-Templates:
   * Event-Layer-Text (Vollbild) + Statuszeile (y220/40) + Bild-Container
   * 200x100 zentriert (x188,y40, id3 'frame') - alles im
   * createStartUpPageContainer, Bilddaten sofort danach (wie das Original).
   * Rueckgabe: updateImageRawData-Ergebnis.
   */
  async splash(text: string, imageBytes: Uint8Array): Promise<string> {
    const eventLayer = new TextContainerProperty({
      xPosition: 0, yPosition: 0, width: 576, height: 288,
      borderWidth: 0, borderColor: 0, paddingLength: 0,
      containerID: 1, containerName: 'eventLayer',
      content: clamp(text, 500), isEventCapture: 1,
    })
    const statusC = new TextContainerProperty({
      xPosition: 0, yPosition: 220, width: 576, height: 40,
      borderWidth: 0, borderColor: 5, paddingLength: 4,
      containerID: 2, containerName: 'status',
      content: 'Sende Testbild ...', isEventCapture: 0,
    })
    const image = new ImageContainerProperty({
      xPosition: 188, yPosition: 40, width: 200, height: 100,
      containerID: 3, containerName: 'frame',
    })
    const ok = await this.render({
      containerTotalNum: 3,
      textObject: [eventLayer, statusC],
      imageObject: [image],
    })
    if (!ok) return 'pageFailed'
    try {
      // wie das offizielle Template: direkt senden, ohne Wartezeit
      const res = await this.bridge.updateImageRawData(
        new ImageRawDataUpdate({ containerID: 3, containerName: 'frame', imageData: imageBytes }),
      )
      return String(res)
    } catch (e) {
      return `exception:${e instanceof Error ? e.message : String(e)}`
    }
  }

  /** Vollbild-Textseite (Titel + optionaler Rumpf). */
  async text(title: string, body = ''): Promise<void> {
    const content = body ? `${title}\n\n${body}` : title
    const main = new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 288,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 6,
      containerID: 1,
      containerName: 'main',
      content: clamp(content, 1000),
      isEventCapture: 1,
    })
    await this.render({ containerTotalNum: 1, textObject: [main] })
    this.lastWasList = false
  }

  /** Titelzeile + scrollbare Liste. Leere Liste -> Platzhalter-Item.
   *  Wichtig: Zeile 0 sollte beim Aufrufer eine No-Op-Kopfzeile sein - die
   *  Firmware feuert nach dem Listenaufbau einen Auto-Select auf Index 0. */
  async list(title: string, items: string[]): Promise<void> {
    const safe = items.slice(0, 20).map((s) => clamp(s, 48))
    const names = safe.length ? safe : ['(keine)']

    const titleC = new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 44,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 6,
      containerID: 1,
      containerName: 'title',
      content: clamp(title, 200),
      isEventCapture: 0,
    })

    const list = new ListContainerProperty({
      xPosition: 0,
      yPosition: 44,
      width: 576,
      height: 244,
      borderWidth: 0,
      borderColor: 5,
      borderRadius: 0,
      paddingLength: 4,
      containerID: 2,
      containerName: 'list',
      isEventCapture: 1,
      itemContainer: new ListItemContainerProperty({
        itemCount: names.length,
        itemWidth: 0,
        isItemSelectBorderEn: 1,
        itemName: names,
      }),
    })

    const ok = await this.render({
      containerTotalNum: 2,
      textObject: [titleC],
      listObject: [list],
    })
    this.lastWasList = true
    if (!ok) {
      // Nie stumm schwarz bleiben: Fehler sichtbar machen.
      await this.text('LISTEN-FEHLER', `rebuild=false (${names.length} Zeilen)\n\nDoppeltipp: beenden`)
    }
  }

  /**
   * Detailseite: Text-Container (Event-Layer, id 1) + Statuszeile (id 2),
   * optional Plakat-Bild rechts (id 3). Mit Plakat wird der Text schmaler,
   * damit er nicht unter dem Bild liegt. Das Bild wird nach dem Rebuild per
   * updateImageRawData gefuellt und dessen Ergebnis zurueckgegeben
   * ('success' | 'imageSizeInvalid' | ... | 'exception:<msg>' | null ohne Bild),
   * damit der Aufrufer Fehler in der Statuszeile sichtbar machen kann.
   */
  async detail(
    body: string,
    status: string,
    poster?: PosterBytes | null,
  ): Promise<string | null> {
    this.lastWasList = false
    // Plakat rechts, vertikal zentriert; Bildgroesse variiert je Kandidat.
    const posterX = poster ? 576 - poster.width - POSTER_MARGIN : 0
    const posterY = poster ? Math.max(0, Math.floor((BODY_H - poster.height) / 2)) : 0

    const text = new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: poster ? posterX - POSTER_MARGIN : 576, // Platz rechts frei lassen
      height: BODY_H,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 6,
      containerID: 1,
      containerName: 'main',
      content: clamp(body, 1000),
      isEventCapture: 1, // Bild-Container faengt keine Events -> Text-Layer
    })

    const statusC = new TextContainerProperty({
      xPosition: 0,
      yPosition: BODY_H,
      width: 576,
      height: STATUS_H,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 6,
      containerID: 2,
      containerName: 'status',
      content: clamp(status, 120),
      isEventCapture: 0,
    })

    if (!poster) {
      await this.render({ containerTotalNum: 2, textObject: [text, statusC] })
      return null
    }

    const image = new ImageContainerProperty({
      xPosition: posterX,
      yPosition: posterY,
      width: poster.width,
      height: poster.height,
      containerID: 3,
      containerName: 'poster',
    })

    await this.render({
      containerTotalNum: 3,
      textObject: [text, statusC],
      imageObject: [image],
    })

    // Bilddaten getrennt und seriell nachschieben (nie nebenlaeufig).
    // WICHTIG: imageData als plain number[] - das SDK hat kein toJSON, ein
    // Uint8Array kann bei der Host-Serialisierung zu einem Objekt zerfallen
    // (-> Rauschen/sendFailed). Hardware-erprobte Projekte (even-jarvis,
    // tesla-even-g2, Tamagotchi) konvertieren genauso explizit.
    // Nach dem Rebuild laenger setzen lassen (Brille rendert erst die Seite
    // ueber BLE), bei sendFailed mit Abstand wiederholen.
    const imageData = Array.from(poster.data)
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
    try {
      await delay(800)
      let res = ''
      for (let attempt = 0; attempt < 3; attempt++) {
        res = String(
          await this.bridge.updateImageRawData(
            new ImageRawDataUpdate({
              containerID: 3,
              containerName: 'poster',
              imageData,
            }),
          ),
        )
        if (res !== 'sendFailed') break
        await delay(800)
      }
      return res
    } catch (e) {
      console.error('updateImageRawData failed:', e)
      return `exception:${e instanceof Error ? e.message : String(e)}`
    }
  }

  /** Statuszeile der Detailseite in-place aktualisieren (kein Rebuild). */
  async setStatus(status: string): Promise<void> {
    try {
      await this.bridge.textContainerUpgrade({
        containerID: 2,
        containerName: 'status',
        content: clamp(status, 120),
        contentOffset: 0,
        contentLength: 0,
      })
    } catch (e) {
      console.error('setStatus failed:', e)
    }
  }

  /** true = Seite steht; false = rebuild vom Host abgelehnt (z. B. oversize). */
  private async render(spec: PageSpec): Promise<boolean> {
    if (!this.started) {
      const res = await this.bridge.createStartUpPageContainer(
        new CreateStartUpPageContainer(spec),
      )
      this.started = true
      // Bei einem Dev-Reload haelt der Host die Startseite noch -> ein
      // zweites createStartUpPageContainer wird als "invalid" (1) abgelehnt.
      // Dann greifen wir auf rebuild zurueck, statt leer zu bleiben.
      if (res !== 0) {
        console.warn('createStartUpPageContainer failed:', res, '- fallback to rebuild')
        const ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(spec))
        return ok !== false
      }
      return true
    }
    const ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(spec))
    if (ok === false) console.error('rebuildPageContainer failed (oversize?)')
    return ok !== false
  }
}
