/**
 * The app's side of "Download when available" (whenAvailableCore.js holds the rules and the owner's words): the setting, and what
 * a click does.
 */
import { getSeasonalSettings, updateSeasonalSettings } from '../settings.js'
import { isAskedEpisode, withAsked, withoutAsked } from './whenAvailableCore.js'
import { firstEpisode } from '@/modules/anime/nextEpisode.js'
import { rememberEmptyWindow, forgetRemovals, removeWaitingShow, waitingShows, catchUpWaiting, refreshWaitingShows } from './waitingForRelease.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:whenAvailable')

const perShow = () => getSeasonalSettings().perShow || {}

/** @param {number} anilistId @param {number} episode */
export const askedEpisode = (anilistId, episode) => isAskedEpisode(perShow(), anilistId, episode)

/**
 * The click: this show's episodes from `episode` on are downloaded when a release exists.
 * @param {{ anilistId: number, episode?: number | null, title?: string | null, aired?: boolean }} o `aired`: the episode has aired
 *   and has nothing to download now (it then shows in Downloads under "Still looking for")
 */
export function askWhenAvailable ({ anilistId, episode = null, title = null, aired = false }) {
  if (!anilistId) return
  const from = episode != null && Number(episode) >= 0 ? Number(episode) : firstEpisode(anilistId)
  updateSeasonalSettings({ perShow: withAsked(perShow(), anilistId, from) })
  // What "Stop" or removing the show's row left out before is wanted again, from every place that asks.
  forgetRemovals(anilistId)
  debug(`asked for ${anilistId} from episode ${from}`)
  if (aired) rememberEmptyWindow({ anilistId, episode: from, title })
  // Read its answer now: a release may already be there (a click from the show's menu, with no window open on the episode).
  catchUpWaiting().catch(() => {})
}

/** The undo: nothing more is looked for; what was downloaded stays. @param {number} anilistId */
export function stopWhenAvailable (anilistId) {
  if (!anilistId) return
  const row = waitingShows.value.find((r) => r.anilistId === Number(anilistId))
  updateSeasonalSettings({ perShow: withoutAsked(perShow(), anilistId) })
  if (row) removeWaitingShow(row.anilistId, row.episodes)
  refreshWaitingShows().catch(() => {})
  debug(`no longer asked for ${anilistId}`)
}
