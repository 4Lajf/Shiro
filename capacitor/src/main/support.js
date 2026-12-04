// feature support list, overridden per environment, capacitor

export const SUPPORTS = {
  offscreenRender: false,
  update: false,
  angle: false,
  doh: false,
  discord: false,
  keybinds: typeof navigator !== 'undefined' && /TV|Leanback|AFT/i.test(navigator.userAgent),
  isAndroid: true,
  // An Android TV (its browser names itself one, or the screen has neither hover nor a pointer: a remote): episodes are streamed
  // there and nothing played is kept (owner rule R528, review of 4 Dec). The torrent engine reads this file outside the page,
  // where there is no matchMedia (and maybe no navigator), so both are looked for first.
  isTV: typeof navigator !== 'undefined' && (/TV|Leanback|AFT/i.test(navigator.userAgent) || (typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: none)').matches)),
  maxSeeding: 10,
  externalPlayer: false,
  permamentNAT: false // no way of safely closing app
}
