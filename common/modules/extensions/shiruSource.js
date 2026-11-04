/**
 * The built-in "Shiru" source (owner 2026-11-02: "make OUR way the default turned on thing and treat it as extension (it can be
 * turned off to allow something else to take over results)"; "thing is tho we want to have it built-in").
 *
 * Its rows are the hosted release index's (`releaseIndexClient.js`) and nothing else: the app searches no host itself (owner
 * 2026-11-02 "App relies only on the index API", 2026-11-03 "Finder only in the API"). An index outage is the server's error, shown
 * as one, never answered by a search of the app's own. Settings → Extensions turns it off like any extension
 * (`settings.extensionsNew.shiru.enabled`; on unless turned off).
 */
import { settings } from '@/modules/settings.js'
import { connectReleaseIndex, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { releaseIndexSearchRows } from '@/modules/seasonal/grab/releaseIndexSearch.js'
import { classifyNsfwMode } from '@/modules/seasonal/grab/nsfwHosts.js'
import Debug from 'debug'

const debug = Debug('ui:extensions:shiru')

/** The built-in source's key in `settings.extensionsNew` and in the extension results map. */
export const SHIRU_SOURCE_KEY = 'shiru'
export const SHIRU_SOURCE_NAME = 'Shiru'

/** On unless the user turned it off. @param {any} [value] the app settings */
export function shiruSourceEnabled (value = settings.value) {
  return value?.extensionsNew?.[SHIRU_SOURCE_KEY]?.enabled !== false
}

/** The connected index client, connecting the configured one when nothing has yet ('' in `releaseIndexUrl`: none). */
function indexClient () {
  return releaseIndexClient() || connectReleaseIndex({ url: settings.value?.releaseIndexUrl ?? RELEASE_INDEX_DEFAULT_URL })
}

/**
 * The built-in source's rows for one target episode, as search rows (`NyaaItem`), never judged here: the index's rows, or none.
 *
 * `indexStatus`: the client's status for the episode ('ok', 'pending', 'outage', 'off'); 'empty' when it answered no rows (after
 * asking it to judge the episode when its file did not list it). `via`: 'index', or 'off' when the adult setting hides the media.
 * @param {import('@/modules/seasonal/grab/types.js').GrabTarget} target
 * @returns {Promise<{ items: any[], via: 'index' | 'off', indexStatus: string }>}
 */
export async function shiruSourceItems (target) {
  const mode = classifyNsfwMode({ isAdult: !!target?.mediaIsAdult, genres: target?.mediaGenres || [] }, { adult: settings.value?.adult || 'none' })
  if (!target?.anilistId || mode == null) return { items: [], via: 'off', indexStatus: 'idle' }
  const client = indexClient()
  if (!client) return { items: [], via: 'index', indexStatus: 'off' }
  // Waits for the id file (bounded by the client's own timeout); a miss asks the index to judge the episode.
  await client.prefetch(target)
  const indexStatus = client.status(target)
  const items = indexStatus === 'ok' ? releaseIndexSearchRows(target, { primary: true }) : []
  debug(`index ${indexStatus}: ${items.length} row(s) for ${target.anilistId}:${target.nextEpisode}`)
  return { items, via: 'index', indexStatus: indexStatus === 'ok' && !items.length ? 'empty' : indexStatus }
}
