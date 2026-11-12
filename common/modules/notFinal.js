/**
 * Small rules that keep one failed lookup from standing as an answer (owner 2026-11-11: "doing anything as final is scary maybe
 * we should likmit those cases to minimum, across the whole app?"). Each is used through a one-line seam in the file that asks:
 * a failure is not stored, a "no" has an age, and something that failed once is tried again on a plain trigger.
 *
 * Pure: no imports, no app state.
 */

/**
 * A site's answer that may be stored as a show's data: its page, or its own "not known" (404, which stays stored so an unknown
 * show is not asked about on every look). An answer that is not OK for any other reason (the site failing, a proxy's page, a
 * refusal) is not stored: it stood as the show's data for hours or days.
 * @param {{ ok?: boolean, status?: number } | null | undefined} res
 * @param {any} json the parsed body, null when it could not be read
 * @param {{ needs?: (json: any) => boolean }} [o] `needs`: what a stored page must hold
 */
export function storableAnswer (res, json, { needs = () => true } = {}) {
  if (res?.status === 404) return true
  return !!res?.ok && json != null && needs(json) === true
}

/**
 * What an AniList request hands on when AniList sent no answer that can be read (an error page, an empty body). It carries an
 * error, so it is shown as a failed request and not stored: handed on as it was, it was stored as an empty answer for the
 * query's lifetime (the answer store keeps nothing that carries `errors`).
 * @param {{ status?: number } | null | undefined} res
 */
export function aniListNoAnswer (res) {
  return { data: null, errors: [{ message: 'AniList did not answer. Try again in a minute.', status: Number(res?.status) || 0 }] }
}

/**
 * Answers kept for a while, by key. A failed one is not kept at all, and a good one only for `maxAgeMs` (it was the whole
 * session for both). While a lookup runs, everyone who asks gets the same one.
 * @template T
 * @param {{ maxAgeMs: number, keeps?: (value: T) => boolean, now?: () => number }} o `keeps`: whether an answer is worth keeping
 */
export function agedAnswers ({ maxAgeMs, keeps = (value) => value != null, now = Date.now }) {
  /** @type {Map<string, { promise: Promise<T>, at: number }>} */
  const kept = new Map()
  return {
    /** @param {string} key @param {() => Promise<T> | T} ask @returns {Promise<T>} */
    get (key, ask) {
      const entry = kept.get(key)
      if (entry && now() - entry.at < maxAgeMs) return entry.promise
      const promise = Promise.resolve().then(ask)
      const mine = { promise, at: now() }
      kept.set(key, mine)
      const drop = () => { if (kept.get(key) === mine) kept.delete(key) }
      promise.then((value) => { if (!keeps(value)) drop() }, drop)
      return promise
    },
    /** @param {string} key */
    has: (key) => { const entry = kept.get(key); return !!entry && now() - entry.at < maxAgeMs },
    /** @param {string} key */
    delete: (key) => { kept.delete(key) },
    clear: () => { kept.clear() }
  }
}

/**
 * "No" answers by key, each with an age: while one is fresh the question is not asked again, afterwards it is.
 * @param {{ maxAgeMs: number, now?: () => number }} o
 */
export function agedNo ({ maxAgeMs, now = Date.now }) {
  /** @type {Map<string, number>} */
  const at = new Map()
  return {
    /** @param {string} key */
    note: (key) => { at.set(key, now()) },
    /** @param {string} key */
    fresh: (key) => at.has(key) && now() - Number(at.get(key)) < maxAgeMs,
    /** @param {string} key */
    delete: (key) => { at.delete(key) }
  }
}

/**
 * Something that failed once is tried again when it is next needed, but at most once per `everyMs` for the same key, so a thing
 * that stays broken is not hammered (a source that failed its check and is asked for by every search).
 * @param {{ everyMs: number, now?: () => number }} o
 * @returns {(key: string, again: () => any) => boolean} runs `again` when the key's last try is old enough; true when it ran
 */
export function atMostEvery ({ everyMs, now = Date.now }) {
  const tried = agedNo({ maxAgeMs: everyMs, now })
  return (key, again) => {
    if (tried.fresh(key)) return false
    tried.note(key)
    try { Promise.resolve(again()).catch(() => {}) } catch { /* a failed try is tried again after the pause */ }
    return true
  }
}

/**
 * Announcements nobody was told about. A show is marked "announced" the first time the schedule lists it, whether or not a
 * notice was shown (with notices for followed shows only, most are not). That mark stood for good, so a viewer who came to
 * follow the show later was never told. The ids seen without a notice are kept beside it, for as long as the show has not
 * started, and looked at again on every schedule check: cheaply, from what the app already holds, with no request.
 * @param {number[] | null | undefined} untold the ids seen without a notice
 * @param {{ unairedIds: Iterable<number>, add?: number[], told?: number[], max?: number }} o `unairedIds`: the shows the
 *   schedule still lists as not started (anything else has no announcement left to make); `add`: seen now without a notice;
 *   `told`: a notice went out
 * @returns {number[]}
 */
export function nextUntold (untold, { unairedIds, add = [], told = [], max = 1000 } = {}) {
  const still = new Set(unairedIds || [])
  const gone = new Set(told)
  const next = [...new Set([...(Array.isArray(untold) ? untold : []), ...add])].filter((id) => Number.isFinite(Number(id)) && still.has(id) && !gone.has(id))
  return next.slice(-max)
}

/**
 * A store that could not be read at start is not written over by the app itself. With nothing read, the app starts on its
 * defaults; saving those at once replaced whatever the store held, so one failed read (a busy disk) cost every setting for
 * good. While the settings are still the ones the app started with, nothing is saved; the first real change saves as usual.
 * @param {boolean} unread whether the store could not be read at start
 * @param {any} initial the settings the app started with
 * @returns {(value: any) => boolean} whether this value may be saved
 */
export function unreadStoreGuard (unread, initial) {
  if (!unread) return () => true
  const started = JSON.stringify(initial)
  let changed = false
  return (value) => {
    if (!changed && JSON.stringify(value) === started) return false
    changed = true
    return true
  }
}

/**
 * The "version seen" stamp to keep after a feed was read. The new stamp is kept only when the content came from that version:
 * when the download failed and an older copy was used instead, the old stamp stays, so the next look still sees a change and
 * downloads it. Recorded as seen, the new version was not fetched until the one after it.
 * @template T
 * @param {T} previous @param {T | null | undefined} current @param {{ fromOldCopy?: boolean }} [o]
 * @returns {T}
 */
export function seenStamp (previous, current, { fromOldCopy = false } = {}) {
  return fromOldCopy ? previous : (current || previous)
}

/** Errors that are an answer, not a failed load ("no results", a show not out yet, no source installed). */
const ANSWER_ERRORS = /found no results|extension is not enabled|will be released on|hasn't released yet/i

/**
 * Whether a kept row of cards is a failed load: its first card's data carries an error that is not an answer. Such a row is
 * asked for again when it is shown, instead of saying "Something went wrong." until the app is restarted.
 * @param {any} preview the row's cards (`{ data }` each, `data` a promise or a value), or a promise of them
 */
export async function loadFailed (preview) {
  let cards
  try { cards = await preview } catch { return true }
  if (!Array.isArray(cards) || !cards.length) return false
  let res
  try { res = await cards[0]?.data } catch { return true }
  return Array.isArray(res?.errors) && res.errors.length > 0 && !ANSWER_ERRORS.test(JSON.stringify(res.errors))
}
