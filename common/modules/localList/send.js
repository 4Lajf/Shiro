/**
 * Sending the list kept on this PC to AniList or MyAnimeList (owner 2026-11-13, R344: "It can be sent to AniList or MyAnimeList";
 * item p5-5-80-local-list-export). Each show kept is saved to the signed-in account through the app's own client, one show at a
 * time, with what is kept for it (status, episodes watched, rewatches, score, dates). The list on this PC is left as it was: deleting
 * it stays the card's own button.
 *
 * Pure: the client's save and the show data are given. Selftest: scripts/local-list-words-selftest.mjs.
 */

/** The two services a list can be sent to, and the words of their buttons (words_on_screen of the item). */
export const SEND_WORDS = Object.freeze({ AniList: 'Send to AniList', MyAnimeList: 'Send to MyAnimeList' })

const fuzzy = (d) => (d?.year ? { year: d.year, month: d.month || null, day: d.day || null } : undefined)

/**
 * One kept show as the variables of the service's own save (`anilistClient.entry` / `malClient.malEntry`).
 * AniList takes the raw score on 100; MyAnimeList the score on 10 (kept on 10, as AniList answers it).
 * @param {{ mediaId: number, status: string, progress?: number, repeat?: number, score?: number, startedAt?: any, completedAt?: any }} e
 * @param {'AniList' | 'MyAnimeList'} service
 */
export function saveVariables (e, service) {
  const score = Number(e?.score) || 0
  const v = {
    id: e.mediaId,
    status: e.status,
    episode: e.progress || 0,
    repeat: e.repeat || 0,
    score: service === 'AniList' ? Math.round(score * 10) : Math.round(score)
  }
  if (fuzzy(e.startedAt)) v.startedAt = fuzzy(e.startedAt)
  if (fuzzy(e.completedAt)) v.completedAt = fuzzy(e.completedAt)
  return v
}

/** The site took the save: its answer names the saved entry and was not refused (myanimelist.js marks a refusal). */
export const saved = (res) => !!res?.data?.SaveMediaListEntry && !res?.refusedBySite

/**
 * Send every kept show, one after the other. A show MyAnimeList cannot be told about (no MyAnimeList id in the app's show data) is
 * not sent and counted as failed; a save that throws is a failed one, and the rest go on.
 * @param {{
 *   entries: any[],
 *   service: 'AniList' | 'MyAnimeList',
 *   mediaOf: (mediaId: number) => Promise<any> | any,
 *   save: (media: any, variables: Record<string, any>) => Promise<any>
 * }} o
 * @returns {Promise<{ sent: number[], failed: { mediaId: number, media: any }[] }>}
 */
export async function sendList ({ entries, service, mediaOf, save }) {
  const sent = []
  const failed = []
  for (const e of entries || []) {
    let media = null
    try {
      media = await mediaOf(e.mediaId)
      if (service === 'MyAnimeList' && !(Number(media?.idMal) > 0)) { failed.push({ mediaId: e.mediaId, media }); continue }
      const res = await save(media, saveVariables(e, service))
      if (saved(res)) sent.push(e.mediaId)
      else failed.push({ mediaId: e.mediaId, media })
    } catch {
      failed.push({ mediaId: e.mediaId, media })
    }
  }
  return { sent, failed }
}
