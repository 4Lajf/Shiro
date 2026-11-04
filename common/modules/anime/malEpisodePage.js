/**
 * MyAnimeList's own episode list page (`myanimelist.net/anime/{id}/_/episode?offset=N`, 100 episodes a page), read when Jikan (the
 * proxy `episodes.js` asks first) fails or is late: Jikan times out on its own while MyAnimeList answers (memory
 * mal-direct-not-jikan; 2026-11-04 22:37, Jikan 20 s timeouts, MyAnimeList 200 in 0.8 s). Owner 2026-11-04: MyAnimeList filler
 * flags in the app, "keep". Pure: the page read is the Electron main process's (`common:malEpisodes`, no CORS in the renderer);
 * the race and the cache are `malEpisodesDirect.js`.
 *
 * `parseMalEpisodePage` returns the page in Jikan's `/v4/anime/{id}/episodes?page=N` shape, so every reader of `episodes.js` reads it
 * unchanged: `{ pagination: { last_visible_page, has_next_page }, data: [{ mal_id, title, title_japanese, title_romanji, aired,
 * filler, recap }] }`.
 */

export const MAL_EPISODES_PER_PAGE = 100

/** How long Jikan has before MyAnimeList's own page is read too: the surfaces wait 3 s in all (`MAL_WAIT_MS`). */
export const JIKAN_GRACE_MS = 1500

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }

/** @param {string} text */
function decode (text) {
  return String(text || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, '\'')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * MyAnimeList's air date (`Oct 3, 2002`) as Jikan writes it (`2002-10-03T00:00:00+00:00`), or null (`N/A`, `?`).
 * @param {string} text
 * @returns {string | null}
 */
export function malAiredDate (text) {
  const m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})$/.exec(decode(text))
  const month = m && MONTHS[m[1].toLowerCase()]
  if (!m || month == null) return null
  const day = new Date(Date.UTC(Number(m[3]), month, Number(m[2])))
  return day.getUTCDate() === Number(m[2]) ? `${day.toISOString().slice(0, 10)}T00:00:00+00:00` : null
}

/**
 * The page's episodes in Jikan's shape, or null when the page holds no episode list (a login wall, an error page).
 * @param {string | null | undefined} html
 * @param {number} [page] the page read (1 = episodes 1-100)
 */
export function parseMalEpisodePage (html, page = 1) {
  if (typeof html !== 'string' || !html.includes('episode-list-data')) return null
  const data = []
  for (const row of html.split(/<tr class="episode-list-data"/).slice(1)) {
    const number = Number(/class="episode-number[^"]*"[^>]*data-raw="(\d+)"/.exec(row)?.[1] ?? /class="episode-number[^"]*"[^>]*>\s*(\d+)\s*</.exec(row)?.[1])
    if (!Number.isSafeInteger(number) || number < 0) continue
    const titleCell = /<td class="episode-title[^"]*">([\s\S]*?)<\/td>/.exec(row)?.[1] || ''
    const title = decode(/<a [^>]*class="fl-l fw-b[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(titleCell)?.[1]) || null
    const alt = /<span class="di-ib">([\s\S]*?)<\/span>/.exec(titleCell)?.[1] || ''
    const altMatch = /^([\s\S]*?)(?:&nbsp;|\s)*\(([\s\S]*)\)\s*$/.exec(alt)
    const type = decode(/<span class="fl-r di-ib[^"]*icon-episode-type-bg[^"]*">([\s\S]*?)<\/span>/.exec(titleCell)?.[1])
    data.push({
      mal_id: number,
      title,
      title_romanji: decode(altMatch ? altMatch[1] : alt) || null,
      title_japanese: altMatch ? decode(altMatch[2]) || null : null,
      aired: malAiredDate(/<td class="episode-aired[^"]*">([\s\S]*?)<\/td>/.exec(row)?.[1] || ''),
      filler: /\bfiller\b/i.test(type),
      recap: /\brecap\b/i.test(type)
    })
  }
  if (!data.length) return null
  const offsets = [...html.matchAll(/\/episode\?offset=(\d+)/g)].map((m) => Number(m[1]))
  const last = Math.max(Number(page) || 1, ...offsets.map((o) => Math.floor(o / MAL_EPISODES_PER_PAGE) + 1))
  return { pagination: { last_visible_page: last, has_next_page: (Number(page) || 1) < last }, data }
}

/** Whether a Jikan-shaped answer holds an episode page (a Jikan error body or a non-page does not). */
export const isEpisodePage = (json) => Array.isArray(json?.data)

/**
 * The first of the promises to resolve with a value other than null, or null when all do (rejections count as null).
 * @template T
 * @param {Promise<T | null>[]} promises
 * @returns {Promise<T | null>}
 */
function firstUseful (promises) {
  return new Promise((resolve) => {
    let left = promises.length
    for (const p of promises) {
      Promise.resolve(p).then((v) => { if (v != null) resolve(v); else if (--left === 0) resolve(null) }, () => { if (--left === 0) resolve(null) })
    }
  })
}

/**
 * Jikan's episode page, else MyAnimeList's own: Jikan first; when it fails, answers without an episode page, or has not answered
 * within `graceMs`, MyAnimeList's page is read too and the first episode page wins. A page read from MyAnimeList is `save`d (the
 * same cache entry Jikan's would have been), and saved again if Jikan later writes a non-page over it. When neither has a page,
 * Jikan's own outcome is returned or thrown, as without the fallback. The show record (`root`) has no fallback.
 * @param {{ id: number, page: number, root?: boolean }} key
 * @param {Promise<any>} jikan the Jikan request (resolves with what `episodes.js` cached, rejects on a network error)
 * @param {{ direct: (id: number, page: number) => Promise<any>, save: (json: any) => Promise<any>, graceMs?: number }} deps
 */
export async function withMalDirectFallback ({ id, page, root }, jikan, { direct, save, graceMs = JIKAN_GRACE_MS }) {
  if (root || !direct) return jikan
  const outcome = Promise.resolve(jikan).then((json) => ({ json }), (error) => ({ error }))
  const early = await Promise.race([outcome, new Promise((resolve) => setTimeout(() => resolve(null), graceMs))])
  if (early && !early.error && isEpisodePage(early.json)) return early.json
  const fromMal = Promise.resolve().then(() => direct(id, page)).then((json) => (isEpisodePage(json) ? { json, mal: true } : null), () => null)
  const fromJikan = outcome.then((r) => (!r.error && isEpisodePage(r.json) ? { json: r.json } : null))
  const winner = await firstUseful([fromMal, fromJikan])
  if (winner?.mal) {
    await Promise.resolve(save(winner.json)).catch(() => {})
    // Jikan, still out when MyAnimeList answered, may write its error body over this page later: the page stays.
    if (!early) outcome.then((r) => { if (r.error || !isEpisodePage(r.json)) return save(winner.json) }).catch(() => {})
    return winner.json
  }
  if (winner) return winner.json
  const last = await outcome
  if (last.error) throw last.error
  return last.json
}
