// Rendering auf die Brille. Kapselt den einmaligen createStartUpPageContainer
// und alle folgenden rebuildPageContainer (Listen/Layouts lassen sich nicht
// in-place aendern -> jeder Seitenwechsel ist ein Rebuild).
//
// Layouts:
//   text()   Vollbild-Text-Container (Laden/Fehler/Meldung), faengt Events.
//   list()   Titelzeile oben (ohne Event) + Listen-Container darunter (Event).
//   detail() Vorstellungs-Detail: Text links (Event-Layer), optional
//            Plakat-Bild rechts. Bilddaten kommen nach dem Rebuild per
//            updateImageRawData (Bild-Container starten leer).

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
import type { PosterImage } from './poster'

type PageSpec = {
  containerTotalNum: number
  textObject?: TextContainerProperty[]
  listObject?: ListContainerProperty[]
  imageObject?: ImageContainerProperty[]
}

// Plakat-Bereich rechts (Portraet 2:3, in den Bildlimits 20..288 x 20..144).
const POSTER_W = 96
const POSTER_H = 144
const POSTER_X = 576 - POSTER_W - 8 // 472
const POSTER_Y = Math.floor((288 - POSTER_H) / 2) // 72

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
   * Detailseite. Ohne Plakat: Vollbild-Text (Event-Layer). Mit Plakat: Text
   * schmaler links, Bild-Container rechts. Das Bild wird nach dem Rebuild
   * per updateImageRawData gefuellt (serielle Bridge-Calls!). Ein
   * fehlgeschlagener Bild-Upload aendert die Textseite nicht.
   */
  async detail(body: string, poster?: PosterImage | null): Promise<void> {
    if (!poster) {
      await this.text(body)
      return
    }

    const text = new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: POSTER_X - 8, // Platz fuer das Plakat rechts frei lassen
      height: 288,
      borderWidth: 0,
      borderColor: 5,
      paddingLength: 6,
      containerID: 1,
      containerName: 'main',
      content: clamp(body, 1000),
      isEventCapture: 1, // Bild-Container faengt keine Events -> Text-Layer
    })

    const image = new ImageContainerProperty({
      xPosition: POSTER_X,
      yPosition: POSTER_Y,
      width: poster.width,
      height: poster.height,
      containerID: 2,
      containerName: 'poster',
    })

    await this.render({
      containerTotalNum: 2,
      textObject: [text],
      imageObject: [image],
    })

    // Bilddaten getrennt und seriell nachschieben (nie nebenlaeufig).
    try {
      await this.bridge.updateImageRawData(
        new ImageRawDataUpdate({
          containerID: 2,
          containerName: 'poster',
          imageData: poster.data,
        }),
      )
    } catch (e) {
      console.error('updateImageRawData failed:', e)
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
