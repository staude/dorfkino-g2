// Handy-Seite (Flutter-WebView im Even Hub). Die Brille zeigt das eigentliche
// UI; diese Seite macht das WebView sinnvoll statt leer (Review-Anforderung):
// Kopf mit App-Identitaet, Live-Programmliste (gleiche Daten wie die Brille),
// Bedienhinweise. Farben/Typo nach den Even-Design-Guidelines (Phone-Side
// Tokens, hell/dunkel; Akzent #FEF991 sparsam, NIE das Brillen-Gruen).

import type { Screening } from './dorfkino'

const CSS = `
:root {
  --text: #232323;
  --text-dim: #7B7B7B;
  --bg: #FFFFFF;
  --surface: #EEEEEE;
  --accent: #FEF991;
}
@media (prefers-color-scheme: dark) {
  :root {
    --text: #FFFFFF;
    --text-dim: #8A8A8A;
    --bg: #111111;
    --surface: #1A1A1A;
  }
}
* { margin: 0; padding: 0; box-sizing: border-box; }
body {
  background: var(--bg);
  color: var(--text);
  font-family: "FK Grotesk Neue", -apple-system, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}
.wrap { max-width: 640px; margin: 0 auto; padding: 24px 20px 32px; }
.head { display: flex; align-items: center; gap: 12px; margin-bottom: 4px; }
.head svg { width: 40px; height: 40px; flex: none; color: var(--text); }
h1 { font-size: 24px; font-weight: 600; letter-spacing: -0.02em; }
.tagline { font-size: 13px; color: var(--text-dim); margin: 4px 0 24px; }
.status {
  background: var(--surface); border-radius: 12px; padding: 12px 16px;
  font-size: 13px; color: var(--text-dim); margin-bottom: 24px;
}
.status b { color: var(--text); font-weight: 500; }
.label {
  font-size: 11px; font-weight: 500; letter-spacing: 0.04em;
  text-transform: uppercase; color: var(--text-dim); margin-bottom: 8px;
}
.rows { display: flex; flex-direction: column; gap: 8px; margin-bottom: 24px; }
.row {
  background: var(--surface); border-radius: 12px; padding: 12px 16px;
  display: flex; gap: 12px; align-items: baseline;
}
.row .when { font-size: 13px; color: var(--text-dim); white-space: nowrap; flex: none; width: 96px; }
.row .title { font-size: 16px; font-weight: 500; letter-spacing: -0.01em; }
.row .venue { font-size: 13px; color: var(--text-dim); }
.hints { font-size: 13px; color: var(--text-dim); line-height: 1.7; margin-bottom: 24px; }
.hints b { color: var(--text); font-weight: 500; }
.foot { font-size: 11px; color: var(--text-dim); }
`

// Projektor-Silhouette (gleiche Formsprache wie das App-Icon), currentColor.
const ICON_SVG = `
<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path d="M5 1a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2.5A1.5 1.5 0 1 1 5 6.5 1.5 1.5 0 0 1 5 3.5z"/>
  <path d="M13 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0 2a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/>
  <rect x="2" y="11" width="13" height="8"/>
  <rect x="15" y="13" width="2" height="4"/>
  <path d="M18 13.5 23 10v10l-5-3.5z"/>
  <rect x="4" y="20" width="8" height="2"/>
</svg>`

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

/** Wanduhrzeit aus der naiven Epoche (siehe dorfkino.ts) -> "Fr 07.08. 15:00" */
function fmtWhen(s: Screening): string {
  if (!Number.isFinite(s.when)) return ''
  const d = new Date(s.when)
  const dd = String(d.getUTCDate()).padStart(2, '0')
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mi = String(d.getUTCMinutes()).padStart(2, '0')
  return `${WEEKDAYS[d.getUTCDay()]} ${dd}.${mm}. ${hh}:${mi}`
}

export interface PhoneUi {
  setStatus(text: string): void
  setScreenings(list: Screening[]): void
}

/** Baut die Handy-Seite in #app auf. Sofort aufrufen (vor dem Bridge-Await),
 *  damit das WebView nie leer ist. */
export function initPhoneUi(): PhoneUi {
  const app = document.querySelector<HTMLDivElement>('#app')
  if (!app) return { setStatus: () => {}, setScreenings: () => {} }

  const style = document.createElement('style')
  style.textContent = CSS
  document.head.appendChild(style)

  app.innerHTML = `
    <main class="wrap">
      <div class="head">${ICON_SVG}<h1>Dorfkino Neuendettelsau</h1></div>
      <p class="tagline">Das Dorfkino-Programm auf deiner Brille</p>
      <div class="status" id="ph-status">Programm wird geladen ...</div>
      <div class="label">N&auml;chste Vorstellungen</div>
      <div class="rows" id="ph-rows"></div>
      <div class="label">Bedienung auf der Brille</div>
      <p class="hints">
        <b>Wischen</b> &ndash; Liste scrollen, Seiten bl&auml;ttern<br>
        <b>Tippen</b> &ndash; ausw&auml;hlen / weiterlesen<br>
        <b>Doppeltippen</b> &ndash; zur&uuml;ck / beenden
      </p>
      <p class="foot">Daten: planer.dorfkino-im-buergertreff.de &middot; Spielst&auml;tten: Kino K7 und Kino im B&uuml;rgertreff</p>
    </main>`

  const statusEl = app.querySelector<HTMLDivElement>('#ph-status')!
  const rowsEl = app.querySelector<HTMLDivElement>('#ph-rows')!

  return {
    setStatus(text: string): void {
      statusEl.textContent = text
    },
    setScreenings(list: Screening[]): void {
      statusEl.innerHTML = `<b>${list.length} kommende Vorstellungen</b> &ndash; das volle Programm l&auml;uft auf der Brille.`
      rowsEl.innerHTML = list
        .slice(0, 10)
        .map(
          (s) => `
          <div class="row">
            <span class="when">${fmtWhen(s)}</span>
            <span><span class="title">${escapeHtml(s.film.title)}</span><br>
            <span class="venue">${escapeHtml(s.cinemaLabel)}</span></span>
          </div>`,
        )
        .join('')
    },
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
}
