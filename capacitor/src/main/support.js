// feature support list, overridden per environment, capacitor

// A TV's browser name: whole words only ("Leanback", which the app adds on any TV Android reports, "Android TV", a Fire TV's "AFT..."
// model, a lone "TV"), so a phone whose model merely contains the letters (au's HTV33) is not taken for a TV (review of 4 Dec).
export const TV_AGENT = /Leanback|Android TV|\bAFT[A-Z]|\bTV\b/

// An Android TV (its browser names itself one, or the screen has neither hover nor a pointer: a remote): episodes are streamed
// there and nothing played is kept (owner rule R528, review of 4 Dec). The torrent engine reads this file outside the page,
// where there is no matchMedia (and maybe no navigator), so both are looked for first.
const isTV = typeof navigator !== 'undefined' && (TV_AGENT.test(navigator.userAgent) || (typeof document !== 'undefined' && !!document.documentElement?.classList?.contains('tv')) || (typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: none)').matches))

export const SUPPORTS = {
  offscreenRender: false,
  update: false,
  angle: false,
  doh: false,
  discord: false,
  keybinds: isTV,
  isAndroid: true,
  isTV,
  isPhone: !isTV,
  maxSeeding: 10,
  externalPlayer: false,
  permamentNAT: false // no way of safely closing app
}
