/**
 * A release the app holds that its site removed (security audit 2026-11-11, row 6; owner: "yesz" to "the app stops sharing a
 * release that was removed from Nyaa"). A removed release is the site's own word that something was wrong with it: a fake under a
 * known group's name, malware, a stolen account. The app then stops downloading and sharing it; its files stay on disk, and the
 * viewer is told once in one plain line. The viewer can resume it by hand, and the app does not stop it again after that.
 *
 * Two ways the app learns of a removal:
 * - the server's change file names it (`/latest.json` entry `{ kind: 'release-removed', anilistId, episode, btih, site, at }`, kept
 *   six hours; `release-restored` when the mark was wrong);
 * - for an app that was closed meanwhile: the server's existence check per held download (`GET /releases/{btih}/existence`,
 *   status 'deleted'), asked about every held download at start and once a day (sooner again after a check that left some out).
 * The server learns of a removal only when it asks the site itself (daily for recent releases, weekly for older ones), so either
 * way the app can be hours or days behind the site.
 *
 * Pure: the caller gives the held downloads, the pause, the line shown and what is remembered.
 */

import { HEX40 } from '../../lib/hash.js'

/**
 * A change-file entry that says a release was removed from its site, or found again.
 * @param {any} event
 * @returns {{ btih: string, site: string, restored: boolean } | null}
 */
export function removedRelease (event) {
  if (event?.kind !== 'release-removed' && event?.kind !== 'release-restored') return null
  const btih = String(event.btih || '').toLowerCase()
  if (!HEX40.test(btih)) return null
  return { btih, site: event.site === 'sukebei' ? 'sukebei' : 'nyaa', restored: event.kind === 'release-restored' }
}

/** How a site is named to the viewer. @param {string} site */
const siteName = (site) => site === 'sukebei' ? 'Sukebei' : 'Nyaa'

/**
 * The one line the viewer reads.
 * @param {{ name?: string | null, site: string }} o
 * @returns {{ title: string, description: string }}
 */
export function removedReleaseNotice ({ name, site }) {
  const what = String(name || '').trim() || 'One of your downloads'
  return {
    title: 'A download was stopped',
    description: `${what} was removed from ${siteName(site)}, so Shiro stopped downloading and sharing it. Its files are still on your disk; you can resume it from Downloads.`
  }
}

/**
 * The line for a download that is not running (it sits finished, or paused): there is nothing to stop, and nothing is deleted.
 * @param {{ name?: string | null, site: string }} o
 * @returns {{ title: string, description: string }}
 */
export function removedIdleNotice ({ name, site }) {
  const what = String(name || '').trim() || 'One of your downloads'
  return {
    title: 'A download was removed from its site',
    description: `${what} was removed from ${siteName(site)} after you got it. Nothing was deleted: it is still on your disk and in Downloads, where its row says so.`
  }
}

/** How many held downloads the catch-up check asks about before it rests. */
export const CHECK_ROUND = 50
/** No answer (`existence` rejects) this many times in a row: the server is not there, and the check ends until the next one. */
export const NO_ANSWER_STOP = 5

/**
 * The watch over the downloads the app holds.
 *
 * Nothing here is final in silence (owner 2026-11-11: "doing anything as final is scary"; security audit 2026-11-12):
 * - a release is remembered as stopped only once its pause happened. A pause that failed (`pause` throws or gives `false`) is
 *   tried again at the next announcement or check;
 * - the catch-up check asks about every held download, not the first 50: in rounds of `CHECK_ROUND` with a rest between them,
 *   the ones not known to be from a trusted uploader first. A check that ends early (the app is closed, the server stops
 *   answering) goes on after the last download it got an answer about.
 *
 * @param {{
 *   held: () => Array<{ infoHash?: string, name?: string, trusted?: boolean }>,
 *   pause: (hash: string) => any,
 *   tell: (notice: { title: string, description: string }) => any,
 *   handled?: { has: (hash: string) => boolean, add: (hash: string) => void, delete: (hash: string) => void },
 *   marks?: { add: (hash: string, site: string) => void, delete: (hash: string) => void },
 *   place?: { get: () => string | null, set: (hash: string | null) => void }
 * }} o `held`: every download the app has, in any list; one with `idle: true` is not running (finished and not shared, or paused):
 *   it is told about and marked, never stopped. `handled`: the releases already stopped or told about once (kept across restarts).
 *   `marks`: the removed releases as the Downloads list reads them (removedMarks.js): each such row says so.
 *   `place`: the last download a check got an answer about (kept across restarts), null after a check that asked about all.
 */
export function createRemovedReleaseWatch ({ held, pause, tell, handled = new Set(), place = memoryPlace(), marks = null }) {
  /** The releases whose pause is under way: an announcement and a check at the same moment stop a download once. */
  const stopping = new Set()

  /** @param {{ btih: string, site: string, restored?: boolean }} removed */
  async function onRemoved (removed) {
    if (!removed || !HEX40.test(String(removed.btih || ''))) return 'ignored'
    if (removed.restored) {
      // Found again on its site: nothing is resumed by itself, a later removal counts anew, and its row no longer says removed.
      handled.delete(removed.btih)
      marks?.delete(removed.btih)
      return 'restored'
    }
    if (handled.has(removed.btih) || stopping.has(removed.btih)) return 'already'
    const download = (held() || []).find((entry) => String(entry?.infoHash || '').toLowerCase() === removed.btih)
    if (!download) return 'not-held'
    if (download.idle === true) {
      // Not running: nothing to stop and nothing deleted. The viewer is told once and the row carries the line from now on.
      handled.add(removed.btih)
      marks?.add(removed.btih, removed.site)
      await tell(removedIdleNotice({ name: download.name, site: removed.site }))
      return 'told'
    }
    stopping.add(removed.btih)
    try {
      if (await pause(removed.btih) === false) return 'not-stopped'
      handled.add(removed.btih)
    } catch {
      return 'not-stopped'
    } finally {
      stopping.delete(removed.btih)
    }
    marks?.add(removed.btih, removed.site)
    await tell(removedReleaseNotice({ name: download.name, site: removed.site }))
    return 'stopped'
  }

  /**
   * For an app that was closed when a removal was announced: ask the server about every held download, one at a time. Only a
   * confirmed 'deleted' stops a download; no answer or an unknown one changes nothing. No answer is `existence` rejecting: that
   * download is asked about again soon. An answer that says nothing (null, or no status: the server does not know the release)
   * is an answer, and waits for the next daily check.
   * @param {{
   *   existence: (btih: string, maxAgeSeconds?: number) => Promise<{ status?: string | null } | null>,
   *   limit?: number, maxAgeSeconds?: number, rest?: () => any, isTrusted?: (btih: string) => boolean
   * }} o `limit`: how many are asked before `rest` is awaited. `isTrusted`: what else is known of a download's uploader.
   * @returns {Promise<{ asked: number, stopped: number, left: number }>} `left`: the downloads this check did not settle (no
   *   answer, or removed and the pause did not happen); above 0 the next check should come soon
   */
  async function checkHeld ({ existence, limit = CHECK_ROUND, maxAgeSeconds = 86_400, rest = () => {}, isTrusted = () => false }) {
    /** @type {Map<string, boolean>} */
    const trusted = new Map()
    for (const entry of held() || []) {
      const hash = String(entry?.infoHash || '').toLowerCase()
      if (HEX40.test(hash) && !handled.has(hash) && !trusted.has(hash)) trusted.set(hash, entry?.trusted === true || isTrusted(hash) === true)
    }
    const order = [...[...trusted.keys()].filter((hash) => !trusted.get(hash)), ...[...trusted.keys()].filter((hash) => trusted.get(hash))]
    const from = order.indexOf(String(place.get() || '')) + 1
    const hashes = [...order.slice(from), ...order.slice(0, from)]
    const round = Math.max(1, Math.floor(limit) || CHECK_ROUND)
    let asked = 0
    let stopped = 0
    let settled = 0
    let silent = 0
    for (const btih of hashes) {
      if (asked && asked % round === 0) await rest()
      let answer = null
      let answered = true
      try { answer = await existence(btih, maxAgeSeconds) } catch { answered = false }
      asked++
      if (!answered) {
        if (++silent >= NO_ANSWER_STOP) break
        continue
      }
      silent = 0
      place.set(btih)
      const did = answer?.status === 'deleted' ? await onRemoved({ btih, site: answer?.site === 'sukebei' ? 'sukebei' : 'nyaa' }) : null
      if (did === 'stopped') stopped++
      if (did !== 'not-stopped') settled++
    }
    const left = hashes.length - settled
    if (!left) place.set(null)
    return { asked, stopped, left }
  }

  return { onRemoved, checkHeld }
}

/** A place kept for this run only. */
function memoryPlace () {
  let last = null
  return { get: () => last, set: (hash) => { last = hash } }
}

/**
 * A pause that is seen to have happened. The engine takes a pause as a message and answers nothing, so its lists are read
 * afterwards: the download is stopped once no list shows it running.
 * @param {{ ask: () => any, running: () => boolean, waitMs?: number, stepMs?: number, sleep?: (ms: number) => Promise<any> }} o
 *   `running`: whether a list still shows the download downloading or sharing
 * @returns {Promise<boolean>} false when it still runs after `waitMs`
 */
export async function pauseAndSee ({ ask, running, waitMs = 15_000, stepMs = 250, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  await ask()
  for (let waited = 0; ; waited += stepMs) {
    if (!running()) return true
    if (waited >= waitMs) return false
    await sleep(stepMs)
  }
}

/**
 * Where the catch-up check got to, kept in the app's own storage.
 * @param {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void } | null | undefined} storage
 * @param {string} [key]
 */
export function storedPlace (storage, key = 'removedReleasesLastAsked') {
  let last = null
  try { const kept = String(storage?.getItem(key) || ''); last = HEX40.test(kept) ? kept : null } catch { last = null }
  return {
    get: () => last,
    set: (hash) => { last = hash && HEX40.test(hash) ? hash : null; try { storage?.setItem(key, last || '') } catch { /* storage full or absent: kept for this run only */ } }
  }
}

/**
 * The stopped releases, kept in the app's own storage so a download the viewer resumed is not stopped again at the next start.
 * @param {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void } | null | undefined} storage
 * @param {string} [key]
 */
export function storedHandled (storage, key = 'removedReleasesHandled') {
  const read = () => {
    try { const list = JSON.parse(storage?.getItem(key) || '[]'); return Array.isArray(list) ? list.filter((hash) => HEX40.test(hash)) : [] } catch { return [] }
  }
  const write = (list) => { try { storage?.setItem(key, JSON.stringify(list.slice(-500))) } catch { /* storage full or absent: remembered for this run only */ } }
  let list = read()
  return {
    has: (hash) => list.includes(hash),
    add: (hash) => { if (!list.includes(hash)) { list = [...list, hash]; write(list) } },
    delete: (hash) => { if (list.includes(hash)) { list = list.filter((entry) => entry !== hash); write(list) } }
  }
}
