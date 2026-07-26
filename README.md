# dorfkino-g2

Even-G2-Plugin, das das Kinoprogramm des **Dorfkinos im Buergertreff** auf der
Brille anzeigt. Ablauf: Spielstaette waehlen -> Vorstellungen nach Datum
gruppiert durchsehen -> Vorstellung antippen -> Detail mit Titel, Zeit, Ort und
Inhaltsangabe (optional Filmplakat als Graustufenbild).

Datenquelle ist die Planer-API des Dorfkinos
(`planer.dorfkino-im-buergertreff.de/api/v1/screenings`). Sie sendet CORS `*`
und braucht keinen API-Key. Es gibt zwei Spielstaetten: **Kino K7** (`K7`) und
**Kino im Buergertreff** (`BT`).

## Screenshots

Brillen-Display (576 x 288, monochrom gruen):

| Spielstaetten-Auswahl | Programm (Kino K7) | Detail einer Vorstellung |
|---|---|---|
| ![Spielstaetten](docs/venues.png) | ![Programm](docs/program-k7.png) | ![Detail](docs/detail.png) |

Die Programmliste blendet eine Datumszeile ein, sobald der Tag wechselt. In der
"Alle Spielstaetten"-Ansicht traegt jede Zeile zusaetzlich das
Spielstaetten-Kuerzel (`K7` / `BT`).

## Bedienung auf der Brille

| Eingabe | Wirkung |
|---|---|
| Swipe hoch/runter | Liste scrollen; im Detail: Inhaltsangabe blaettern |
| Einfachtipp | Spielstaette -> Programm, Vorstellung -> Detail; im Detail: naechste Seite |
| Doppeltipp | zurueck; auf der Spielstaetten-Auswahl: Plugin beenden |

## Setup und Start

- Installieren: `./setup.sh` (oder `npm install`)
- Lokal starten: `npm run dev` und in einem zweiten Terminal
  `evenhub-simulator http://localhost:5173`
- Typecheck: `npm run typecheck`
- Auf die Brille: `evenhub qr --url "http://<LAN-IP>:5173"` und den QR-Code in
  der Even-Realities-App scannen (Developer Mode noetig)

## Deploy

- Packen: `npm run build`, dann `evenhub pack app.json dist -o dorfkino-g2.ehpk`

## Filmplakate als Graustufenbild

> **Poster sind standardmaessig AUS** (`?posters=1` zum Aktivieren). Auf der
> getesteten Even-App-/Firmware-Kombination (Stand Juli 2026) schlaegt der
> BLE-Bildtransfer zur Brille grundsaetzlich fehl (`sendFailed`) - auch fuer
> das **offizielle Even-Sample im exakten Nachbau des offiziellen
> image-Templates** (Bild-Container im `createStartUpPageContainer`, sofortiges
> Senden, Original-Bytes). Es ist also ein Plattform-Problem, kein App-Problem.
>
> **Diagnose nach einem Even-App-/Firmware-Update:** App mit `?imgtest=1`
> starten. Erscheint auf der Startseite ein gruener Verlauf (Statuszeile
> `Start-Bild: success`), funktioniert der Bildweg wieder - dann `?posters=1`
> testen und die Poster im Code standardmaessig aktivieren.

Die (fertige, wartende) Pipeline liegt in [`src/poster.ts`](src/poster.ts):
Plakat ueber die CORS-faehige Proxy-URL `film.poster_proxy_url`
(`/api/v1/films/{id}/poster`, streamt mit `Access-Control-Allow-Origin: *`)
laden -> auf Container-Groesse einpassen (max. 66 x 100; Hardware-Limit fuer
Bild-Container ist 200 x 100) -> Graustufen + Kontrast, posterisiert auf 8
Stufen (kein Dither, haelt das PNG klein; es gibt ein BLE-Byte-Limit) -> als
colorType-2-RGB-PNG ([`src/png.ts`](src/png.ts), ohne Alphakanal) an
`updateImageRawData`, groesster Kandidat zuerst, bei `sendFailed` kleiner.
Das statische `film.poster_url` (`/storage/posters/...`) sendet keine
CORS-Header und dient nur als Fallback-URL.

## Besonderheiten

- `package_id`: `net.staude.dorfkinog2`
- Programm wird ueber alle API-Seiten geladen (`links.next`), auf kommende
  Vorstellungen gefiltert (2 h Toleranz) und nach Zeit sortiert.
- Zeiten kommen als UTC (`...+00:00`) und werden lokal (Europe/Berlin)
  angezeigt.
- Listen lassen sich nicht in-place aktualisieren -> jeder Seitenwechsel ist
  ein `rebuildPageContainer`.
- Die G2-Schrift rendert deutsche Umlaute und `ß` korrekt; Film-Daten bleiben
  daher unveraendert. Eigene UI-Texte sind trotzdem in ae/oe/ue gehalten
  (Linien-Konvention, firmware-sicher).
