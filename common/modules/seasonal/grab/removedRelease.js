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
 *   status 'deleted'), asked at start and once a day.
 * The server learns of a removal only when it asks the site itself (daily for recent releases, weekly for older ones), so either
 * way the app can be hours or days behind the site.
 *
 * Pure: the caller gives the held downloads, the pause, the line shown and what is remembered.
 */

const HEX40 = /^[0-9a-f]{40}$/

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
    description: `${what} was removed from ${siteName(site)}, so Shiru stopped downloading and sharing it. Its files are still on your disk; you can resume it from Downloads.`
  }
}

/**
 * The watch over the downloads the app holds.
 * @param {{
 *   held: () => Array<{ infoHash?: string, name?: string }>,
 *   pause: (hash: string) => any,
 *   tell: (notice: { title: string, description: string }) => any,
 *   handled?: { has: (hash: string) => boolean, add: (hash: string) => void, delete: (hash: string) => void }
 * }} o `held`: every download the app has, in any list. `handled`: the releases already stopped once (kept across restarts).
 */
export function createRemovedReleaseWatch ({ held, pause, tell, handled = new Set() }) {
  /** @param {{ btih: string, site: string, restored?: boolean }} removed */
  async function onRemoved (removed) {
    if (!removed || !HEX40.test(String(removed.btih || ''))) return 'ignored'
    if (removed.restored) {
      // Found again on its site: nothing is resumed by itself, and a later removal counts anew.
      handled.delete(removed.btih)
      return 'restored'
    }
    if (handled.has(removed.btih)) return 'already'
    const download = (held() || []).find((entry) => String(entry?.infoHash || '').toLowerCase() === removed.btih)
    if (!download) return 'not-held'
    handled.add(removed.btih)
    await pause(removed.btih)
    await tell(removedReleaseNotice({ name: download.name, site: removed.site }))
    return 'stopped'
  }

  /**
   * For an app that was closed when a removal was announced: ask the server about the held downloads, newest first, at most
   * `limit`, one at a time. Only a confirmed 'deleted' stops a download; no answer or an unknown one changes nothing.
   * @param {{ existence: (btih: string, maxAgeSeconds?: number) => Promise<{ status?: string | null } | null>, limit?: number, maxAgeSeconds?: number }} o
   * @returns {Promise<{ asked: number, stopped: number }>}
   */
  async function checkHeld ({ existence, limit = 50, maxAgeSeconds = 86_400 }) {
    const hashes = [...new Set((held() || []).map((entry) => String(entry?.infoHash || '').toLowerCase()).filter((hash) => HEX40.test(hash) && !handled.has(hash)))].slice(0, limit)
    let stopped = 0
    for (const btih of hashes) {
      let answer = null
      try { answer = await existence(btih, maxAgeSeconds) } catch { answer = null }
      if (answer?.status === 'deleted' && await onRemoved({ btih, site: 'nyaa' }) === 'stopped') stopped++
    }
    return { asked: hashes.length, stopped }
  }

  return { onRemoved, checkHeld }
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
