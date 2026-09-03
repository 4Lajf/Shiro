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
  const counts = await scrapeSeederCounts([hash])
  if (!counts.has(hash)) return item
  return { ...item, seeders: counts.get(hash) }
}

/**
 * One tracker scrape for several unmeasured hashes. AutoGrab calls this only when the
 * remaining pool has no counted swarm (all blanks, or every counted row already failed
 * dead / resolution / size). A Nyaa row with 202 seeders does not scrape the AnimeTosho
 * twin beside it.
 *
 * Missing TORRENT (Node tests, the audit) returns an empty map and costs nothing.
 *
 * @param {string[]} hashes
 * @returns {Promise<Map<string, number>>}
 */
export async function scrapeSeederCounts (hashes) {
  /** @type {Map<string, number>} */
  const out = new Map()
  const unique = [...new Set(
    (hashes || [])
      .map((h) => String(h || '').toLowerCase().trim())
      .filter((h) => /^[a-f0-9]{40}$/.test(h))
  )]
  if (!unique.length) return out

  // Renderer-only. Importing the torrent bridge from Node pulls in Electron IPC and
  // leaves timers open — the grab selftest then never exits. Tests and the audit keep
  // unmeasured rows unmeasured; Electron AutoGrab is the path that can scrape.
  if (typeof process !== 'undefined' && !process.versions?.electron) return out

  try {
    const { TORRENT } = await import('@/modules/bridge.js')
    if (typeof TORRENT?.scrape !== 'function') return out
    if (typeof TORRENT.whenPortReady === 'function') {
      await TORRENT.whenPortReady(10_000)
    }
    const rows = await Promise.race([
      TORRENT.scrape(`autograb-scrape-${Date.now()}`, unique),
      new Promise((resolve) => setTimeout(() => resolve(null), 8_000))
    ])
    if (!Array.isArray(rows)) return out
    for (const r of rows) {
      const hash = String(r.hash || r.infoHash || '').toLowerCase()
      if (!unique.includes(hash)) continue
      const seeders = Number(r.complete ?? r.seeders ?? 0)
      if (!Number.isFinite(seeders)) continue
      out.set(hash, seeders)
    }
  } catch {
    // Node, tests, and a missing torrent client all land here. Unmeasured stays unmeasured.
  }
  return out
}
