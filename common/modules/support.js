// feature support list, overridden per environment, global

const devEmulate = process.env.NODE_ENV === 'development' && typeof window !== 'undefined'
  ? (window.common?.getPlatformInfo?.()?.emulate || '')
  : ''
const emulateMobile = devEmulate === 'mobile'
const emulateTV = devEmulate === 'tv'
const emulateAndroid = emulateMobile || emulateTV

export const SUPPORTS = {
  update: !emulateAndroid,
  angle: !emulateAndroid,
  doh: !emulateAndroid,
  discord: !emulateAndroid,
  keybinds: !emulateMobile,
  isAndroid: emulateAndroid,
  // An Android TV, where episodes are streamed and nothing played is kept (owner rule R528, review of 4 Dec): never on a PC.
  isTV: emulateTV,
  isPhone: emulateMobile,
  isWebOS: false,
  html5Player: false,
  maxSeeding: 10,
  externalPlayer: !emulateAndroid,
  permamentNAT: !emulateAndroid
}
