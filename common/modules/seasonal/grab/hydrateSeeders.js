/**
 * Fill live tracker seeder counts for unmeasured torrent picks (AnimeTosho, Tokyo, …).
 *
 * Uses the same `TORRENT.scrape` path as the modal Radio button. Returns the item
 * unchanged when seeders are already measured, scrape is unavailable, or it fails —
 * callers then keep treating the row as unmeasured.
 *
 * @param {import('./types.js').NyaaItem} item
 * @returns {Promise<import('./types.js').NyaaItem>}
 */
export async function hydrateSeeders (item) {
  if (!item || item.kind === 'nzb') return item
  if (item.seeders != null) return item
  const hash = String(item.infoHash || '').toLowerCase().trim()
  if (!/^[a-f0-9]{40}$/.test(hash)) return item

  try {
    const { TORRENT } = await import('@/modules/bridge.js')
    if (typeof TORRENT?.scrape !== 'function') return item
    if (typeof TORRENT.whenPortReady === 'function') {
      await TORRENT.whenPortReady(10_000)
    }
    const rows = await Promise.race([
      TORRENT.scrape(`autograb-scrape-${Date.now()}`, [hash]),
      new Promise((resolve) => setTimeout(() => resolve(null), 8_000))
    ])
    const hit = Array.isArray(rows)
      ? rows.find((r) => String(r.hash || r.infoHash || '').toLowerCase() === hash)
      : null
    if (!hit) return item
    const seeders = Number(hit.complete ?? hit.seeders ?? 0)
    if (!Number.isFinite(seeders)) return item
    return { ...item, seeders }
  } catch {
    return item
  }
}
