/**
 * The app's side of the wrong-link report (linkMismatchReportCore.js has the rules): sent through the connected release
 * server's client, remembered in this install's own storage.
 */
import { releaseIndexClient } from './releaseIndexClient.js'
import { createMismatchReporter } from './linkMismatchReportCore.js'
import { noteLinkMismatch } from './linkMismatch.js'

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

/**
 * A download the app started by itself met a link that answered with another file (open work 8.40, R132): the release's row
 * says so in the release window as after a click (no pop-up: nobody clicked), and the server is told as a click tells it.
 * `resolved` is what torrentPayload.js's resolveVerifiedTorrentStagePayload gave back; `hash` the picked release's fingerprint.
 * Never throws: the download goes on whatever happens here.
 * @param {{ mismatches?: Array<{ url: string, got: string | null }> } | null | undefined} resolved
 * @param {string} hash
 * @returns {import('./linkMismatch.js').LinkMismatch | null} the mismatch told of, or null
 */
export function tellLinkMismatch (resolved, hash) {
  const wrong = resolved?.mismatches?.[0]
  const expected = String(hash || '').toLowerCase()
  if (!wrong?.url || !expected) return null
  const mismatch = { link: wrong.url, got: wrong.got ?? null, expected }
  try { noteLinkMismatch(mismatch) } catch {}
  try { reportLinkMismatch(mismatch) } catch {}
  return mismatch
}
