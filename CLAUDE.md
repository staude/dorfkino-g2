# dorfkino-g2 - Projektregeln

## Plattform

@../../_shared/platform-glasses.md
@../../_shared/design-evenapps.md

## Zweck

Even-G2-Plugin: zeigt das Kinoprogramm des Dorfkinos im Buergertreff auf der
Brille. Spielstaette waehlen (Kino K7 / Kino im Buergertreff / Alle) ->
Vorstellungen nach Datum gruppiert -> Detail mit Titel, Zeit, Ort, Inhalt und
optional Filmplakat als Graustufenbild.

## Setup und Start

- Installieren: `./setup.sh` (oder `npm install`)
- Lokal starten: `npm run dev` und in zweitem Terminal
  `evenhub-simulator http://localhost:5173`
- Typecheck: `npm run typecheck`
- Auf die Brille: `evenhub qr --url "http://<LAN-IP>:5173"` und den
  QR-Code in der Even-Realities-App scannen (Developer Mode noetig)

## Deploy

- Packen: `npm run build`, dann `evenhub pack app.json dist -o dorfkino-g2.ehpk`

## Architektur

- `src/dorfkino.ts` - API-Client: alle Seiten laden (`links.next`), Typen,
  `upcoming()`-Filter, `byVenue()`, `venueGroups()` (mit "Alle"-Eintrag).
- `src/format.ts` - Listen-Labels, Datums-Trennzeilen, Detailtext, `clamp`.
- `src/poster.ts` - Plakat -> 4-Bit-Graustufen-Pipeline (fetch, einpassen,
  Kontrast, Floyd-Steinberg, PNG). Optional, faellt bei Fehler auf Text-only.
- `src/render.ts` - `Renderer` (text / list / detail). Kapselt
  createStartUpPageContainer + rebuildPageContainer + updateImageRawData.
- `src/main.ts` - State-Machine (loading/venues/program/detail/error) +
  Event-Routing.

## Besonderheiten

- package_id: net.staude.dorfkinog2
- Datenquelle: https://planer.dorfkino-im-buergertreff.de/api/v1/screenings
  (paginiert, CORS `*`, kein Key). Zwei Spielstaetten: `K7` (Kino K7) und
  `BT` (Kino im Buergertreff). Host steht in der app.json-network-whitelist.
- Zeiten: die API taggt `+00:00`, MEINT aber deutsche Wanduhrzeit (15:00 =
  15:00 in DE). Der Offset wird IGNORIERT: naiveEpoch() liest nur die
  Komponenten (dorfkino.ts), format.ts liest sie mit getUTC*; "upcoming" gegen
  nowNaive() (Europe/Berlin). Sonst erscheint 15:00 als 17:00.
- PLAKATE (funktionieren, Standard AN; `?posters=0` aus, `?imgtest=1` =
  Canvas-Testbild beim Start). DIE drei Regeln, hart auf Hardware erarbeitet:
  1. **SDK-PIN 0.0.10 NIE ANHEBEN ohne Hardware-Test**: even_hub_sdk 0.0.12
     -> updateImageRawData liefert auf der aktuellen Even-App IMMER
     sendFailed (Bridge intern geaendert, API identisch). weather-even-g2
     (funktioniert) pinnt ebenfalls 0.0.10.
  2. **Byte-Budget ~4 KB**: 4133B ok, 7388B scheitert. loadPoster() sucht
     clientseitig groesste Kombination Groesse x Stufen unter 4000B, sendet
     EINMAL (kein Kalibrier-Loop ueber BLE).
  3. **Uebergrosse Sends verklemmen den BLE-Bildkanal**: danach scheitern
     auch kleine, vorher funktionierende Sends - bis Even-App-Neustart +
     Bluetooth aus/an. Nie uebers Budget senden.
  Pipeline = weather-even-g2-Muster: canvas.toDataURL('image/png') -> atob ->
  number[], Send direkt nach dem Rebuild, keine Delays/Retries noetig.
  Evens offizielles sample.png ist ein 16-Bit-PNG und wird abgelehnt
  (unbrauchbare Referenz).
- Plakat-URLs: `film.poster_proxy_url` (`/api/v1/films/{id}/poster`, streamt
  MIT `ACAO *`) nutzen; das statische `film.poster_url` (`/storage/posters`)
  sendet KEIN CORS (nur Fallback).
- LISTEN: Firmware-Limit 20 Eintraege; nach jedem Listenaufbau feuert die
  Firmware einen AUTO-SELECT auf Index 0 (im Protobuf ohne Index, von einem
  echten Tipp auf Zeile 0 nicht unterscheidbar). Loesung: Zeile 0 jeder Liste
  ist eine No-Op-Kopfzeile ("- Spielstaette waehlen -", "- Programm x/y -");
  echte Eintraege ab Index 1. Programm blaettert mit 12 Filmen/Seite
  ("<< zurueck"/">> weiter"-Zeilen); rebuild-Ergebnis wird geprueft
  (false -> Fehlerseite statt Schwarzbild).
- Detail ist PAGINIERT: Text-Container scrollen auf der Brille NICHT (nur im
  Simulator), lange Inhaltsangaben kommen als Seiten. Seite 0 = Kopf
  (+ Plakat, falls aktiv), danach Inhaltsangabe (descriptionPages).
  Einfachtipp = weiter, Doppeltipp = zurueck, Swipe -> textEvent
  SCROLL_TOP(1)/SCROLL_BOTTOM(2) blaettert ebenfalls.
- G2-Schrift rendert Umlaute/`ß` korrekt (im Simulator geprueft) -> Film-Daten
  unveraendert; eigene UI-Chrome in ae/oe/ue (Linien-Konvention).
- Klicks auf Text-Container kommen als `sysEvent` (nicht `textEvent`);
  Protobuf laesst Null-Werte weg -> `eventType ?? 0`.
- Bei Dev-Reload lehnt der Host ein zweites createStartUpPageContainer als
  "invalid" (1) ab -> Renderer faellt dann auf rebuildPageContainer zurueck.
