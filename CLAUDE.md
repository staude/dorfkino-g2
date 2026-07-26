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
- Plakate ueber ImageContainer + updateImageRawData. DEFAULT AN (mit
  `?posters=0` abschaltbar). Geladen wird `film.poster_proxy_url`
  (`/api/v1/films/{id}/poster`) - streamt durch die API MIT `ACAO *`, daher aus
  der WebView per fetch lesbar. Das statische `film.poster_url`
  (`/storage/posters`) sendet KEIN CORS und dient nur als Fallback.
  poster.ts: Plakat -> Kontrast + Floyd-Steinberg auf 16 Stufen -> mit
  **upng-js** als 16-Farben-4-Bit-INDEX-PNG (`UPNG.encode([rgba],w,h,16)`).
  WICHTIG: die Firmware dekodiert NUR Index-PNG; ein Truecolor-PNG aus
  canvas.toBlob() erscheint auf der Brille als Rauschen (im Simulator nicht!).
- BILD-GROESSE: echte G2-Grenze ist Breite 20..200 x Hoehe **20..100** (NICHT
  die 288x144 aus der SDK-Doku). Ein zu hohes Bild -> `sendFailed`. Plakat daher
  64x100. Die Detail-Statuszeile zeigt das updateImageRawData-Ergebnis; bei
  `sendFailed` wird einmal wiederholt.
- Detail ist PAGINIERT: Text-Container scrollen auf der Brille NICHT, lange
  Inhaltsangaben muessen als Seiten kommen. Seite 0 = Kopf + Plakat, danach
  Inhaltsangabe (descriptionPages). Einfachtipp = weiter, Doppeltipp = zurueck,
  Swipe -> textEvent SCROLL_TOP(1)/SCROLL_BOTTOM(2) blaettert ebenfalls.
- Text-Container scrollen per Swipe (Detailseite laesst lange Inhaltsangaben
  scrollen); Einfach-/Doppeltipp bleiben fuer Navigation.
- G2-Schrift rendert Umlaute/`ß` korrekt (im Simulator geprueft) -> Film-Daten
  unveraendert; eigene UI-Chrome in ae/oe/ue (Linien-Konvention).
- Klicks auf Text-Container kommen als `sysEvent` (nicht `textEvent`);
  Protobuf laesst Null-Werte weg -> `eventType ?? 0`.
- Bei Dev-Reload lehnt der Host ein zweites createStartUpPageContainer als
  "invalid" (1) ab -> Renderer faellt dann auf rebuildPageContainer zurueck.
