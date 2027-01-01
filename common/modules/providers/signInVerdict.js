/**
 * When a sign-in may be marked "sign in again", and what a failed list read is (owner 2026-11-11: "doing anything as final is scary
 * maybe we should likmit those cases to minimum, across the whole app?").
 *
 * Before, the mark was final and three things set it that are no answer about the sign-in:
 * - MyAnimeList: any refresh that was not `ok`: the app being offline (networking.js answers an offline fetch with an object that
 *   has no `ok`), a "too many requests", a server error. Only signing in again cleared it, across restarts.
 * - AniList: the PC's clock passing the stored date, never AniList's own word.
 * - MyAnimeList's list: a first page that failed was handed out as an empty list, so the viewer's list looked emptied.
 *
 * Now only the site's own refusal marks a sign-in; anything else is asked again later (`createAskAgain`), and a sign-in that already
 * carries the mark is asked about once more at each start, so a wrong mark undoes itself.
 *
 * Pure (no imports): settings.js and myanimelist.js call in. Test: scripts/sign-in-not-final-selftest.mjs.
 */

/** A MyAnimeList refresh that got no answer about the sign-in is tried again after this long. */
export const MAL_REFRESH_RETRY_MS = 60_000
/** AniList is asked about a sign-in at most this often while it gives no answer. */
export const ANILIST_ASK_RETRY_MS = 10 * 60_000
/** A sign-in AniList still accepts past the stored date is looked at again after this long. */
export const ANILIST_LOOK_AGAIN_MS = 30 * 24 * 60 * 60_000

/**
 * Whether requests go without an AniList sign-in's token: AniList refused it and said so again when asked (`refused`), or it carries
 * an older mark and is a month past its date.
 * @param {{ reauth?: boolean, refused?: boolean, expires_in?: number } | null | undefined} profile @param {number} [now]
 */
export function signInDropped (profile, now = Date.now()) {
  return !!(profile?.reauth && (profile.refused || !profile.expires_in || Math.floor(now / 1_000) >= profile.expires_in + 30 * 24 * 60 * 60))
}

/** What `refreshMalToken` returns when MyAnimeList gave no answer about the sign-in: nothing is marked, and it is tried again. */
export const MAL_REFRESH_LATER = Object.freeze({ later: true })

/**
 * What a MyAnimeList refresh attempt says about the sign-in.
 * - 'ok': a new token came back.
 * - 'expired': there is no refresh token to try with, or MyAnimeList itself refused it (400 / 401: its "invalid_grant").
 * - 'later': no answer about the sign-in (offline, too many requests, a server error, anything else): try again later.
 * @param {{ refresh?: string | null, response?: { ok?: boolean, status?: number } | null }} o `response`: the token request's answer, if one was made
 * @returns {'ok' | 'expired' | 'later'}
 */
export function malRefreshVerdict ({ refresh, response } = {}) {
  if (!refresh || !String(refresh).length) return 'expired'
  if (response?.ok) return 'ok'
  const status = Number(response?.status)
  if (status === 400 || status === 401) return 'expired'
  return 'later'
}

/**
 * What AniList's answer to "who is signed in with this token?" says about the sign-in.
 * - 'ok': it named the viewer.
 * - 'refused': AniList itself says the token is not valid.
 * - 'unknown': no answer about the sign-in (offline, too many requests, a server error).
 * @param {{ status?: number | null, json?: any }} o
 * @returns {'ok' | 'refused' | 'unknown'}
 */
export function aniListSignInVerdict ({ status = null, json = null } = {}) {
  if (json?.data?.Viewer?.id) return 'ok'
  const errors = Array.isArray(json?.errors) ? json.errors : []
  const saysInvalid = errors.some((e) => /invalid token|unauthorized/i.test(String(e?.message || '')))
  if ((status === 400 || status === 401) && saysInvalid) return 'refused'
  if (status === 401) return 'refused'
  return 'unknown'
}

/**
 * Asks AniList who is signed in with `token` (the header as the client sends it, anilist.js alRequest) and says what the answer
 * means for the sign-in. A fetch that throws is the caller's 'unknown' (createSecondLook).
 * @param {string} token @param {(url: string, init: any) => Promise<any>} fetchImpl
 * @returns {Promise<'ok' | 'refused' | 'unknown'>}
 */
export async function askAniListWhoIsSignedIn (token, fetchImpl) {
  const res = await fetchImpl('https://graphql.anilist.co', {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: token },
    body: JSON.stringify({ query: '{Viewer{id}}' })
  })
  let json = null
  try { json = await res.json() } catch {}
  return aniListSignInVerdict({ status: Number(res?.status) || null, json })
}

/**
 * Whether a page of MyAnimeList's list answer is a page (it has its `data` rows, possibly none) and not a failed read.
 * @param {any} res
 */
export function isMalListPage (res) {
  return Array.isArray(res?.data)
}

/**
 * Whether a list answer of the MyAnimeList client holds a list (an empty one counts; a failed read does not).
 * @param {any} lists `getUserLists`' answer
 */
export function hasMalList (lists) {
  return Array.isArray(lists?.data?.MediaList)
}

/**
 * "Asked a moment ago, got no answer: not again before the pause is over", per key (a sign-in's token). Nothing here is kept
 * across a restart, and nothing is ever held for good.
 * @param {{ pauseMs: number, now?: () => number }} o
 */
export function createAskAgain ({ pauseMs, now = Date.now }) {
  /** @type {Map<string, number>} when each key may be asked again */
  const until = new Map()
  return {
    /** Whether the key was asked within the pause. @param {string} key */
    waiting: (key) => (until.get(key) || 0) > now(),
    /** The ask got no answer: not again before the pause is over. @param {string} key */
    noAnswer (key) { until.set(key, now() + pauseMs) },
    /** The ask got an answer. @param {string} key */
    answered (key) { until.delete(key) }
  }
}

/**
 * One more look at a sign-in, shared by everything that asks at once: `ask(token)` answers 'ok' | 'refused' | 'unknown' (or throws,
 * which is 'unknown'). While one ask runs, and for `retryMs` after one that gave no answer, nothing more is asked; after 'ok' or
 * 'refused' the caller has acted (`onOk`, `onRefused`) and the token is not asked about again in this session, unless a request made
 * with it was refused since (`refusedJustNow`): an 'ok' older than `retryMs` is then asked about again.
 * @param {{ ask: (token: string) => Promise<'ok' | 'refused' | 'unknown'>, onOk: (token: string) => void, onRefused: (token: string) => void,
 *   retryMs?: number, now?: () => number }} o
 * @returns {{ look: (token: string, o?: { refusedJustNow?: boolean }) => Promise<'ok' | 'refused' | 'unknown' | 'waiting' | 'settled'> }}
 */
export function createSecondLook ({ ask, onOk, onRefused, retryMs = ANILIST_ASK_RETRY_MS, now = Date.now }) {
  const again = createAskAgain({ pauseMs: retryMs, now })
  /** @type {Map<string, Promise<any>>} */
  const running = new Map()
  /** @type {Map<string, { verdict: 'ok' | 'refused', at: number }>} */
  const settled = new Map()
  return {
    look (token, { refusedJustNow = false } = {}) {
      if (!token) return Promise.resolve('settled')
      const last = settled.get(token)
      if (last && !(refusedJustNow && last.verdict === 'ok' && now() - last.at >= retryMs)) return Promise.resolve('settled')
      if (running.has(token)) return running.get(token)
      if (again.waiting(token)) return Promise.resolve('waiting')
      const job = Promise.resolve().then(() => ask(token)).catch(() => 'unknown').then((verdict) => {
        if (verdict === 'ok') { settled.set(token, { verdict, at: now() }); again.answered(token); onOk(token) } else if (verdict === 'refused') { settled.set(token, { verdict, at: now() }); again.answered(token); onRefused(token) } else { verdict = 'unknown'; again.noAnswer(token) }
        return verdict
      }).finally(() => { running.delete(token) })
      running.set(token, job)
      return job
    }
  }
}
