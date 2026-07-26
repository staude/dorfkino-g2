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

Die Brille zeigt Bilder als 4-Bit-Graustufen (16 Stufen) ueber einen
`ImageContainer` plus `updateImageRawData()`. Die Pipeline dafuer liegt in
[`src/poster.ts`](src/poster.ts): Plakat laden -> auf Container-Groesse
einpassen -> Graustufen + Kontrast + Floyd-Steinberg-Dithering auf 16 Stufen ->
als PNG an die Brille (bei Canvas-Fehler Fallback auf die Roh-Bytes, dann macht
der Host das gray4). Standardmaessig **an**; mit `?posters=0` abschaltbar.

> **Bild-Groesse:** Die echte Hardware-Grenze fuer Bild-Container ist
> **20..200 px breit x 20..100 px hoch** (nicht die 288 x 144 aus der SDK-Doku -
> ein zu hohes Bild fuehrt zu `sendFailed`). Das Plakat ist daher 64 x 100.
> Die Statuszeile der Detailseite zeigt das Ergebnis des Bild-Uploads
> (`success` / `sendFailed` / ...), was das Debuggen auf der Brille erleichtert.

Geladen wird `film.poster_proxy_url` (`/api/v1/films/{id}/poster`) - dieser
Endpoint streamt das Plakat durch die API und sendet dabei
`Access-Control-Allow-Origin: *`, ist also aus der WebView per `fetch` lesbar.
Das statische `film.poster_url` (`/storage/posters/...`) sendet **keine**
CORS-Header und funktioniert nur in der nativen Handy-App - es dient hier nur
als Fallback. Schlaegt ein Laden fehl, bleibt die Detailseite ohne Bild.

> Kontrast/Gamma der Graustufen-Aufbereitung sind am Simulator schwer zu
> beurteilen (er rendert eine Lit-Maske, nicht die echten 16 Gruentoene). Fein-
> tuning am besten auf der echten Brille, Stellschraube: `contrast` in
> `loadPoster()` bzw. ein zusaetzlicher Gamma-Schritt in `src/poster.ts`.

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
