/**
 * When the app's window opens for the first time. It opens by itself once its page is drawn, except in an app started minimized
 * (with the system, or woken for a TV or phone): there it stays hidden until somebody asks for it. Every way of asking (the tray, a
 * second start, a notification, a link, the Mac's dock) used to do nothing in such an app, which could only be quit.
 * Selftest: workerExit.selftest.mjs.
 * @param {boolean} startMinimized
 */
export function createWindowShow (startMinimized) {
  let drawn = false
  let asked = false
  return {
    /** The page is drawn. @returns {boolean} whether the window opens now: not started minimized, or already asked for */
    pageDrawn () {
      drawn = true
      const opens = !startMinimized || asked
      asked = false
      return opens
    },
    /** Somebody asks for the window. @returns {boolean} whether it opens now; before the page is drawn it opens with it */
    ask () {
      if (!drawn) asked = true
      return drawn
    }
  }
}
