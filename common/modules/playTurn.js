/**
 * Which play the viewer asked for last. A play is counted when it is pressed; its link, a question or a PC being woken can take a while,
 * and what was opened since then stays. Every way to play takes a turn here. Pure.
 */
let last = 0
/** @type {() => any} the file the player holds first */
let playerFile = () => null

/** @param {() => any} read */
export function watchPlayerFile (read) { playerFile = read }

const nameOf = (file) => String(file?.fileHash || file?.url || file?.path || file?.name || '')

/**
 * @returns {{ isReplaced: () => boolean, isOvertaken: () => boolean }} `isOvertaken`: another play was asked for since; `isReplaced`: that,
 *   or something else was opened since. A saved file, or an episode of another device,
 *   that took no turn is told by the file it gave the player; the engine's own files (they name their download) came of a counted play.
 */
export function takePlayTurn () {
  const mine = ++last
  const before = nameOf(playerFile())
  const isOvertaken = () => mine !== last
  return {
    isOvertaken,
    isReplaced: () => {
      if (isOvertaken()) return true
      const file = playerFile()
      return !!file && !file.infoHash && nameOf(file) !== before
    }
  }
}
