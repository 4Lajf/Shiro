/**
 * A date as MyAnimeList gives it ("2026", "2026-04" or "2026-04-12"), as AniList has them: the parts that are known.
 * @param {unknown} raw
 * @returns {{ year: number, month?: number, day?: number } | undefined}
 */
export function parseMalDate (raw) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(raw || '').trim())
  if (!m) return undefined
  return { year: Number(m[1]), month: m[2] ? Number(m[2]) : undefined, day: m[3] ? Number(m[3]) : undefined }
}

/**
 * The start and finish date of a MyAnimeList list status, those it has.
 * @param {{ start_date?: string, finish_date?: string } | null | undefined} status
 */
export function malDates (status) {
  const startedAt = parseMalDate(status?.start_date)
  const completedAt = parseMalDate(status?.finish_date)
  return { ...(startedAt ? { startedAt } : {}), ...(completedAt ? { completedAt } : {}) }
}
