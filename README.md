# dorfkino-g2

Even-G2-Plugin, das das Kinoprogramm des **Dorfkinos im Bürgertreff** auf der
Brille anzeigt. **Verfügbar im Even Hub Store** (v0.2.0, seit 2026-07-27). Ablauf: Spielstätte wählen -> Vorstellungen nach Datum
durchsehen -> Vorstellung antippen -> Detail mit Titel, Zeit, Ort,
Inhaltsangabe und Filmplakat als Graustufenbild.

Datenquelle ist die Planer-API des Dorfkinos
(`planer.dorfkino-im-buergertreff.de/api/v1/screenings`). Sie sendet CORS `*`
und braucht keinen API-Key. Es gibt zwei Spielstätten: **Kino K7** (`K7`) und
**Kino im Bürgertreff** (`BT`).

## Screenshots

Brillen-Display (576 x 288, monochrom grün), Beispiel "Momo":

| Spielstätten-Auswahl | Programm (alle Spielstätten) | Detail mit Plakat |
|---|---|---|
| ![Spielstaetten](docs/venues.png) | ![Programm](docs/program.png) | ![Detail](docs/detail.png) |

Jede Programmzeile trägt Datum und Uhrzeit; in der "Alle Spielstätten"-Ansicht
zusätzlich das Spielstätten-Kürzel (`K7` / `BT`). Bei mehr als 12 Vorstellungen
blättert die Liste (`>> weiter` / `<< zurueck`).

## Bedienung auf der Brille

| Eingabe | Wirkung |
|---|---|
| Swipe hoch/runter | Liste scrollen; im Detail: Inhaltsangabe blättern |
| Einfachtipp | Spielstätte -> Programm, Vorstellung -> Detail; im Detail: nächste Seite |
| Doppeltipp | zurück; auf der Spielstätten-Auswahl: Plugin beenden |

## Setup und Start

- Installieren: `./setup.sh` (oder `npm install`)
- Lokal starten: `npm run dev` und in einem zweiten Terminal
  `evenhub-simulator http://localhost:5173`
- Typecheck: `npm run typecheck`
- Auf die Brille: `evenhub qr --url "http://<LAN-IP>:5173"` und den QR-Code in
  der Even-Realities-App scannen (Developer Mode nötig)

## Deploy

- Packen: `npm run build`, dann `evenhub pack app.json dist -o dorfkino-g2.ehpk`

## Filmplakate als Graustufenbild

Pipeline in [`src/poster.ts`](src/poster.ts), kopiert vom hardware-erprobten
[weather-even-g2](https://github.com/nickustinov/weather-even-g2): Plakat über
die CORS-fähige Proxy-URL `film.poster_proxy_url`
(`/api/v1/films/{id}/poster`) laden -> auf Container-Größe einpassen
(Graustufen + Kontrast, posterisiert, kein Dither) ->
`canvas.toDataURL('image/png')` -> base64 -> `number[]` ->
`updateImageRawData` direkt nach dem Seitenaufbau. Mit `?posters=0`
abschaltbar; `?imgtest=1` zeigt beim Start ein Canvas-Testbild über denselben
Weg (Schnelldiagnose).

> **Die drei hart erarbeiteten Regeln fuer Bilder auf der G2:**
>
> 1. **SDK-Version pinnen:** `@evenrealities/even_hub_sdk` ist exakt auf
>    **0.0.10** gepinnt. Mit 0.0.12 liefert `updateImageRawData` auf der
>    aktuellen Even-App IMMER `sendFailed` — identische Bytes, gleiche API,
>    aber intern geänderte Bridge. Vor einem SDK-Update erst Bilder auf
>    Hardware testen (`?imgtest=1`).
> 2. **Byte-Budget ~4 KB:** Der BLE-Transfer schafft ~4 KB pro Bild (4133 B
>    ok, 7388 B scheitert). `loadPoster()` sucht clientseitig die größte
>    Kombination aus Größe (96x144 … 66x100) und Graustufen (8/6/4), die unter
>    4000 B bleibt, und sendet genau einmal.
> 3. **Übergroße Sends verklemmen den BLE-Kanal:** Nach einem gescheiterten
>    zu großen Transfer schlagen auch vorher funktionierende kleine Sends
>    fehl — bis die Verbindung neu aufgebaut wird (Even-App beenden,
>    Bluetooth aus/an). Deshalb niemals übers Budget senden.

## Besonderheiten

- `package_id`: `net.staude.dorfkinog2`
- Programm wird über alle API-Seiten geladen (`links.next`), auf kommende
  Vorstellungen gefiltert (2 h Toleranz) und nach Zeit sortiert.
- Zeiten: die API taggt `+00:00`, meint aber deutsche Wanduhrzeit — der
  Offset wird ignoriert (15:00 im JSON = 15:00 auf der Brille).
- Firmware-Listen: max. 20 Einträge; nach jedem Aufbau feuert die Firmware
  einen Auto-Select auf Index 0. Zeile 0 jeder Liste ist deshalb eine
  No-Op-Kopfzeile, echte Einträge beginnen ab Zeile 1.
- Text-Container scrollen auf der Brille nicht — die Detail-Inhaltsangabe ist
  paginiert (Tipp/Swipe blättert).
- Die G2-Schrift rendert deutsche Umlaute und `ß` korrekt (auf Hardware
  geprüft) — UI und Film-Daten nutzen echte Umlaute.
