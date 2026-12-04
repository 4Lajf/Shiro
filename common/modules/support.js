// feature support list, overridden per environment, global

export const SUPPORTS = {
  offscreenRender: true,
  update: true,
  angle: true,
  doh: true,
  discord: true,
  keybinds: true,
  isAndroid: false,
  // An Android TV, where episodes are streamed and nothing played is kept (owner rule R528, review of 4 Dec): never on a PC.
  isTV: false,
  maxSeeding: 10,
  externalPlayer: true,
  permamentNAT: true
}
