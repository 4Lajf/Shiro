/**
 * Episodes that could not be got arrive by themselves. Owner 2026-11-10 22:35 (relayed by the coordinator): "that should like be the
 * default always you should always search for new episodes etc"; the coordinator's default #298: no button, no setting. Design
 * accepted 2026-11-10 23:08 (.local/shiro-ui/shiro-ui-design-waiting-for-release.md in the main checkout).
 *
 * What is waited for:
 * - an episode whose release window was opened and offered nothing to download (nobody sharing it, or no release found): stored,
 *   with the day it was added;
 * - every aired, unwatched episode of a show on Watching or Rewatching: not stored, worked out from the list when a change arrives.
 * Never a Completed or Dropped show; Planning and Paused only through the first kind (scope accepted with the design: Planning alone
 * is 3,973 aired episodes on the owner's list, which would fill a disk).
 *
 * What wakes it: the server's change file (`latest.json`, already read every 3 minutes, releaseIndexEvents.js), a new release or an
 * "answer changed" entry for the episode; and at start, one read of each waited-for episode's own answer file (the server keeps its
 * change entries for days, not forever, and the app may have been closed). No timer of its own and no search from the app.
 * What it does: with automatic downloads on, AutoGrab's own check of that episode (the viewer's release line, disk space, seeding
 * limit, as any automatic download); with them off, one Inbox line per episode.
 *
 * Nothing here reads the app's stores or the network: the caller hands in the list, the stored rows and what to do (selftest:
 * scripts/waiting-episodes-selftest.mjs).
 */
import { nextInOrder } from './byItself.js'
import { fileEpisode, firstEpisode } from '../../anime/nextEpisode.js'

/** The list statuses whose aired, unwatched episodes are waited for without the release window being opened. */
export const FOLLOWED_STATUSES = new Set(['CURRENT', 'REPEATING'])
/** Never waited for, even when their release window was opened. */
export const NEVER_STATUSES = new Set(['COMPLETED', 'DROPPED'])
/** The lists whose shows AutoGrab's check of one waited-for episode can download for (client.js hands these to the work queue). */
export const CHECKED_STATUSES = ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED']

/**
 * What the app will do for an episode whose release window offers nothing, so the window says exactly that and the change does
 * exactly that (audit 2026-11-11: a show on no list was told "It will arrive by itself" and then got neither a download nor a
 * note; a Completed or Dropped show was told "We keep checking" and is never waited for).
 * - 'arrives': automatic downloads are on and the show is on a list AutoGrab can download for: it is checked and downloads by itself;
 * - 'note': one Inbox line when a copy appears (automatic downloads off, signed out, or the show is on no list);
 * - null: not waited for (Completed, Dropped; or a show the viewer's adult-content setting refuses: seen 2026-11-11, an adult
 *   show opened from the viewer's own list with adult content off read "We keep checking." and was stored, so a later change could
 *   have sent a note about a release this viewer may not see).
 * - a show the viewer asked for with "Download when available" (whenAvailableCore.js) is 'arrives' whatever its list and
 *   whatever the automatic-downloads switch says: the click is the consent for that show.
 * @param {{ status?: string | null, autoGrab?: boolean, adultRefused?: boolean, asked?: boolean }} o `status`: the show's list
 *   status, if it is on a list; `adultRefused`: the show is one the viewer's adult-content setting refuses (nsfwHosts.js
 *   `classifyNsfwMode` gives null); `asked`: the viewer asked for this show's episode
 *   `notes`: false when the viewer switched Download Notifications off: the app then tells nobody, so it does not say it will
 * @returns {'arrives' | 'note' | 'look' | null} 'look': the app keeps looking and will tell nobody (the notifications are off)
 */
export function waitPromise ({ status = null, autoGrab = false, adultRefused = false, asked = false, notes = true } = {}) {
  if (adultRefused) return null
  if (asked) return 'arrives'
  if (status && NEVER_STATUSES.has(status)) return null
  if (autoGrab && status && CHECKED_STATUSES.includes(status)) return 'arrives'
  // A promise the app would not keep is not made (half-built audit HB10): with the notifications off no Inbox line is sent.
  return notes === false ? 'look' : 'note'
}
/**
 * The release window's lines for an episode with nothing to download: what is the matter, then what the app will do about it
 * (`waitPromise`), or nothing more when it will do nothing. Owner 2026-11-11 answered "what" to "It will arrive by itself when
 * someone shares it."; and the "no release found" case now says what happens too, as the "nobody online" case did.
 * @param {'none' | 'unshared'} ending no release was ever found / copies exist but nobody who has one is online
 * @param {'arrives' | 'note' | 'look' | null | undefined} promised
 * @returns {string[]}
 */
export function emptyWindowLines (ending, promised) {
  const unshared = ending === 'unshared'
  const first = unshared ? 'This episode was uploaded, but nobody who has it is online right now.' : 'Nobody has uploaded this episode yet.'
  if (promised === 'arrives') return [first, unshared ? 'Shiro keeps looking and will download it for you as soon as someone is.' : 'Shiro keeps looking and will download it for you when it is there.']
  if (promised === 'note') return [first, unshared ? 'Shiro keeps looking and will tell you in the Inbox as soon as it can be downloaded.' : 'Shiro keeps looking and will tell you in the Inbox when it is there.']
  if (promised === 'look') return [first, 'Shiro keeps looking. Download notifications are switched off in Settings, so it will not tell you: look here again later.']
  return [first]
}
/** AutoGrab record statuses that mean the episode is taken (downloading, downloaded, or handed to Usenet). */
const TAKEN_STATUSES = new Set(['matched', 'queued', 'downloading', 'ready', 'queued_nzb'])
/** A start reads an episode's answer file at most once in this long (the release index client's own gap between asks). */
export const CATCH_UP_GAP_MS = 10 * 60 * 1000

const keyOf = (anilistId, episode) => `${Number(anilistId)}:${Number(episode)}`
const okId = (n) => Number.isSafeInteger(Number(n)) && Number(n) > 0
/** An episode's number, a prologue's 0 included. */
const okEpisode = (n) => n != null && n !== '' && Number.isSafeInteger(Number(n)) && Number(n) >= 0
/** The last watched episode of a list entry, as the show numbers it. */
const watchedTo = (entry) => fileEpisode(Number(entry?.progress || 0), entry?.media?.id)

/**
 * The stored part, as one plain object (kept in the app's GENERAL store under `waitingEpisodes`):
 * `{ episodes: [{ anilistId, episode, since, title? }], dropped: ['id:ep'], notified: ['id:ep'], readAt: { 'id:ep': ms }, none: ['id:ep'] }`.
 * `none`: episodes whose answer was read and delivers nothing (the Downloads list shows these; `withAnswer`). `title`: the show's
 * title as the window had it, for a show the app holds no data of.
 * @param {any} value
 */
export function normalizeWaiting (value) {
  const v = value && typeof value === 'object' ? value : {}
  const episodes = (Array.isArray(v.episodes) ? v.episodes : [])
    .filter((e) => okId(e?.anilistId) && okEpisode(e?.episode))
    .map((e) => ({ anilistId: Number(e.anilistId), episode: Number(e.episode), since: Number(e.since) || 0, ...(typeof e.title === 'string' && e.title ? { title: e.title } : {}) }))
  const strings = (a) => (Array.isArray(a) ? a.filter((k) => typeof k === 'string') : [])
  const readAt = v.readAt && typeof v.readAt === 'object' ? Object.fromEntries(Object.entries(v.readAt).filter(([, t]) => Number.isFinite(Number(t)))) : {}
  return { episodes, dropped: strings(v.dropped), notified: strings(v.notified), readAt, none: strings(v.none) }
}

/**
 * A list entry by show.
 * @param {Array<{ media?: any, progress?: number, status?: string }>} entries
 */
function entriesById (entries) {
  /** @type {Map<number, { media?: any, progress?: number, status?: string }>} */
  const byId = new Map()
  for (const e of Array.isArray(entries) ? entries : []) if (okId(e?.media?.id)) byId.set(Number(e.media.id), e)
  return byId
}

const statusOf = (entry) => entry?.status || entry?.media?.mediaListEntry?.status || null

/**
 * Whether an episode is waited for, and why: 'opened' (its release window offered nothing), 'asked' (the viewer asked for the
 * show from this episode or an earlier one: "Download when available"), 'list' (an aired, unwatched episode of a show on Watching
 * or Rewatching that is still airing: `airing`, given the entry's show), or null.
 * @param {{ anilistId: number, episode: number }} ep
 * @param {{ stored: ReturnType<typeof normalizeWaiting>, entries: Array<any>, latestAired: (media: any) => number, taken?: (anilistId: number, episode: number) => boolean,
 *   asked?: (anilistId: number) => number | null }} o `asked`: the first episode the viewer asked a show for, or null
 * @returns {'opened' | 'asked' | 'list' | null}
 */
export function waitedFor ({ anilistId, episode }, { stored, entries, latestAired, taken = () => false, asked = () => null, airing = () => true, minEpisode = () => 1 }) {
  if (!okId(anilistId) || !okEpisode(episode)) return null
  const key = keyOf(anilistId, episode)
  if (stored.dropped.includes(key) || taken(Number(anilistId), Number(episode))) return null
  const entry = entriesById(entries).get(Number(anilistId))
  const status = statusOf(entry)
  const from = asked(Number(anilistId))
  const isAsked = from != null && Number(episode) >= from
  // A Completed or Dropped show is never waited for, unless the viewer asked for it by hand.
  if (status && NEVER_STATUSES.has(status) && !isAsked) return null
  if (entry && watchedTo(entry) >= Number(episode)) return null
  if (stored.episodes.some((e) => keyOf(e.anilistId, e.episode) === key)) return 'opened'
  if (isAsked) return 'asked'
  // Only a show that is still airing (owner 2026-11-13, on how far back automatic downloads go by themselves: "only airing shows
  // that are not yet watched"). A finished show on Watching gets nothing by itself; its episode is waited for only when the viewer
  // opened its downloads window and found nothing ('opened') or asked for the show ('asked').
  const min = Math.floor(Number(minEpisode(Number(anilistId))) || 1)
  const floor = min > 1 ? min : firstEpisode(anilistId)
  if (entry && status && FOLLOWED_STATUSES.has(status) && airing(entry.media) && Number(episode) >= floor && Number(episode) <= fileEpisode(latestAired(entry.media) || 0, anilistId)) return 'list'
  return null
}

/**
 * A change for one episode arrived (a new release, an "answer changed" entry, or the start's read found it delivered). `notify`
 * returns false when it sent nothing.
 * @param {{ anilistId: number, episode: number }} ep
 * @param {{ waited: 'opened' | 'list' | null, autoGrab: boolean, notified: boolean, check: (ep: { anilistId: number, episode: number }) => any,
 *   notify: (ep: { anilistId: number, episode: number }) => Promise<boolean> | boolean, markNotified: (ep: { anilistId: number, episode: number }) => any }} o
 * @returns {Promise<'ignored' | 'checked' | 'notified' | 'already' | 'held' | 'nothing-yet'>}
 */
export async function actOnChange (ep, { waited, autoGrab, notified, check, notify, markNotified, delivers = null }) {
  if (!waited) return 'ignored'
  if (autoGrab) {
    await check(ep)
    return 'checked'
  }
  if (notified) return 'already'
  // The one Inbox line says "can be downloaded now", so it is sent, and remembered as sent, only for an answer that delivers
  // (`delivers`: the episode's own answer, read now). A change that brings nothing to download (a raw, another language, a release
  // nobody shares) or an answer that could not be read sends nothing and is not remembered: the next change is looked at again.
  // Before, any change marked the episode as told, and the release that could be downloaded then came in silence.
  if (delivers && (await delivers(ep)) !== true) return 'nothing-yet'
  // Not sent (notes off, quiet hours): not remembered either, so the next change tries again.
  if ((await notify(ep)) === false) return 'held'
  await markNotified(ep)
  return 'notified'
}

/**
 * The episodes a start reads once: every stored one, and the NEXT missing episode of each Watching or Rewatching show that is still airing (one per show:
 * the owner's Watching list has 1,245 aired unwatched episodes; a later one is read once the earlier one is downloaded or watched).
 * An episode read within `CATCH_UP_GAP_MS` is left out. The same one-per-show for each show the viewer asked for ("Download when
 * available"): its next episode not taken, from the first one asked for to the latest aired (`askedShows`: whenAvailableCore.js).
 * @param {{ stored: ReturnType<typeof normalizeWaiting>, entries: Array<any>, latestAired: (media: any) => number, taken?: (anilistId: number, episode: number) => boolean, now?: number,
 *   asked?: (anilistId: number) => number | null, askedShows?: Array<{ anilistId: number, from: number, media: any }> }} o
 * @returns {Array<{ anilistId: number, episode: number }>}
 */
export function catchUpEpisodes ({ stored, entries, latestAired, taken = () => false, now = Date.now(), asked = () => null, askedShows = [], airing = () => true, minEpisode = () => 1 }) {
  /** @type {Map<string, { anilistId: number, episode: number }>} */
  const out = new Map()
  const consider = (anilistId, episode) => {
    const key = keyOf(anilistId, episode)
    if (out.has(key) || now - (Number(stored.readAt[key]) || -Infinity) < CATCH_UP_GAP_MS) return
    if (waitedFor({ anilistId, episode }, { stored, entries, latestAired, taken, asked, airing, minEpisode })) out.set(key, { anilistId: Number(anilistId), episode: Number(episode) })
  }
  for (const e of stored.episodes) consider(e.anilistId, e.episode)
  const byId = entriesById(entries)
  for (const show of askedShows) {
    // Without the show's air times only the first episode asked for can be read.
    const last = show.media ? fileEpisode(latestAired(show.media) || 0, show.anilistId) : show.from
    // The watched ones are passed over, as in the viewer's own lists below.
    const first = Math.max(show.from, fileEpisode(byId.get(Number(show.anilistId))?.progress || 0, show.anilistId) + 1)
    for (let ep = first; ep <= Math.max(last, show.media ? 0 : show.from); ep++) {
      if (taken(show.anilistId, ep) || stored.dropped.includes(keyOf(show.anilistId, ep))) continue
      consider(show.anilistId, ep)
      break
    }
  }
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!okId(entry?.media?.id) || !FOLLOWED_STATUSES.has(statusOf(entry) || '') || !airing(entry.media)) continue
    // The show's next episode in order, the one the automatic check would take (byItself.js): one already downloading or
    // downloaded, or removed by the viewer, is passed over.
    const ep = nextInOrder({ anilistId: entry.media.id, progress: entry.progress, latestAired: latestAired(entry.media), taken: (id, e) => taken(id, e) || stored.dropped.includes(keyOf(id, e)), minEpisode: minEpisode(entry.media.id) })
    if (ep != null) consider(entry.media.id, ep)
  }
  return [...out.values()]
}

/**
 * `catchUpEpisodes`, with a deleted episode of an asked-for show passed over for the next one: the check skips an episode whose
 * download the viewer deleted, so picked again at every read it held back all the later ones.
 * @param {Parameters<typeof catchUpEpisodes>[0]} o
 * @param {(ep: { anilistId: number, episode: number }) => Promise<boolean>} isDeclined whether the viewer deleted its download
 */
export async function catchUpPastDeclined (o, isDeclined) {
  const { taken = () => false, asked = () => null } = o
  /** @type {Set<string>} */
  const declined = new Set()
  const known = new Set()
  for (;;) {
    const episodes = catchUpEpisodes({ ...o, taken: (id, ep) => taken(id, ep) || declined.has(keyOf(id, ep)) })
    const before = declined.size
    for (const ep of episodes) {
      const key = keyOf(ep.anilistId, ep.episode)
      if (asked(ep.anilistId) == null || known.has(key)) continue
      known.add(key)
      if (await isDeclined(ep)) declined.add(key)
    }
    if (declined.size === before) return episodes
  }
}

/**
 * The Downloads drawer's "Waiting for a release" group: one row per show, in order, of the waited-for episodes KNOWN to have no
 * release: the ones whose window offered nothing (stored), and the ones whose answer was read and delivers nothing (`none`). An
 * aired, unwatched episode of a Watching show that nobody looked at is waited for all the same, but is not listed (audit
 * 2026-11-11: the list held 116 shows and 1,245 episodes on the owner's list, nearly all of them with releases).
 * `media`: the list entry's show when there is one, `title`: the title the window stored, for a show the app holds no data of.
 * @param {{ stored: ReturnType<typeof normalizeWaiting>, entries: Array<any>, latestAired: (media: any) => number, taken?: (anilistId: number, episode: number) => boolean,
 *   asked?: (anilistId: number) => number | null }} o
 * @returns {Array<{ anilistId: number, episodes: number[], media: any, title: string | null }>}
 */
export function waitingRows ({ stored, entries, latestAired, taken = () => false, asked = () => null, airing = () => true }) {
  /** @type {Map<number, Set<number>>} */
  const byShow = new Map()
  const add = (anilistId, episode) => {
    if (!waitedFor({ anilistId, episode }, { stored, entries, latestAired, taken, asked, airing })) return
    if (!byShow.has(anilistId)) byShow.set(anilistId, new Set())
    byShow.get(anilistId)?.add(episode)
  }
  for (const e of stored.episodes) add(e.anilistId, e.episode)
  for (const key of stored.none || []) { const [id, ep] = key.split(':').map(Number); add(id, ep) }
  const byId = entriesById(entries)
  const titles = new Map(stored.episodes.filter((e) => e.title).map((e) => [e.anilistId, e.title]))
  return [...byShow].map(([anilistId, eps]) => ({ anilistId, episodes: [...eps].sort((a, b) => a - b), media: byId.get(anilistId)?.media || null, title: titles.get(anilistId) || null }))
}

/**
 * An episode's answer was read: remembered as delivering nothing, or no longer.
 * @param {ReturnType<typeof normalizeWaiting>} stored @param {{ anilistId: number, episode: number }} ep
 * @param {boolean} nothing true when an answer is in hand and it delivers no release
 */
/**
 * What the catch-up does with a waited-for episode once its answer file was read, by the client's word on that read
 * (releaseIndexClient.js `status`):
 * - 'keep': the server answered (a file, or "not judged"): the answer is stored and the episode counts as read;
 * - 'stop': the server said "too many requests" and still did after the app's waits: this episode and the rest of the list are
 *   left for the next catch-up, not counted as read (so they are read then, not ten minutes later);
 * - 'skip': the read failed another way: unknown, never "nothing yet"; not stored, not counted as read, the next one is tried.
 * @param {string | null | undefined} state
 * @returns {'keep' | 'stop' | 'skip'}
 */
export function afterCatchUpRead (state) {
  if (state === 'busy') return 'stop'
  return state == null || state === 'ok' ? 'keep' : 'skip'
}

export function withAnswer (stored, { anilistId, episode }, nothing) {
  const key = keyOf(anilistId, episode)
  const has = (stored.none || []).includes(key)
  if (nothing === has) return stored
  return { ...stored, none: nothing ? [...(stored.none || []), key] : stored.none.filter((k) => k !== key) }
}

/** Store an episode whose window offered nothing. @param {ReturnType<typeof normalizeWaiting>} stored @param {{ anilistId: number, episode: number, title?: string | null }} ep @param {number} [now] */
export function withOpened (stored, { anilistId, episode, title = null }, now = Date.now()) {
  if (!okId(anilistId) || !okEpisode(episode)) return stored
  const key = keyOf(anilistId, episode)
  if (stored.episodes.some((e) => keyOf(e.anilistId, e.episode) === key)) return stored
  return { ...stored, episodes: [...stored.episodes, { anilistId: Number(anilistId), episode: Number(episode), since: now, ...(title ? { title: String(title) } : {}) }], dropped: stored.dropped.filter((k) => k !== key) }
}

/** Remove a show's row: its stored episodes go, and every listed episode is remembered as removed so it is not worked out again. @param {ReturnType<typeof normalizeWaiting>} stored @param {number} anilistId @param {number[]} episodes */
export function withoutShow (stored, anilistId, episodes) {
  const id = Number(anilistId)
  const dropped = new Set(stored.dropped)
  for (const ep of episodes) dropped.add(keyOf(id, ep))
  for (const e of stored.episodes) if (e.anilistId === id) dropped.add(keyOf(id, e.episode))
  return { ...stored, episodes: stored.episodes.filter((e) => e.anilistId !== id), dropped: [...dropped] }
}

/** Forget what is done: stored episodes watched or taken, notes and read times of episodes no longer waited for, and removals of episodes since watched. @param {ReturnType<typeof normalizeWaiting>} stored @param {{ entries: Array<any>, latestAired: (media: any) => number, taken?: (anilistId: number, episode: number) => boolean }} o */
export function pruned (stored, { entries, latestAired, taken = () => false, arrived = taken, asked = () => null, airing = () => true }) {
  const still = (anilistId, episode) => !!waitedFor({ anilistId, episode }, { stored: { ...stored, dropped: [] }, entries, latestAired, taken, asked, airing })
  // A stored wait ends when the episode is watched or its download is THERE (`arrived`), not when a download was merely queued or
  // is running: one that then fails leaves the episode waited for, as it was (owner 2026-11-10: episodes the app could not get
  // "arrive by themselves"). While the download runs the episode is not looked for a second time (`waitedFor` says taken).
  const stillStored = (anilistId, episode) => !!waitedFor({ anilistId, episode }, { stored: { ...stored, dropped: [] }, entries, latestAired, taken: arrived, asked, airing })
  const episodes = stored.episodes.filter((e) => stillStored(e.anilistId, e.episode))
  const keep = (key) => { const [id, ep] = key.split(':').map(Number); return still(id, ep) }
  // A removal ("removing stops it") is kept for as long as it can matter. It was kept for good, and the list only grew (owner
  // 2026-11-11: "doing anything as final is scary"). It is forgotten once the episode is watched: read from the show's own
  // list entry, so lists that could not be loaded forget nothing, and a removed row never comes back for an unwatched episode.
  const byId = entriesById(entries)
  const watched = (key) => { const [id, ep] = key.split(':').map(Number); const entry = byId.get(id); return !!entry && watchedTo(entry) >= ep }
  return { ...stored, episodes, dropped: stored.dropped.filter((key) => !watched(key)), notified: stored.notified.filter(keep), none: (stored.none || []).filter(keep), readAt: Object.fromEntries(Object.entries(stored.readAt).filter(([k]) => keep(k))) }
}

/** A show's removals are forgotten: it is asked for again ("Download when available" after "Stop looking"). @param {ReturnType<typeof normalizeWaiting>} stored @param {number} anilistId */
export function withoutRemovals (stored, anilistId) {
  const prefix = `${Number(anilistId)}:`
  if (!stored.dropped.some((k) => k.startsWith(prefix))) return stored
  return { ...stored, dropped: stored.dropped.filter((k) => !k.startsWith(prefix)) }
}

/** Whether an AutoGrab record row says its episode is taken. @param {any} row */
export const isTakenRow = (row) => TAKEN_STATUSES.has(row?.status)
/** Whether an AutoGrab record row says its episode's download is there. @param {any} row */
export const isArrivedRow = (row) => row?.status === 'ready'

export { keyOf as waitingKey }
