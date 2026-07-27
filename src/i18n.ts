// Zweisprachige UI-Texte (de/en), Muster wie weather-even-g2: Sprache einmal
// beim Start aus navigator.language ableiten (im Even-WebView = Systemsprache),
// Fallback Englisch, Override zum Testen per ?lang=de|en. Film-Daten aus der
// API bleiben unveraendert (deutsch); Eigennamen (Kino-Namen, "Dorfkino
// Neuendettelsau", "FSK") werden nicht uebersetzt.

export type Locale = 'de' | 'en'

const DICT: Record<Locale, Record<string, string>> = {
  de: {
    venueHeader: '- Spielstätte wählen -',
    allVenues: 'Alle Spielstätten',
    programHeader: '- Programm {p}/{n} -',
    rowBack: '<< zurück',
    rowNext: '>> weiter',
    noScreenings: 'Keine Vorstellungen',
    loading: 'Programm wird geladen ...',
    noneFound: 'Keine kommenden Vorstellungen gefunden.',
    errorTitle: 'FEHLER',
    errorHint: 'Tipp: erneut versuchen\nDoppeltipp: beenden',
    listError: 'LISTEN-FEHLER',
    listErrorBody: 'rebuild=false ({n} Zeilen)\n\nDoppeltipp: beenden',
    page: 'Seite {p}/{n}',
    imgLoading: 'Bild lädt ...',
    imgPrefix: 'Bild',
    tipNext: 'Tipp: weiter',
    tipBack: 'Doppeltipp: zurück',
    weekdays: 'So,Mo,Di,Mi,Do,Fr,Sa',
    phTagline: 'Das Dorfkino-Programm auf deiner Brille',
    phLoading: 'Programm wird geladen ...',
    phCount: '<b>{n} kommende Vorstellungen</b> &ndash; das volle Programm läuft auf der Brille.',
    phLoadError: 'Fehler beim Laden: {msg}',
    phNextSection: 'Nächste Vorstellungen',
    phControlsSection: 'Bedienung auf der Brille',
    phHints:
      '<b>Wischen</b> &ndash; Liste scrollen, Seiten blättern<br><b>Tippen</b> &ndash; auswählen / weiterlesen<br><b>Doppeltippen</b> &ndash; zurück / beenden',
    phFooter:
      'Daten: planer.dorfkino-im-buergertreff.de &middot; Spielstätten: Kino K7 und Kino im Bürgertreff',
  },
  en: {
    venueHeader: '- Select venue -',
    allVenues: 'All venues',
    programHeader: '- Programme {p}/{n} -',
    rowBack: '<< back',
    rowNext: '>> next',
    noScreenings: 'No screenings',
    loading: 'Loading programme ...',
    noneFound: 'No upcoming screenings found.',
    errorTitle: 'ERROR',
    errorHint: 'Tap: retry\nDouble-tap: exit',
    listError: 'LIST ERROR',
    listErrorBody: 'rebuild=false ({n} rows)\n\nDouble-tap: exit',
    page: 'Page {p}/{n}',
    imgLoading: 'Loading image ...',
    imgPrefix: 'Image',
    tipNext: 'Tap: more',
    tipBack: 'Double-tap: back',
    weekdays: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat',
    phTagline: 'Your village cinema programme on your glasses',
    phLoading: 'Loading programme ...',
    phCount: '<b>{n} upcoming screenings</b> &ndash; the full programme runs on your glasses.',
    phLoadError: 'Failed to load: {msg}',
    phNextSection: 'Next screenings',
    phControlsSection: 'Controls on the glasses',
    phHints:
      '<b>Swipe</b> &ndash; scroll lists, flip pages<br><b>Tap</b> &ndash; select / read on<br><b>Double-tap</b> &ndash; back / exit',
    phFooter:
      'Data: planer.dorfkino-im-buergertreff.de &middot; Venues: Kino K7 and Kino im Bürgertreff',
  },
}

function detect(): Locale {
  if (typeof window !== 'undefined') {
    const forced = new URLSearchParams(window.location.search).get('lang')
    if (forced === 'de' || forced === 'en') return forced
  }
  const lang = (typeof navigator !== 'undefined' && navigator.language) || 'en'
  return lang.split('-')[0].toLowerCase() === 'de' ? 'de' : 'en'
}

export const LOCALE: Locale = detect()

/** Text zu `key`, mit {platzhalter}-Ersetzung. Fehlender Key -> en -> Key. */
export function t(key: string, params?: Record<string, string | number>): string {
  const val = DICT[LOCALE][key] ?? DICT.en[key] ?? key
  if (!params) return val
  return val.replace(/\{(\w+)\}/g, (_, k) => (params[k] === undefined ? `{${k}}` : String(params[k])))
}

/** Lokalisierte Wochentags-Kuerzel (Index = Date.getUTCDay()). */
export function weekdays(): string[] {
  return t('weekdays').split(',')
}
