/**
 * "Not this Usenet post" (owner 2026-11-14, R471: "Yes, the same as the torrent report: in the right-click menu, local, logged on
 * the server"; the torrent report is R283 and R346: "only locally but logged in the sever to put in a future admin console").
 *
 * - The mark is this install's own: the post (`nzb:<site>:<id>`, the name every Usenet row carries, nzbJobRetry.js `postOf`) is
 *   never taken again for that episode of that show, by AutoGrab or by a download asked for by hand (client.js, beside the posts
 *   the viewer's Usenet app failed on). Kept in this install's storage (`shiro.notThisPost`), newest kept, at most
 *   `MAX_MARKS_PER_EPISODE` per episode and `MAX_EPISODES` episodes.
 * - The report tells the release server's log which post was marked as not which episode of which show, and the app's version.
 *   Nothing about the viewer is sent; the answer changes nothing here and a failure is not shown.
 *
 * Imports only the post identity rule, so the picker and its tests load it where there is no storage (no storage: no marks).
 */
import { servedNzbIdentity } from './usenetIndexers.js'

/** The menu entry's words (the task's own: "Not this Usenet post", R471). */
export const NOT_THIS_POST = 'Not this Usenet post'

const KEY = 'shiro.notThisPost'
export const MAX_MARKS_PER_EPISODE = 20
export const MAX_EPISODES = 500

/** @typedef {Record<string, { posts: string[], at: number }>} PostMarks by "<anilistId>:<episode>" */

/** `{ indexer, id }` of a post name `nzb:<site>:<id>`, when it is one the app's Usenet rule takes; else null. @param {unknown} post */
export function postIdentity (post) {
  const m = typeof post === 'string' ? post.match(/^nzb:([^:]+):(.+)$/) : null
  return m ? servedNzbIdentity({ indexer: m[1], id: m[2] }) : null
}

const episodeKey = (mediaId, episode) => {
  const show = Number(mediaId)
  const ep = Number(episode)
  return Number.isSafeInteger(show) && show > 0 && Number.isSafeInteger(ep) && ep >= 0 ? `${show}:${ep}` : null
}
const nameOf = (identity) => `nzb:${identity.indexer}:${identity.id}`

/**
 * The marks with one more (pure).
 * @param {PostMarks} marks @param {{ post: string, mediaId: number, episode: number }} mark @param {number} now
 * @returns {PostMarks}
 */
export function addPostMark (marks, { post, mediaId, episode }, now = Date.now()) {
  const key = episodeKey(mediaId, episode)
  const identity = postIdentity(post)
  if (!key || !identity) return marks || {}
  const name = nameOf(identity)
  const all = { ...(marks || {}) }
  const posts = (all[key]?.posts || []).filter((p) => p !== name)
  all[key] = { posts: [...posts, name].slice(-MAX_MARKS_PER_EPISODE), at: now }
  const keys = Object.keys(all)
  if (keys.length > MAX_EPISODES) {
    for (const k of keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)).slice(0, keys.length - MAX_EPISODES)) delete all[k]
  }
  return all
}

/** The posts marked as not that episode (pure). @param {PostMarks} marks @returns {string[]} */
export function markedPostsIn (marks, mediaId, episode) {
  const key = episodeKey(mediaId, episode)
  const posts = key ? marks?.[key]?.posts : null
  return Array.isArray(posts) ? posts.filter((p) => typeof p === 'string' && p.startsWith('nzb:')) : []
}

/** @returns {PostMarks} */
function readMarks () {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) || 'null')
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

/** Mark the post as not that episode on this install. @param {{ post: string, mediaId: number, episode: number }} mark */
export function markNotThisPost (mark) {
  const next = addPostMark(readMarks(), mark)
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(next)) } catch {}
  const identity = postIdentity(mark?.post)
  return !!identity && markedPostsIn(next, mark?.mediaId, mark?.episode).includes(nameOf(identity))
}

/** The posts never to take for that episode again. @returns {string[]} */
export const notThisPostsFor = (mediaId, episode) => markedPostsIn(readMarks(), mediaId, episode)

/** Alias used by the release window's row menu ("Not this Usenet post", R471). */
export const notThisPost = markNotThisPost
