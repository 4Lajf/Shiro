/**
 * The "wrong episode" report to the release server (owner 2026-11-13, R346: "only locally but logged in the sever to put in a
 * future admin console"). The mark is this install's own (wrongEpisode.js); the report only tells the server's log which download
 * was marked as not which episode of which show, and the app's version. Nothing about the viewer is sent. The answer changes
 * nothing here, and a failure is not shown.
 *
 * Pure: the request and the version are given (wrongEpisodeReport.js wires them).
 */

/** The version as the server takes it: letters, digits, dots, plus and minus, at most 24 characters; else left out. */
const APP = /^[A-Za-z0-9.+-]{1,24}$/

/** @param {unknown} version @returns {string | null} */
export function reportVersion (version) {
  const v = typeof version === 'string' ? version.trim() : ''
  return APP.test(v) ? v : null
}

/**
 * The body of one report, or null when the mark cannot be reported (no download fingerprint, no show or episode).
 * @param {{ hash?: string, mediaId?: number, episode?: number }} mark @param {unknown} version
 * @returns {{ btih: string, body: { anilistId: number, episode: number, appVersion: string | null } } | null}
 */
export function wrongEpisodeReport ({ hash, mediaId, episode } = {}, version = null) {
  const btih = String(hash || '').trim().toLowerCase()
  const anilistId = Number(mediaId)
  const ep = Number(episode)
  if (!/^[a-f0-9]{40}$/.test(btih) || !Number.isSafeInteger(anilistId) || anilistId <= 0 || !Number.isSafeInteger(ep) || ep <= 0) return null
  return { btih, body: { anilistId, episode: ep, appVersion: reportVersion(version) } }
}

/**
 * @param {{ post: ((btih: string, body: any) => Promise<boolean> | boolean | undefined) | null, version: () => Promise<unknown> | unknown }} deps
 *   `post`: the connected server's `postWrongEpisode`, or null when none is connected
 */
export function createWrongEpisodeReporter ({ post, version }) {
  return {
    /**
     * Send one report for one marked download. Never rejects: false when nothing was sent or the server did not take it.
     * @param {{ hash?: string, mediaId?: number, episode?: number }} mark
     */
    async send (mark) {
      try {
        const send = post
        if (!send) return false
        let v = null
        try { v = await version() } catch {}
        const report = wrongEpisodeReport(mark, v)
        if (!report) return false
        return !!(await send(report.btih, report.body))
      } catch {
        return false
      }
    }
  }
}
