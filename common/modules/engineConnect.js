/**
 * Connect the window to the torrent engine and keep trying until it answers.
 *
 * The old loop gave up after a fixed number of tries (8 at start, 5 after a crash) and told the viewer to restart the app. On a
 * busy PC the engine needs 40-60 s to come back after a crash, longer than those tries: the app then stayed without an engine
 * although the engine did start (seen three times in a row on 2026-11-10). Now the notice is shown once after `noticeAfter` failed
 * tries, the tries go on, and the notice is taken down when the engine answers.
 *
 * One connect runs at a time: a second call while one is running returns the running one.
 *
 * @param {object} o
 * @param {() => Promise<any>} o.request one try; rejects when the engine did not answer
 * @param {(ms: number) => Promise<void>} [o.sleep]
 * @param {() => void} [o.onNotice] shown once, after `noticeAfter` failed tries in a row
 * @param {() => void} [o.onUp] called when the engine answers after a notice was shown
 * @param {(error: any, tries: number) => void} [o.onFail] every failed try
 */
export function makeEngineConnect ({ request, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), onNotice = () => {}, onUp = () => {}, onFail = () => {} }) {
  let running = null
  /** @param {number} [noticeAfter] */
  function connect (noticeAfter = 8) {
    if (running) return running
    running = (async () => {
      let told = false
      for (let tries = 1; ; tries++) {
        try {
          await request()
          if (told) onUp()
          return true
        } catch (error) {
          onFail(error, tries)
          if (tries >= noticeAfter && !told) {
            told = true
            onNotice()
          }
          // Quick first tries (0.4 s, 0.8 s, ...), then every 3 s; once the notice is up, every 5 s.
          await sleep(told ? 5000 : Math.min(3000, 400 * tries))
        }
      }
    })().finally(() => { running = null })
    return running
  }
  return { connect, get connecting () { return !!running } }
}
