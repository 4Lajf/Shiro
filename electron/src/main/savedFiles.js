/**
 * What came of a file the page saves (common/modules/exportFile.js): there, the save window closed, or not written. The page itself is
 * told nothing of it, and said "exported" while the save window was still open.
 *
 * No `electron` import: the window's contents are passed in.
 * @param {import('electron').WebContents} contents
 */
export function tellSavedFiles (contents) {
  contents.session.on('will-download', (_event, item, source) => {
    if (source !== contents) return
    const url = item.getURL()
    let isTold = false
    const tell = (state) => {
      if (isTold || contents.isDestroyed()) return
      isTold = true
      const detail = JSON.stringify({ url, state, path: state === 'completed' ? item.getSavePath() : '' })
      contents.executeJavaScript(`window.dispatchEvent(new CustomEvent('shiro-file-saved', { detail: ${detail} }))`).catch(() => {})
    }
    // A full or write-protected disk only interrupts it: it would wait to be resumed, without an end.
    item.on('updated', (_e, state) => {
      if (state !== 'interrupted') return
      tell(state)
      item.cancel()
    })
    item.once('done', (_e, state) => tell(state))
  })
}
