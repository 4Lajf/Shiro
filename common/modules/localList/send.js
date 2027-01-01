/**
 * Sending the list kept on this PC to AniList or MyAnimeList (owner 2026-11-13, R344: "It can be sent to AniList or MyAnimeList";
 * item p5-5-80-local-list-export). Each show kept is saved to the signed-in account through the app's own client, one show at a
 * time, with what is kept for it (status, episodes watched, rewatches, score, dates). The list on this PC is left as it was: deleting
 * it stays the card's own button.
 *
 * Pure: the client's save and the show data are given. Selftest: scripts/local-list-words-selftest.mjs.
 */

import { mergeLocalEntryForRemote } from '@/modules/providers/listSyncRules.js'
import { flattenUserLists } from '@/modules/library/lists.js'

/** The two services a list can be sent to, and the words of their buttons (words_on_screen of the item). */
export const SEND_WORDS = Object.freeze({ AniList: 'Send to AniList', MyAnimeList: 'Send to MyAnimeList' })

const fuzzy = (d) => (d?.year ? { year: d.year, month: d.month || null, day: d.day || null } : undefined)

/**
 * One kept show as the variables of the service's own save (`anilistClient.entry` / `malClient.malEntry`).
 * AniList takes the raw score on 100; MyAnimeList the score on 10 (kept on 10, as AniList answers it).
 * Of a show the account has already, its rating, dates and note stay: the kept ones are sent only where the account was read and has
 * none (a field left out of a save stays as the site has it).
 * @param {{ mediaId: number, status: string, progress?: number, repeat?: number, score?: number, startedAt?: any, completedAt?: any }} e
 * @param {'AniList' | 'MyAnimeList'} service
 * @param {any} [remoteEntry]
 */
export function saveVariables (e, service, remoteEntry = null) {
  const localScore = Number(e?.score) || 0
  const lacks = (field, has) => !remoteEntry || (remoteEntry[field] !== undefined && !has(remoteEntry[field]))
  const lacksDate = (field) => !remoteEntry?.[field]?.year
  const v = {
    id: e.mediaId,
    status: e.status,
    episode: e.progress || 0,
    repeat: e.repeat || 0
  }
  if (!remoteEntry || (localScore > 0 && lacks('score', Number) && !Number(remoteEntry.scoreRaw))) {
    v.score = service === 'AniList' ? Math.round(localScore * 10) : Math.round(localScore)
  }
  if (fuzzy(e.startedAt) && lacksDate('startedAt')) v.startedAt = fuzzy(e.startedAt)
  if (fuzzy(e.completedAt) && lacksDate('completedAt')) v.completedAt = fuzzy(e.completedAt)
  if (typeof e.notes === 'string' && e.notes.trim() && lacks('notes', (notes) => String(notes || '').trim())) v.notes = e.notes
  return v
}

/**
 * What the account lacks of a show whose progress is to stay as the account has it: an empty rating, date or note is filled, nothing else
 * is named. MyAnimeList takes whole dates only.
 * @returns {Record<string, any> | null} null when it lacks nothing that is kept here
 */
export function missingVariables (e, service, remoteEntry) {
  const { status: _status, episode: _episode, repeat: _repeat, ...v } = saveVariables(e, service, remoteEntry)
  if (service === 'MyAnimeList') for (const field of ['startedAt', 'completedAt']) if (v[field] && !(v[field].month && v[field].day)) delete v[field]
  return Object.keys(v).length > 1 ? v : null
}

/** The site took the save: its answer names the saved entry and was not refused (myanimelist.js marks a refusal). */
export const saved = (res) => !!res?.data?.SaveMediaListEntry && !res?.refusedBySite

/**
 * What the account has for each show, from its list as the site has it now. The app's own copy of a show is no answer: right after
 * signing in it can lack the entry, and the account's finished show would be sent over as if it were new there.
 * @param {any} res the client's answer to `getUserLists`
 * @param {'AniList' | 'MyAnimeList'} service
 * @returns {((media: any) => any) | null} a show's entry, null when it is not on the list; no function when the list could not be read
 */
export function accountEntries (res, service) {
  const list = service === 'AniList' ? res?.data?.MediaListCollection?.lists : res?.data?.MediaList
  if (!Array.isArray(list) || res.fromStale) return null
  const shows = service === 'AniList' ? list.flatMap((l) => l?.entries || []).map((e) => e?.media) : Object.values(flattenUserLists(res)).flat()
  // The Library's reading puts a MyAnimeList show being watched under Rewatching too, after Watching: the first is what the account has.
  const byId = new Map(shows.filter(Boolean).reverse().map((show) => [Number(show.id), show.mediaListEntry]))
  return (media) => byId.get(Number(service === 'AniList' ? media?.id : media?.idMal)) || null
}

/**
 * Send every kept show, one after the other. A show MyAnimeList cannot be told about (no MyAnimeList id in the app's show data) is
 * not sent and counted as failed; a save that throws is a failed one, and the rest go on. With the account's list not read, none is sent.
 * A note is sent only where the account is known to have none: where its list did not say, the show's own entry is asked (`readEntry`),
 * and with no answer the rest is sent and the show counts as failed.
 * @param {{
 *   entries: any[],
 *   service: 'AniList' | 'MyAnimeList',
 *   mediaOf: (mediaId: number) => Promise<any> | any,
 *   entryOf: ((media: any) => any) | null,
 *   readEntry?: (media: any) => Promise<{ known: boolean, entry: any }>,
 *   save: (media: any, variables: Record<string, any>) => Promise<any>
 * }} o
 * @returns {Promise<{ sent: number[], failed: { mediaId: number, media: any }[] }>}
 */
export async function sendList ({ entries, service, mediaOf, entryOf, readEntry, save }) {
  const sent = []
  const failed = []
  if (!entryOf) return { sent, failed: (entries || []).map((e) => ({ mediaId: e.mediaId, media: null })) }
  for (const e of entries || []) {
    let media = null
    try {
      media = await mediaOf(e.mediaId)
      if (service === 'MyAnimeList' && !(Number(media?.idMal) > 0)) { failed.push({ mediaId: e.mediaId, media }); continue }
      if (!media) { failed.push({ mediaId: e.mediaId, media }); continue }
      let remoteEntry = entryOf(media)
      let isNoteUnread = false
      if (remoteEntry && remoteEntry.notes === undefined && typeof e.notes === 'string' && e.notes.trim()) {
        const live = await readEntry?.(media)
        if (live?.known) remoteEntry = live.entry && { ...live.entry, notes: live.entry.notes ?? '' }
        else isNoteUnread = true
      }
      let variables
      if (remoteEntry) {
        const merged = mergeLocalEntryForRemote(remoteEntry, e, {
          totalEpisodes: media?.episodes ?? null,
          mediaStatus: media?.status ?? null
        })
        variables = merged
          ? saveVariables({ ...e, status: merged.status, progress: merged.progress, repeat: merged.repeat }, service, remoteEntry)
          : missingVariables(e, service, remoteEntry)
      } else variables = saveVariables(e, service)
      const isTaken = !variables || saved(await save(media, variables))
      if (isTaken && !isNoteUnread) sent.push(e.mediaId)
      else failed.push({ mediaId: e.mediaId, media })
    } catch {
      failed.push({ mediaId: e.mediaId, media })
    }
  }
  return { sent, failed }
}
