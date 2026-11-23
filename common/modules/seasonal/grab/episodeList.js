/**
 * The release window's list of one episode, ordered in the app (owner 2026-11-12: "do re-ordering on the client").
 *
 * The server publishes ONE list per episode (`<episode>.list.json`): every release it found, with its facts, proofs and its
 * default order. Here that file is read, put in this viewer's order by the shared ordering rules (`order`: defaults to
 * `orderListFile`), and laid out for the window (orderedList.js). The server is asked for no list: with the file in hand
 * nothing is requested, whatever the viewer's settings are. An episode that has no file yet is asked for ONCE (the server then
 * makes it, as for any episode it has not looked at), and the file is read again when it is there.
 */
import { rankPrefsFor } from './rankPrefs.js'
import { listInOrder, downloadFromChoice } from './orderedList.js'
import { orderListFile, chooseListFileDownload } from './listOrderRules.js'
import { rankedModalView } from './rankedModal.js'
import { adultAllowed } from './sukebei.js'

/** The window's plain words when no list can be shown. */
export const LIST_MESSAGES = Object.freeze({
  unreachable: 'Shiru could not connect to the search service. Check your internet connection and try again.',
  looking: 'Shiru is still looking for downloads of this episode. Try again in a moment.',
  order: "Shiru could not put this episode's downloads in order. Try again in a moment."
})
/** How often the file is read in all while the server is making it, and the wait between two reads (seconds). */
export const LIST_MAX_READS = 10
export const LIST_WAIT_SECONDS = 20

/**
 * This viewer, as the ordering rules take it: the app's own settings in the shape the server's rules read them (the same
 * mapping the app used to send, rankPrefs.js), the group and copy the show was last taken in, the release last selected for
 * the episode, releases left out, the viewer's own recent seeder checks, and now.
 * @param {{ anilistId: number, seasonal?: any, app?: any, resolution?: string | null, lastUsed?: any, lastSelected?: string | null,
 *   excludeHashes?: string[], userInitiated?: boolean, checks?: Record<string, { seeders: number, at: number }>, now?: number }} o
 */
export function viewerOf ({ anilistId, seasonal = {}, app = {}, resolution = null, lastUsed = null, lastSelected = null, excludeHashes = [], userInitiated = false, checks = {}, now = Date.now() }) {
  const { lastUsed: used, lastSelected: selected, excludeHashes: left, userInitiated: byHand, ...settings } = rankPrefsFor({ anilistId, seasonal, app, resolution, lastUsed, lastSelected, excludeHashes, userInitiated })
  return {
    settings,
    lastUsed: used ? { group: used.group, ...(used.resolution ? { resolution: used.resolution } : {}), ...(used.bytesPerEpisode ? { bytesPerEpisode: used.bytesPerEpisode } : {}) } : null,
    lastSelected: selected?.hash ?? null,
    excludeHashes: left || [],
    seederChecks: checks && typeof checks === 'object' ? checks : {},
    userInitiated: byHand === true,
    now
  }
}

/**
 * The file in this viewer's order, laid out: the list the window's view and the automatic download read, or null when the
 * rules gave no order that fits the file (reported by the caller, never shown in part).
 * @param {any} file the published list @param {ReturnType<typeof viewerOf>} viewer
 * @param {(file: any, viewer: any) => any} [order] the shared ordering rules' entry point (defaults to `orderListFile`)
 */
export function orderedList (file, viewer, order = orderListFile) {
  let made = null
  try { made = order(file, viewer) } catch { made = null }
  return made ? listInOrder(file, made) : null
}

/**
 * The automatic download's choice for this viewer, from the file alone: what `rankedDeliveryFor` reads, or null when the
 * choice rules gave nothing that fits the file.
 * @param {any} file the published list @param {ReturnType<typeof viewerOf>} viewer
 * @param {(file: any, viewer: any) => any} [choose] the shared choice rules' entry point (defaults to `chooseListFileDownload`)
 */
export function chosenDownload (file, viewer, choose = chooseListFileDownload) {
  let made = null
  try { made = choose(file, viewer) } catch { made = null }
  return made ? downloadFromChoice(file, made) : null
}

/**
 * The window's list of one episode.
 * @param {{ client: { listFile: Function, prefetch?: Function } | null, order?: (file: any, viewer: any) => any, anilistId: number, episode: number,
 *   resolution?: string | null, seasonal?: any, app?: any, lastUsed?: any, lastSelected?: string | null, checks?: Record<string, any>,
 *   onLooking?: (seconds: number) => void, stillWanted?: () => boolean, wait?: (ms: number) => Promise<void>, fresh?: boolean, now?: number }} o
 *   `onLooking`: the episode has no file yet, the server was asked to make it and the app reads again in `seconds`;
 *   `stillWanted`: false once the window moved on (nothing more is read)
 * @returns {Promise<{ status: 'ok', view: ReturnType<typeof rankedModalView>, list: NonNullable<ReturnType<typeof listInOrder>>, source: 'file' }
 *   | { status: 'looking' | 'unreachable' | 'order', message: string }>}
 */
export async function loadEpisodeList ({ client, order = orderListFile, anilistId, episode, resolution = null, seasonal = {}, app = {}, lastUsed = null, lastSelected = null, checks = {}, onLooking = null, stillWanted = () => true, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), fresh = false, now = Date.now() }) {
  if (!client) return { status: 'unreachable', message: LIST_MESSAGES.unreachable }
  let file = await client.listFile({ anilistId, episode }, { fresh })
  if (!file) {
    // No file yet: the server is asked once to look at the episode (it makes the file), then the file is read again.
    try { await client.prefetch?.({ anilistId, nextEpisode: episode }) } catch { /* the reads below say what there is */ }
    for (let reads = 1; !file && reads < LIST_MAX_READS && stillWanted(); reads++) {
      onLooking?.(LIST_WAIT_SECONDS)
      await wait(LIST_WAIT_SECONDS * 1000)
      if (!stillWanted()) break
      file = await client.listFile({ anilistId, episode }, { fresh: true })
    }
    if (!file) return { status: 'looking', message: LIST_MESSAGES.looking }
  }
  const viewer = viewerOf({ anilistId, seasonal, app, resolution, lastUsed, lastSelected, checks, now })
  const list = orderedList(file, viewer, order)
  if (!list) return { status: 'order', message: LIST_MESSAGES.order }
  return { status: 'ok', view: rankedModalView(list, { episode, checks, allowAdult: adultAllowed(app) }), list, source: 'file' }
}
