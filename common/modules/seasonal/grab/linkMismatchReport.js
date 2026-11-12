/**
 * The app's side of the wrong-link report (linkMismatchReportCore.js has the rules): sent through the connected release
 * server's client, remembered in this install's own storage.
 */
import { releaseIndexClient } from './releaseIndexClient.js'
import { createMismatchReporter } from './linkMismatchReportCore.js'

const SENT_KEY = 'shiru.linkMismatchReports'

const reporter = createMismatchReporter({
  post: (btih, body) => releaseIndexClient()?.postLinkMismatch?.(btih, body),
  load: () => { try { return JSON.parse(localStorage.getItem(SENT_KEY) || '{}') } catch { return {} } },
  save: (sent) => { try { localStorage.setItem(SENT_KEY, JSON.stringify(sent)) } catch {} }
})

/**
 * Tell the release server, once, that this release's link answered with another file. Nothing when no server is connected.
 * @param {import('./linkMismatch.js').LinkMismatch | null | undefined} mismatch
 */
export function reportLinkMismatch (mismatch) {
  if (!releaseIndexClient()) return false
  return reporter.report(mismatch)
}
