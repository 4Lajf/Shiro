/**
 * Pure helpers for collecting single-group episode lists (for the release modal's
 * "Show all episodes from <Group>" picker) and computing full-series single-group
 * episode runs without ever jumping across groups.
 *
 * Pure and import-free so plain-Node selftests verify it directly.
 */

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
  if (row.batch === true) return true
  const covered = Number(row.episodesCovered)
  if (Number.isFinite(covered) && covered > 1) return true
  const ep = row.parseObject?.episode_number
  if (Array.isArray(ep) && ep.length > 1) return true
  return false
}

function rowResolution (row) {
  const raw = String(row?.parseObject?.video_resolution || row?.resolution || row?.title || '')
  const m = raw.match(/(2160|1080|720|540|480)p?/i)
  return m ? m[1] : ''
}

/**
 * Pick the best non-batch release from `groupName` among an episode's candidate rows.
 * Prefers exact resolution match, then live/higher seeders, then larger/newer copy.
 * @param {any[]} rows
 * @param {string} groupName
 * @param {{ resolution?: string }} [opts]
 * @returns {any | null}
 */
export function pickBestGroupRowForEpisode (rows, groupName, { resolution = '' } = {}) {
  const wantRes = String(resolution || '').replace(/p$/i, '')
  const matches = (Array.isArray(rows) ? rows : []).filter((row) =>
    row &&
    !row.privateTracker &&
    !isBatchRow(row) &&
    (row.link || row.nzbUrl || row.nzb) &&
    rowMatchesGroup(row, groupName)
  )
  if (!matches.length) return null
  matches.sort((a, b) => {
    const aRes = wantRes && rowResolution(a) === wantRes ? 1 : 0
    const bRes = wantRes && rowResolution(b) === wantRes ? 1 : 0
    if (aRes !== bRes) return bRes - aRes
    const aScore = Number(a?.served?.score ?? a?.score ?? 0)
    const bScore = Number(b?.served?.score ?? b?.score ?? 0)
    if (aScore !== bScore) return bScore - aScore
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
 * @param {{ resolution?: string, maxEpisode?: number }} [opts]
 * @returns {Array<{ episode: number, result: any }>}
 */
export function collectGroupEpisodesFromList (rows, groupName, { resolution = '', maxEpisode = 2000 } = {}) {
  /** @type {Map<number, any[]>} */
  const byEpisode = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || isBatchRow(row) || row.privateTracker) continue
    if (!rowMatchesGroup(row, groupName)) continue
    const rawEp = row.parseObject?.episode_number
    if (Array.isArray(rawEp)) continue
    let epNum = Number(rawEp)
    if (!Number.isInteger(epNum) || epNum <= 0) {
      const m = String(row.title || '').match(/(?:^|[\s._-])(?:ep?\.?\s*)?(\d{1,4})(?:v\d)?(?:[\s._[()-]|$)/i)
      epNum = m ? Number(m[1]) : NaN
    }
    if (!Number.isInteger(epNum) || epNum <= 0 || epNum > maxEpisode) continue
    const bucket = byEpisode.get(epNum) || []
    bucket.push(row)
    byEpisode.set(epNum, bucket)
  }
  const out = []
  for (const [episode, list] of [...byEpisode.entries()].sort((a, b) => a[0] - b[0])) {
    const picked = pickBestGroupRowForEpisode(list, groupName, { resolution })
    if (picked) out.push({ episode, result: picked })
  }
  return out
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
