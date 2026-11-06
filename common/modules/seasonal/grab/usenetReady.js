/**
 * Whether NZB candidates can actually be downloaded with the current settings.
 *
 * Indexers (aniNZB / ameNZB) can be on while SABnzbd/NZBGet and the built-in NNTP
 * provider are unconfigured. Picking those NZBs used to claim the episode and then
 * fail at enqueue — and the download matrix scored them as selection failures.
 */
import { servedNzbUrl } from './usenetIndexers.js'

/**
 * @param {import('../types.js').SeasonalSettings['usenet'] | null | undefined} usenet
 * @returns {boolean}
 */
export function usenetDownloadReady (usenet) {
  if (!usenet?.enabled) return false
  const key = String(usenet.clientApiKey || '').trim()
  const url = String(usenet.clientUrl || '').trim()
  if (key && url) return true
  const provider = usenet.provider || {}
  const host = String(provider.host || '').trim()
  const user = String(provider.user || '').trim()
  // Password may be empty on some providers; host + user is the minimum to dial NNTP.
  return !!(host && user)
}

/**
 * Why this viewer cannot download a Usenet post the release index served (port audit 9 G1/G3), or null when it can:
 * - `usenet_not_ready`: Usenet is off, or no download client is set up (`usenetDownloadReady`), so enqueue would fail every poll;
 * - `usenet_key_missing`: the post is on an indexer that needs the viewer's own key (ameNZB) and none is set, so no link can be
 *   built (`servedNzbUrl`). Only the key's presence is read; the key never leaves the settings.
 * An NZB item with its own link (`nzbUrl` / `link`) needs no built link.
 * @param {{ nzb?: any, nzbUrl?: string, link?: string } | null | undefined} item a served NZB item (`releaseIndexSearch.js`, `itemOfRankRow`)
 * @param {any} usenet `settings.seasonal.usenet`
 * @returns {'usenet_not_ready' | 'usenet_key_missing' | null}
 */
export function nzbBlockedReason (item, usenet) {
  if (!usenetDownloadReady(usenet)) return 'usenet_not_ready'
  if (item?.nzbUrl || item?.link) return null
  return servedNzbUrl(item?.nzb, usenet) ? null : 'usenet_key_missing'
}

/**
 * Why a release in the search modal cannot be downloaded over Usenet here, in the card's plain words (owner 2026-11-06: "Usenet should
 * still answer but the app failing every check is a bug becuase that cant be downloaded without creds and app should know about it but
 * it should not impede the display of such media"), or null when it can: the row stays listed, its chip says what is missing, and its
 * Usenet download is refused with these words. A torrent row is never blocked (its Usenet copy is the card's second route).
 * @param {{ kind?: string, nzb?: any, nzbUrl?: string, link?: string } | null | undefined} row a modal row (rankedModal.js `modalRowOf`)
 * @param {any} usenet `settings.seasonal.usenet`
 * @returns {{ reason: 'usenet_not_ready' | 'usenet_key_missing', label: string } | null}
 */
export function nzbRowBlocked (row, usenet) {
  if (row?.kind !== 'nzb') return null
  const reason = nzbBlockedReason(row, usenet)
  if (!reason) return null
  if (reason === 'usenet_not_ready') return { reason, label: 'Needs Usenet set up' }
  return { reason, label: String(row?.nzb?.indexer || '').toLowerCase() === 'amenzb' ? 'Needs your ameNZB key' : 'Needs your indexer key' }
}
