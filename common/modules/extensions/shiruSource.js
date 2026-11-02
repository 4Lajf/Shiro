/**
 * The built-in "Shiru" source (owner 2026-11-02: "make OUR way the default turned on thing and treat it as extension (it can be
 * turned off to allow something else to take over results)"; "thing is tho we want to have it built-in").
 *
 * It asks the hosted release index (`releaseIndexClient.js`) for the episode first. Only when the index cannot be reached, or
 * answers no rows for the episode (after asking it to judge one its file does not list, `POST /requests`), it runs a small
 * built-in fallback: Anime Tosho NEW by the AniDB episode id (exact), then one Nyaa RSS search by the title spellings with the
 * episode, keeping only rows whose parsed episode is the one asked for. Every row it returns is still judged by the same identity
 * rules as any other (`judgeModalResults` in the modal, `pickAcceptableRelease` in AutoGrab).
 *
 * It runs in the renderer, not in an extension worker: the fallback fetches through the main process (`SEASONAL.searchAnimetosho`,
 * `SEASONAL.searchNyaa`), which a worker cannot reach. Settings → Extensions turns it off like any extension
 * (`settings.extensionsNew.shiru.enabled`; on unless turned off).
 */
import { SEASONAL } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
import { connectReleaseIndex, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { releaseIndexSearchRows } from '@/modules/seasonal/grab/releaseIndexSearch.js'
import { mergeByHash } from '@/modules/seasonal/grab/mergeByHash.js'
import { parseEpisodeField } from '@/modules/seasonal/grab/episodeField.js'
import { classifyNsfwMode } from '@/modules/seasonal/grab/nsfwHosts.js'
import Debug from 'debug'

const debug = Debug('ui:extensions:shiru')

/** The built-in source's key in `settings.extensionsNew` and in the extension results map. */
export const SHIRU_SOURCE_KEY = 'shiru'
export const SHIRU_SOURCE_NAME = 'Shiru'

/** Title spellings the fallback's one Nyaa query names at most (each with the episode written into the phrase). */
const FALLBACK_MAX_TITLES = 4

/** On unless the user turned it off. @param {any} [value] the app settings */
export function shiruSourceEnabled (value = settings.value) {
  return value?.extensionsNew?.[SHIRU_SOURCE_KEY]?.enabled !== false
}

/** The connected index client, connecting the configured one when nothing has yet ('' in `releaseIndexUrl`: none). */
function indexClient () {
  return releaseIndexClient() || connectReleaseIndex({ url: settings.value?.releaseIndexUrl ?? RELEASE_INDEX_DEFAULT_URL })
}

/**
 * The episode numbers a release of the target may carry: AniList's, and the absolute one where it differs.
 * @param {import('@/modules/seasonal/grab/types.js').GrabTarget} target
 */
function wantedEpisodes (target) {
  return [...new Set([target.nextEpisode, target.absoluteEpisode].map(Number).filter((n) => Number.isFinite(n) && n > 0))]
}

/**
 * The fallback's one Nyaa query: a phrase per title spelling with the episode written into it (`"Title - 05"`), OR'd. The episode
 * inside the phrase keeps a newer season's batches out of the feed's 75 rows; trailing punctuation would break the phrase.
 * @param {import('@/modules/seasonal/grab/types.js').GrabTarget} target
 */
export function fallbackNyaaQuery (target) {
  const titles = [...new Set((target.rawSearchTitles?.length ? target.rawSearchTitles : target.titles || [])
    .map((t) => String(t || '').replace(/["|()]/g, ' ').replace(/[\s.!?:;,~-]+$/u, '').replace(/\s+/g, ' ').trim())
    .filter((t) => t.length > 1 && /[a-z]/i.test(t)))].slice(0, FALLBACK_MAX_TITLES)
  const episodes = wantedEpisodes(target)
  if (!titles.length || !episodes.length) return ''
  return titles.flatMap((t) => episodes.map((ep) => `"${t} - ${String(ep).padStart(2, '0')}"`)).join('|')
}

/**
 * Nyaa rows whose parsed episode is one the target may carry (a single number, or a range holding it).
 * @param {any[]} rows @param {import('@/modules/seasonal/grab/types.js').GrabTarget} target
 */
export async function sameEpisodeRows (rows, target) {
  const episodes = wantedEpisodes(target)
  const out = []
  for (const row of rows || []) {
    const field = parseEpisodeField((await parseReleaseTitle(String(row?.title || ''))).episodeNumber)
    if (episodes.some((ep) => field.single === ep || (field.lo != null && field.lo <= ep && ep <= field.hi))) out.push(row)
  }
  return out
}

/**
 * The built-in fallback: Anime Tosho NEW by AniDB episode id, then Nyaa RSS by title + episode.
 * @param {import('@/modules/seasonal/grab/types.js').GrabTarget} target
 * @returns {Promise<{ items: any[], failures: Array<{ host: string, role: string, error: string }>, toshoRows: number }>}
 */
async function fallbackItems (target) {
  /** @type {any[]} */
  let items = []
  /** @type {Array<{ host: string, role: string, error: string }>} */
  const failures = []
  let toshoRows = 0
  const eid = Number(target.anidbEid)
  if (Number.isSafeInteger(eid) && eid > 0) {
    const res = await Promise.resolve(SEASONAL.searchAnimetosho({ eid })).catch((e) => ({ ok: false, error: String(e?.message || e) }))
    if (res?.ok === false) failures.push({ host: 'animetosho', role: 'eid', error: String(res.error || 'failed') })
    else {
      const rows = (res?.items || []).map((it) => (it.host ? it : { ...it, host: 'animetosho' }))
      toshoRows = rows.length
      items = mergeByHash(items, rows)
    }
  }
  const q = fallbackNyaaQuery(target)
  if (q) {
    const hentai = classifyNsfwMode({ isAdult: !!target.mediaIsAdult, genres: target.mediaGenres || [] }, { adult: settings.value?.adult || 'none' }) === 'hentai'
    const res = await Promise.resolve(SEASONAL.searchNyaa(q, hentai
      ? { trustedOnly: false, domain: 'sukebei.nyaa.si', category: '1_1' }
      : { trustedOnly: false, domain: 'nyaa.si', category: '1_2' })).catch((e) => ({ ok: false, error: String(e?.message || e) }))
    if (!Array.isArray(res) && res?.ok === false) failures.push({ host: 'nyaa', role: 'fallback', error: String(res.error || 'failed') })
    else {
      const rows = Array.isArray(res) ? res : (res?.items || [])
      items = mergeByHash(items, (await sameEpisodeRows(rows, target)).map((it) => (it.host ? it : { ...it, host: 'nyaa' })))
    }
  }
  return { items, failures, toshoRows }
}

/**
 * The built-in source's rows for one target episode, as search rows (`NyaaItem`), never judged here.
 *
 * `via`: 'index' when the index answered rows; 'fallback' when the fallback ran ('outage': the index could not be reached or
 * timed out; 'empty': it answered no rows, after asking it to judge the episode when its file did not list it); 'off' when the
 * adult setting hides the media.
 * @param {import('@/modules/seasonal/grab/types.js').GrabTarget} target
 * @returns {Promise<{ items: any[], via: 'index' | 'fallback' | 'off', indexStatus: string, failures: Array<{ host: string, role: string, error: string }>, toshoRows: number }>}
 */
export async function shiruSourceItems (target) {
  const mode = classifyNsfwMode({ isAdult: !!target?.mediaIsAdult, genres: target?.mediaGenres || [] }, { adult: settings.value?.adult || 'none' })
  if (!target?.anilistId || mode == null) return { items: [], via: 'off', indexStatus: 'idle', failures: [], toshoRows: 0 }
  const client = indexClient()
  let indexStatus = 'off'
  if (client) {
    // Waits for the id file (bounded by the client's own timeout); a miss asks the index to judge the episode.
    await client.prefetch(target)
    indexStatus = client.status(target)
    const rows = indexStatus === 'ok' ? releaseIndexSearchRows(target, { primary: true }) : []
    if (rows.length) {
      debug(`index answered ${rows.length} row(s) for ${target.anilistId}:${target.nextEpisode}`)
      return { items: rows, via: 'index', indexStatus, failures: [], toshoRows: 0 }
    }
  }
  const fallback = await fallbackItems(target)
  debug(`fallback (index ${indexStatus}) found ${fallback.items.length} row(s) for ${target.anilistId}:${target.nextEpisode}`)
  return { ...fallback, via: 'fallback', indexStatus: indexStatus === 'ok' ? 'empty' : indexStatus }
}
