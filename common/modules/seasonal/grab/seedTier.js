/**
 * The seeder badge's tier of a count (the modal card's colour and its warning word). Display only: no ranking reads it.
 * @param {number | null | undefined} [seeders]
 * @returns {{ tier: 'unknown' | 'dead' | 'low' | 'ok' | 'good', warn: boolean, label: string | null }}
 */
export function seederTier (seeders) {
  // Unmeasured — the UI offers a scrape rather than claiming a number.
  if (seeders == null) return { tier: 'unknown', warn: false, label: 'Seeders unknown' }
  const n = Number(seeders) || 0
  if (n <= 0) return { tier: 'dead', warn: true, label: 'No seeders' }
  if (n <= 3) return { tier: 'low', warn: true, label: 'Few people have it, so it may download slowly' }
  if (n <= 19) return { tier: 'ok', warn: false, label: null }
  return { tier: 'good', warn: false, label: null }
}
