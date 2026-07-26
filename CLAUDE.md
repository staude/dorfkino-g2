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
- Zeiten kommen als UTC (`+00:00`), Anzeige lokal (Europe/Berlin).
- Plakate: 4-Bit-Graustufen ueber ImageContainer (max. 288 x 144) +
  updateImageRawData; der Host macht das finale gray4. DEFAULT AN
  (mit `?posters=0` abschaltbar). Geladen wird `film.poster_proxy_url`
  (`/api/v1/films/{id}/poster`) - streamt durch die API MIT `ACAO *`, daher aus
  der WebView per fetch lesbar. Das statische `film.poster_url`
  (`/storage/posters`) sendet KEIN CORS und dient nur als Fallback. Kontrast/
  Gamma am besten auf echter Brille tunen (Simulator rendert nur Lit-Maske).
- Text-Container scrollen per Swipe (Detailseite laesst lange Inhaltsangaben
  scrollen); Einfach-/Doppeltipp bleiben fuer Navigation.
- G2-Schrift rendert Umlaute/`ß` korrekt (im Simulator geprueft) -> Film-Daten
  unveraendert; eigene UI-Chrome in ae/oe/ue (Linien-Konvention).
- Klicks auf Text-Container kommen als `sysEvent` (nicht `textEvent`);
  Protobuf laesst Null-Werte weg -> `eventType ?? 0`.
- Bei Dev-Reload lehnt der Host ein zweites createStartUpPageContainer als
  "invalid" (1) ab -> Renderer faellt dann auf rebuildPageContainer zurueck.
