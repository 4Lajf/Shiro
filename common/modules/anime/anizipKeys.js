/**
 * ani.zip's episode rows keyed as AniList numbers the entry, for display (episode titles). Ported from the matcher's
 * `aniListKeyedMappings` / `zeroPrologueKey` (deleted from the app with the finder, d18cffef) so each AniList episode shows its own
 * ani.zip row: where AniList counts a prologue special as its episode 1, that special becomes key 1 and every regular key moves one up.
 * Other mappings are returned as they are.
 */

const DAY_MS = 86400000
const JST_OFFSET_MS = 9 * 3600000
const SERIAL_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA'])

/** A work AniList files as a series (TV, TV short, ONA), not an extra or a film. */
const serialFormat = (work) => SERIAL_FORMATS.has(String(work?.format || '').toUpperCase())

/**
 * A row's earliest air instant (TVDB's `airDateUtc`, else its `airDate` / AniDB's `airdate` at midnight JST), or null.
 * @param {any} row
 * @returns {string | null}
 */
export function episodeRowAirDate (row) {
  const out = []
  const exact = Date.parse(String(row?.airDateUtc || ''))
  if (Number.isFinite(exact)) out.push(exact)
  for (const value of [row?.airDate, row?.airdate]) {
    const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim())
    if (date) out.push(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])) - JST_OFFSET_MS)
  }
  return out.length ? new Date(Math.min(...out)).toISOString() : null
}

/**
 * When an AniList entry premiered (its `startDate` at midnight JST), or null unless year, month and day are known.
 * @param {any} media
 * @returns {string | null}
 */
function mediaStartAirDate (media) {
  const { year, month, day } = media?.startDate || {}
  if (!(Number(year) > 1900 && Number(month) >= 1 && Number(day) >= 1)) return null
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)) - JST_OFFSET_MS).toISOString()
}

/**
 * The key of the special AniList counts as its episode 1 (a prologue airing on the premiere day, AniList counting one more
 * episode than ani.zip's regular keys), or null. A special under half a regular episode's runtime is no such episode unless
 * AniList's schedule shows the keys one ahead.
 * @param {any} media AniList media (`format`, `episodes`, `startDate`, `nextAiringEpisode`, `airingSchedule`)
 * @param {any} mappings ani.zip mappings
 * @returns {string | null}
 */
export function zeroPrologueKey (media, mappings) {
  const rows = mappings?.episodes
  if (!rows || typeof rows !== 'object' || !serialFormat(media)) return null
  const keys = Object.keys(rows).filter((key) => /^\d+$/.test(key)).map(Number).sort((a, b) => a - b)
  if (!keys.length || keys.at(-1) !== keys.length) return null
  const day = (row) => Date.parse(episodeRowAirDate(row) || '')
  const start = Date.parse(mediaStartAirDate(media) || '')
  if (!Number.isFinite(day(rows[1])) || !Number.isFinite(start)) return null
  const nodes = [media?.nextAiringEpisode, ...(media?.airingSchedule?.nodes || [])]
    .filter((node) => Number(node?.episode) >= 2 && Number(node?.airingAt) > 0)
  const airsWith = (node, key) => !!rows[key] && Math.abs(day(rows[key]) - Number(node.airingAt) * 1000) <= 1.5 * DAY_MS
  const whole = !(Number(media?.episodes) > 0) || nodes.some((node) => Number(node.episode) >= Number(media.episodes))
  if (whole && nodes.some((node) => airsWith(node, node.episode) && !airsWith(node, node.episode - 1))) return null
  const ahead = nodes.some((node) => airsWith(node, node.episode - 1) && !airsWith(node, node.episode))
  if (!(Number(media?.episodes) === keys.length + 1 || (!(Number(media?.episodes) > 0) && ahead))) return null
  const dated = (row, field) => Date.parse(episodeRowAirDate({ [field]: row?.[field] }) || '')
  const lead = (row) => Math.min(...['airDate', 'airdate'].map((field) => {
    const aired = dated(row, field)
    const first = Number.isFinite(dated(rows[1], field)) ? dated(rows[1], field) : day(rows[1])
    if (!(aired <= first)) return Infinity
    return Math.abs(aired - start) <= DAY_MS || (Number(row?.airedBeforeEpisodeNumber) === 1 && aired >= start - 8 * DAY_MS && aired <= start)
      ? Math.abs(aired - start) : Infinity
  }))
  const minutes = (row) => Number(row?.runtime ?? row?.length)
  const short = (row) => minutes(row) > 0 && minutes(rows[1]) > 0 && minutes(row) * 2 < minutes(rows[1]) && !ahead
  const prologues = Object.entries(rows).filter(([key, row]) => /^S\d+$/i.test(key) && lead(row) < Infinity && !short(row))
    .sort((a, b) => lead(a[1]) - lead(b[1]))
  return prologues[0]?.[0] ?? null
}

/**
 * ani.zip mappings keyed as AniList numbers the entry (see the module comment).
 * @param {any} media
 * @param {any} mappings
 */
export function aniListKeyedMappings (media, mappings) {
  const prologue = zeroPrologueKey(media, mappings)
  if (!prologue) return mappings
  /** @type {Record<string, any>} */
  const episodes = {}
  for (const [key, row] of Object.entries(mappings.episodes)) {
    if (key !== prologue) episodes[/^\d+$/.test(key) ? String(Number(key) + 1) : key] = row
  }
  const row = mappings.episodes[prologue]
  episodes['1'] = { ...row, seasonNumber: 0, episodeNumber: Number(row?.seasonNumber) === 0 && Number(row?.episodeNumber) >= 1 ? Number(row.episodeNumber) : 1 }
  return { ...mappings, episodes, episodeCount: Object.keys(episodes).filter((key) => /^\d+$/.test(key)).length, specialCount: Math.max(0, Number(mappings.specialCount) - 1) || 0 }
}
