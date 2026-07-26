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

// Plakat-Bereich rechts. WICHTIG: die Bild-Container-Grenze auf echter G2 ist
// 20..200 (Breite) x 20..100 (Hoehe) - nicht die 288x144 aus der SDK-Doku
// (ein 144 hohes Bild fuehrt zu sendFailed). 100 hoch, 2:3-Plakat -> ~66 breit;
// auf 64 (Vielfache von 8) gerundet, Plakat wird per "contain" eingepasst.
const POSTER_W = 64
const POSTER_H = 100
const POSTER_X = 576 - POSTER_W - 8 // 504
const POSTER_Y = Math.floor((BODY_H - POSTER_H) / 2) // 77

export const POSTER_BOX = { width: POSTER_W, height: POSTER_H }

export class Renderer {
  private started = false

  constructor(private bridge: any) {}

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
  }

  /** Titelzeile + scrollbare Liste. Leere Liste -> Platzhalter-Item. */
  async list(title: string, items: string[]): Promise<void> {
    const safe = items.slice(0, 20).map((s) => clamp(s, 64))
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

    await this.render({
      containerTotalNum: 2,
      textObject: [titleC],
      listObject: [list],
    })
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
    const text = new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: poster ? POSTER_X - 8 : 576, // mit Plakat: Platz rechts frei lassen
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
      xPosition: POSTER_X,
      yPosition: POSTER_Y,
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
    // sendFailed = BLE-Transfer fehlgeschlagen (kein Format-/Groessenfehler).
    // Tritt v. a. beim ersten Senden direkt nach dem Rebuild / auf frischer
    // Verbindung auf -> kurz setzen lassen und mit Backoff mehrfach versuchen.
    const bytes = poster.data
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const send = async (): Promise<string> => {
      const res = await this.bridge.updateImageRawData(
        new ImageRawDataUpdate({ containerID: 3, containerName: 'poster', imageData: bytes }),
      )
      return String(res)
    }
    try {
      await delay(250) // Seite nach dem Rebuild setzen lassen
      let res = ''
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await send()
        if (res !== 'sendFailed') break
        await delay(400 + attempt * 400) // 0.4s, 0.8s, 1.2s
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

  private async render(spec: PageSpec): Promise<void> {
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
        await this.bridge.rebuildPageContainer(new RebuildPageContainer(spec))
      }
    } else {
      await this.bridge.rebuildPageContainer(new RebuildPageContainer(spec))
    }
  }
}
