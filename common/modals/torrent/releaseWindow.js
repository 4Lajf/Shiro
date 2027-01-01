/** A next episode this long overdue says the show's data is old: which ones are out is not known then. */
const OLD_MS = 7 * 24 * 60 * 60_000

/** What the release window (components/ReleaseSearch.svelte) does over time, clear of the page so a selftest can hold it. */
import { resultKey } from '../../modules/extensions/resultDedupe.js'
import { takePlayTurn } from '../../modules/playTurn.js'
import { refusedByItself } from '../../modules/seasonal/grab/listOrderRules.js'
import { detectResolution } from '../../modules/seasonal/grab/releaseQuality.js'

/** Whether a release's name states one episode (0 is one), not several or none. @param {any} row */
export function namesOneEpisode (row) {
  const episode = row?.parseObject?.episode_number
  return episode != null && episode !== '' && !Array.isArray(episode)
}

/** What a row that leads for a reason of its own says; one marked as the wrong episode says none of it. */
const LEAD_LABELS = new Set(['Best', 'Last used', 'Used before'])

/**
 * A view whose releases marked as the wrong episode stand last, and that starts by itself only on a release that may be taken so
 * (listOrderRules.js `refusedByItself`), whichever source ordered it. Without one it starts on none.
 * @template {Record<string, any> | null | undefined} V
 * @param {V} view @param {string[] | null | undefined} wrong the fingerprints marked as not this episode
 * @returns {V}
 */
export function withoutWrongFirst (view, wrong) {
  if (!view) return view
  const excluded = new Set((wrong || []).map((hash) => String(hash).toLowerCase()))
  const isMarked = (/** @type {any} */ row) => excluded.has(String(row?.hash || '').toLowerCase())
  let results = view.results || []
  const marked = excluded.size ? results.filter(isMarked) : []
  if (marked.length) results = [...results.filter((/** @type {any} */ row) => !isMarked(row)), ...marked]
  for (const { served } of marked) {
    if (!served) continue
    Object.assign(served, { cardType: 'default', crown: null, sectionLabel: null })
    served.labels = [{ text: 'Wrong episode', cls: 'chip-warn' }, ...(served.labels || []).filter((/** @type {any} */ l) => !LEAD_LABELS.has(l?.text) && l?.text !== 'Wrong episode')]
  }
  let autoplay = view.autoplay || null
  if (autoplay && refusedByItself(autoplay, { excluded })) {
    const others = results.filter((/** @type {any} */ row) => !refusedByItself(row, { excluded }) && row.seeders !== 0)
    const wanted = view.resolution?.wanted
    autoplay = others.find((/** @type {any} */ row) => wanted && detectResolution(row.title, row.parseObject) === wanted) || others[0] || null
  }
  return { ...view, results, autoplay }
}

/**
 * The window's filter: each name is looked at once for what is typed, whichever lists and counts it is in.
 * @param {(text: string, title: string) => boolean} matches
 * @returns {(rows: any[] | null | undefined, text: string) => any[]}
 */
export function createReleaseFilter (matches) {
  let typed = ''
  /** @type {Map<string, boolean>} */
  let known = new Map()
  return (rows, text) => {
    // No list yet (the server's answer still on its way): an empty one, never undefined to an {#each}.
    if (!Array.isArray(rows)) return []
    if (!text?.length) return rows
    if (text !== typed) { typed = text; known = new Map() }
    return rows.filter(({ title }) => {
      let fits = known.get(title)
      if (fits === undefined) known.set(title, fits = !!matches(text, title))
      return fits
    })
  }
}

/**
 * What airs and when, for an episode that is not out yet; null for one that is. The show's data can be from before its next episode
 * aired: that one is out from its air time on, whatever the data still calls it.
 * Nothing is said where nobody can know: the data is weeks old, or an airing show has neither a count nor a schedule.
 * @param {any} media @param {any} episode as AniList counts it @param {{ aired: number, isSeries: boolean, now?: number, nameOf?: (count: number) => number }} o
 *   `aired`: the last episode known to be out; `nameOf`: the show's own number of an episode (anime/nextEpisode.js)
 * @returns {{ what: string | null, at: number | null } | null} `what`: null for a film
 */
export function unairedEpisode (media, episode, { aired, isSeries, now = Date.now(), nameOf = (count) => count }) {
  const next = media?.nextAiringEpisode
  if (!next && media?.status === 'RELEASING' && !media.episodes && !media.airingSchedule?.nodes?.length) return null
  // The stored air time itself when there is one: "time until airing" was true when the show's data was read, not now.
  const at = next?.airingAt ? next.airingAt * 1000 : next?.timeUntilAiring ? now + next.timeUntilAiring * 1000 : null
  const isNextOut = at != null && at <= now
  if (isNextOut && now - at > OLD_MS) return null
  if (Math.max(aired, isNextOut ? Number(next.episode) || 0 : 0) >= episode) return null
  return { what: isSeries ? `Episode ${nameOf((!isNextOut && next?.episode) || episode)}` : null, at: isNextOut ? null : at }
}

/**
 * Play a release picked in the window. The player goes on with what it plays until this play really starts: `start` (torrent.js `add`)
 * hands the show and the episode to the player itself, after the viewer's answers about mobile data and the download folder. Named to the
 * player before that, a play that was refused left the earlier video running under the new show's name, and that one was marked watched.
 * Its link can take a while: when something else was opened by then, that stays, and nothing is said.
 * @template P
 * @param {{ check: () => Promise<P & { id?: any }>, refused: (payload: P) => void, start: (payload: P) => Promise<boolean>, handedOver: () => void, started: () => void }} o
 *   `handedOver`: the release may be started, and the viewer may still be asked something; `started`: it plays
 * @returns {Promise<boolean>} whether it plays
 */
export async function playRelease ({ check, refused, start, handedOver, started }) {
  const turn = takePlayTurn()
  const payload = await check()
  if (turn.isReplaced()) return false
  if (!payload?.id) { refused(payload); return false }
  const starting = start(payload)
  handedOver()
  if (!(await starting)) return false
  started()
  return true
}

/**
 * The seconds until the window plays by itself. The list can be drawn again at any moment: that only changes what is played at the end,
 * never how long it takes, and the end comes once.
 * @param {{ seconds: number, show: (left: number) => void, done: (row: any) => void, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (timer: any) => void }} o
 */
export function createCountdown ({ seconds, show, done, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let left = seconds
  let timer = null
  let row = null
  const pause = () => { clearTimer(timer); timer = null }
  const second = () => {
    timer = null
    show(--left)
    if (left > 0) timer = setTimer(second, 1000)
    else done(row)
  }
  return {
    /** Go on, towards this row. @param {any} next */
    towards (next) {
      row = next
      if (timer == null && left > 0) timer = setTimer(second, 1000)
    },
    pause,
    /** From the start again, once there is a row. */
    reset () { pause(); left = seconds; show(left) }
  }
}

/**
 * What was pressed and is still at work, by a name of its own: pressed again meanwhile, it does not start a second time.
 * @returns {{ take: (key: string) => (() => void) | null }} `take`: null while it runs; else what to call once it is over, however it ended
 */
export function createPresses () {
  const running = new Set()
  return {
    take (key) {
      if (running.has(key)) return null
      running.add(key)
      return () => { running.delete(key) }
    }
  }
}

/**
 * The rows that are in none of a view's lists yet, for a list that stays as it is and only gets more at its end.
 * @param {Record<string, any> | null | undefined} view @param {any[] | null | undefined} rows
 */
export function rowsNotListed (view, rows) {
  const listed = new Set(Object.values(view || {}).filter(Array.isArray).flat().filter(Boolean).map(resultKey))
  return (rows || []).filter((row) => !listed.has(resultKey(row)))
}

/**
 * The "Times downloaded" the window asked the tracker for, kept for the episode it is open on: a list that is laid out or fetched again
 * brings new rows, which get what is known already, and only releases not asked about yet are asked for.
 * @param {{ hashOf: (row: any) => string }} o
 */
export function createDownloadCounts ({ hashOf }) {
  let episode = ''
  /** @type {Map<string, number | null>} null: asked, and the tracker knows no count */
  let counts = new Map()
  const hash = (row) => String(hashOf(row) || '').toLowerCase()
  const open = (rows) => (rows || []).filter((row) => row && row.kind !== 'nzb' && !Number.isSafeInteger(row.downloads) && hash(row))
  return {
    /** Put what is known on the rows that state no count. @param {string} key the episode @param {any[]} rows @returns {number} how many were filled */
    fill (key, rows) {
      if (key !== episode) { episode = key; counts = new Map() }
      let filled = 0
      for (const row of open(rows)) {
        const count = counts.get(hash(row))
        if (count != null) { row.downloads = count; filled++ }
      }
      return filled
    },
    /** The hashes to ask for, each once. @param {any[]} rows @returns {string[]} */
    take (rows) {
      const hashes = [...new Set(open(rows).map(hash))].filter((one) => !counts.has(one))
      for (const one of hashes) counts.set(one, null)
      return hashes
    },
    /** @param {string} key @param {Record<string, number>} found */
    found (key, found) { if (key === episode) for (const [one, count] of Object.entries(found)) counts.set(one.toLowerCase(), count) },
    /** A failed ask is not an answer: they are asked for again the next time the list is drawn. @param {string} key @param {string[]} hashes */
    failed (key, hashes) { if (key === episode) for (const one of hashes) if (counts.get(one) == null) counts.delete(one) }
  }
}
