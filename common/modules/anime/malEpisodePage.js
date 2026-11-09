/**
 * MyAnimeList's own episode list page (`myanimelist.net/anime/{id}/_/episode?offset=N`, 100 episodes a page), the first source of
 * `episodes.js`; Jikan, a proxy of the same page, is the backup (owner 2026-11-09: "maybe just read the mal own page outright?").
 * Measured 2026-11-09 at one read a second: MyAnimeList answered 15 of 15 (median 480 ms) while Jikan refused the connection.
 * The filler marks stay in the app (owner 2026-11-04: "keep"). Pure: the page read is the Electron main process's
 * (`common:malEpisodes`, no CORS in the renderer); the pacing and the cache are `malEpisodesDirect.js`.
 *
 * `parseMalEpisodePage` returns the page in Jikan's `/v4/anime/{id}/episodes?page=N` shape, so every reader of `episodes.js` reads it
 * unchanged: `{ pagination: { last_visible_page, has_next_page }, data: [{ mal_id, title, title_japanese, title_romanji, aired,
 * filler, recap }] }`.
 */

export const MAL_EPISODES_PER_PAGE = 100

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

/**
 * The page read, paced by `queue` and held back while MyAnimeList refuses this address: the main process then answers
 * `{ blockedUntil }`, and until that time no read is made or queued. Each answers null at once, so Jikan is asked without the
 * queue's wait.
 * @param {(id: number, page: number) => Promise<any>} read
 * @param {(job: () => Promise<any>) => Promise<any>} queue runs the jobs one after another, a second apart
 * @param {() => number} [now]
 * @returns {(id: number, page: number) => Promise<any>}
 */
export function heldWhileBlocked (read, queue, now = Date.now) {
  let blockedUntil = 0
  return (id, page) => {
    if (now() < blockedUntil) return Promise.resolve(null)
    return queue(async () => {
      if (now() < blockedUntil) return null
      const json = await read(id, page)
      if (!json?.blockedUntil) return json
      blockedUntil = Number(json.blockedUntil) || 0
      return null
    })
  }
}

/** Whether a Jikan-shaped answer holds an episode page (a Jikan error body or a non-page does not). */
export const isEpisodePage = (json) => Array.isArray(json?.data)

/**
 * MyAnimeList's own episode page, else Jikan's: Jikan is not asked at all when the page answers. A page read from MyAnimeList is
 * `save`d in the cache entry Jikan's would have been. When it has no page (a login wall, an error, no Electron to read it), Jikan's own
 * outcome is returned or thrown. The show record (`root`) is only on Jikan.
 * @param {{ id: number, page: number, root?: boolean }} key
 * @param {() => Promise<any>} jikan makes the Jikan request (resolves with what `episodes.js` cached, rejects on a network error)
 * @param {{ direct?: ((id: number, page: number) => Promise<any>) | null, save: (json: any) => Promise<any> }} deps
 */
export async function malPageThenJikan ({ id, page, root }, jikan, { direct, save }) {
  if (root || !direct) return jikan()
  const json = await Promise.resolve().then(() => direct(id, page)).catch(() => null)
  if (!isEpisodePage(json)) return jikan()
  await Promise.resolve(save(json)).catch(() => {})
  return json
}
