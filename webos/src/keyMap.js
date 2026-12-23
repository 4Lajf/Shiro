/**
 * Pure LG webOS Magic Remote & IR remote keycode definitions and mapping.
 */
export const WEBOS_KEYS = Object.freeze({
  BACK: 461,
  PAUSE: 19,
  PLAY: 415,
  STOP: 413,
  REWIND: 412,
  FAST_FORWARD: 417,
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
  BLUE: 406
})

/**
 * Map an LG webOS hardware keyCode to a Shiru TV navigation or player transport action.
 * @param {number} keyCode
 * @param {{ inInput?: boolean, onPlayer?: boolean }} [ctx]
 * @returns {{ action: string, synthetic?: [string, string, number] } | null}
 */
export function mapWebOsKeyCode (keyCode, { inInput = false, onPlayer = false } = {}) {
  if (keyCode === WEBOS_KEYS.BACK) {
    return { action: 'back' }
  }
  if (inInput) return null
  switch (keyCode) {
    case WEBOS_KEYS.PLAY:
    case WEBOS_KEYS.PAUSE:
      return onPlayer ? { action: 'synthetic', synthetic: [' ', 'Space', 32] } : null
    case WEBOS_KEYS.REWIND:
      return onPlayer ? { action: 'synthetic', synthetic: ['ArrowLeft', 'ArrowLeft', 37] } : null
    case WEBOS_KEYS.FAST_FORWARD:
      return onPlayer ? { action: 'synthetic', synthetic: ['ArrowRight', 'ArrowRight', 39] } : null
    case WEBOS_KEYS.STOP:
      return onPlayer ? { action: 'back' } : null
    default:
      return null
  }
}
