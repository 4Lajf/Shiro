/**
 * Pure helpers for collecting single-group episode lists (for the release modal's
 * "Show all episodes from <Group>" picker) and computing full-series single-group
 * episode runs without ever jumping across groups.
 *
 * Pure: plain-Node selftests verify it directly.
 */
import { refusedByItself, releaseVersionOf } from './listOrderRules.js'

export function normalizeGroupKey (name) {
  return String(name || '').trim().toLowerCase()
}

export function extractRowGroup (row) {
  const served = typeof row?.served?.groupName === 'string' ? row.served.groupName.trim() : ''
  if (served && served !== '–' && served !== '-') return served
  const parsed = typeof row?.parseObject?.release_group === 'string' ? row.parseObject.release_group.trim() : ''
  if (parsed && parsed !== '–' && parsed !== '-') return parsed
  const direct = typeof row?.group === 'string' ? row.group.trim() : ''
  if (direct && direct !== '–' && direct !== '-') return direct
  const titleMatch = String(row?.title || '').match(/^\[([^\]]{1,60})\]/)
  if (titleMatch?.[1]) return titleMatch[1].trim()
  return ''
}

export function rowMatchesGroup (row, groupName) {
  const want = normalizeGroupKey(groupName)
  if (!want) return false
  return normalizeGroupKey(extractRowGroup(row)) === want
}

export function isBatchRow (row) {
  if (!row) return false
  if (row.batch === true || row.type === 'batch' || row.originalType === 'batch') return true
  const covered = Number(row.episodesCovered)
  if (Number.isFinite(covered) && covered > 1) return true
  const ep = row.parseObject?.episode_number
  if (Array.isArray(ep) && ep.length > 1) return true
  return false
}

function rowResolution (row) {
  const rawParsed = String(row?.parseObject?.video_resolution || row?.resolution || '').trim()
  if (rawParsed) {
    const cleaned = rawParsed.replace(/[pi]$/i, '')
    if (/^(2160|1080|720|540|480)$/.test(cleaned)) return cleaned
    if (/^(?:4k|uhd)$/i.test(rawParsed)) return '2160'
    const dimParsed = /^\d{3,4}[x×](2160|1080|720|540|480)$/i.exec(rawParsed)
    if (dimParsed) return dimParsed[1]
  }
  const text = String(row?.title || '')
  const explicit = text.match(/(?<![A-Za-z0-9])(2160|1080|720|540|480)[pi](?![A-Za-z0-9])/i)
  if (explicit) return explicit[1]
  if (/(?<![A-Za-z0-9])(?:4k|uhd)(?![A-Za-z0-9])/i.test(text)) return '2160'
  const dim = text.match(/(?<![A-Za-z0-9])(?:3840[x×](2160)|(?:1920|1440)[x×](1080)|1280[x×](720)|960[x×](540)|(?:854|848|720|640)[x×](480))(?![A-Za-z0-9])/i)
  if (dim) return dim[1] || dim[2] || dim[3] || dim[4] || dim[5] || ''
  return ''
}

/**
 * An episode's rows that may be the group's pick: every row of its list, without the ones listed as maybe another episode.
 * @param {Record<string, any> | null | undefined} view the release window's view (rankedModal.js) @param {{ withUsenet?: boolean }} [o]
 */
export function groupPoolOf (view, { withUsenet = true } = {}) {
  const possible = new Set(view?.possibleResults || [])
  const rows = ['results', 'unmeasuredResults', 'usenetResults', 'rawResults'].flatMap((name) => view?.[name] || [])
  return [...new Set(rows)].filter((row) => !possible.has(row) && (withUsenet || row?.kind !== 'nzb'))
}

/** A torrent somebody shares (or nobody could count) before a Usenet post, and that before one nobody shares. @param {any} row */
const reachOf = (row) => (row?.kind === 'nzb' ? 1 : row?.seeders != null && Number(row.seeders) <= 0 ? 0 : 2)
const scoreOf = (row) => Number(row?.served?.scoreBreakdown?.total ?? row?.score ?? 0) || 0

/**
 * Pick the best non-batch release from `groupName` among an episode's candidate rows: none that may not be taken by itself
 * (`refusedByItself`), nor one of `wrong` (marked as not this episode).
 * Prefers exact resolution match, then one that can be had, the viewer's language, the newest version, the list's own score, then
 * higher seeders and the larger copy.
 * When `strictResolution` is true and `resolution` is set, non-matching resolutions are excluded (R7).
 * @param {any[]} rows
 * @param {string} groupName
 * @param {{ resolution?: string, strictResolution?: boolean, wrong?: string[] | null }} [opts]
 * @returns {any | null}
 */
export function pickBestGroupRowForEpisode (rows, groupName, { resolution = '', strictResolution = false, wrong = null } = {}) {
  const wantRes = String(resolution || '').replace(/p$/i, '')
  const excluded = new Set((wrong || []).map((h) => String(h).toLowerCase()))
  const matches = (Array.isArray(rows) ? rows : []).filter((row) =>
    row &&
    !row.privateTracker &&
    row.private !== true &&
    row.wideSection !== 'private' &&
    !isBatchRow(row) &&
    !refusedByItself(row, { excluded }) &&
    (row.link || row.nzbUrl || row.nzb) &&
    rowMatchesGroup(row, groupName) &&
    (!(strictResolution && wantRes) || rowResolution(row) === wantRes)
  )
  if (!matches.length) return null
  matches.sort((a, b) => {
    const aRes = wantRes && rowResolution(a) === wantRes ? 1 : 0
    const bRes = wantRes && rowResolution(b) === wantRes ? 1 : 0
    if (aRes !== bRes) return bRes - aRes
    const order = reachOf(b) - reachOf(a) ||
      Number(!!a.fallbackLanguage) - Number(!!b.fallbackLanguage) ||
      releaseVersionOf(b.title, b.parseObject) - releaseVersionOf(a.title, a.parseObject) ||
      scoreOf(b) - scoreOf(a)
    if (order) return order
    const aSeeds = Number(a?.seeders ?? -1)
    const bSeeds = Number(b?.seeders ?? -1)
    if (aSeeds !== bSeeds) return bSeeds - aSeeds
    return (Number(b?.size) || 0) - (Number(a?.size) || 0)
  })
  return matches[0]
}

/**
 * Extract sorted per-episode non-batch rows belonging to `groupName` from a flat list
 * of show-wide search results (used when querying extensions directly).
 * @param {any[]} rows
 * @param {string} groupName
 * @param {{ resolution?: string, strictResolution?: boolean, maxEpisode?: number, minEpisode?: number, shift?: number, wrongOf?: (episode: number) => string[] }} [opts]
 *   `minEpisode`: 0 for a show that has one; `shift`: how much higher the releases count than the show ("Shift by" in Fix the search);
 *   `wrongOf`: the releases marked as not that episode
 * @returns {Array<{ episode: number, result: any }>}
 */
export function collectGroupEpisodesFromList (rows, groupName, { resolution = '', strictResolution = false, maxEpisode = 2000, minEpisode = 1, shift = 0, wrongOf = () => [] } = {}) {
  /** @type {Map<number, any[]>} */
  const byEpisode = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || isBatchRow(row) || row.privateTracker || row.private === true || row.wideSection === 'private') continue
    if (!rowMatchesGroup(row, groupName)) continue
    const rawEp = row.parseObject?.episode_number
    if (Array.isArray(rawEp)) continue
    let epNum = rawEp == null || rawEp === '' ? NaN : Number(rawEp)
    if (!Number.isInteger(epNum) || epNum < minEpisode) {
      const m = String(row.title || '').match(/(?:^|[\s._-])(?:ep?\.?\s*)?(\d{1,4})(?:v\d)?(?:[\s._[()-]|$)/i)
      epNum = m ? Number(m[1]) : NaN
    }
    epNum -= shift
    if (!Number.isInteger(epNum) || epNum < minEpisode || epNum > maxEpisode) continue
    const bucket = byEpisode.get(epNum) || []
    bucket.push(row)
    byEpisode.set(epNum, bucket)
  }
  const out = []
  for (const [episode, list] of [...byEpisode.entries()].sort((a, b) => a[0] - b[0])) {
    const picked = pickBestGroupRowForEpisode(list, groupName, { resolution, strictResolution, wrong: wrongOf(episode) })
    if (picked) out.push({ episode, result: picked })
  }
  return out
}

/**
 * What is said after a group's episodes were queued: how many of them, and which were not and why.
 * @param {{ queued: number, missed: Array<{ episode: number, why: string }>, group: string }} o
 * @returns {{ title: string, description: string }}
 */
export function groupQueuedWords ({ queued, missed, group }) {
  const total = queued + missed.length
  const episodes = (/** @type {number} */ n) => `${n} episode${n === 1 ? '' : 's'}`
  const title = !queued ? 'No episodes were queued' : missed.length ? `Queued ${queued} of ${episodes(total)} from ${group}` : `Queued ${episodes(queued)} from ${group}`
  /** @type {Map<string, number[]>} */
  const byWhy = new Map()
  for (const { episode, why } of missed) byWhy.set(why, [...(byWhy.get(why) || []), episode])
  const description = [...byWhy].map(([why, eps]) => `Episode${eps.length === 1 ? '' : 's'} ${eps.join(', ')}: ${why.replace(/\.$/, '')}.`).join(' ')
  return { title, description }
}

/**
 * Build the episode list for downloading an entire anime (`1..cap`).
 * @param {number} totalEpisodes
 * @param {number} [max]
 * @returns {number[]}
 */
export function entireAnimeEpisodeList (totalEpisodes, max = 100) {
  const total = Math.max(0, Math.floor(Number(totalEpisodes) || 0))
  const cap = Math.max(1, Math.min(total, Math.floor(Number(max) || 100)))
  if (total <= 0) return []
  const eps = []
  for (let ep = 1; ep <= cap; ep += 1) eps.push(ep)
  return eps
}
