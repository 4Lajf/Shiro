/**
 * Online anime subtitle search & download helper for Shiru's libmpv player.
 * Supports:
 * - AnimeTosho JSON feed (zero API key required; returns muxed English / multi-lang `.ass`/`.srt` attachments)
 * - Jimaku API (`https://jimaku.cc/api`, optional user API key; gold standard for Japanese anime subs for Dual Subtitles)
 *
 * Pure ES module with injectable `fetchImpl` so it is directly unit-testable in Node.
 */

const SUB_FILE_RX = /\.(ass|ssa|srt|vtt)(\.xz|\.gz)?$/i

/**
 * Extract downloadable subtitle attachment candidates from an AnimeTosho JSON feed list.
 * @param {Array<any>} entries
 * @param {number | null} [episode]
 */
export function parseAnimeToshoAttachments (entries = [], episode = null) {
  const out = []
  const seen = new Set()
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null
  const pushCandidate = (rawUrl, rawLabel, idSuffix, size = 0, lang = 'eng') => {
    const url = String(rawUrl || '').trim()
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) return
    // Accept plain-text subtitle files and gzip-compressed subtitle files (skip raw .7z/.xz archives that need external tools).
    if (!/\.(ass|ssa|srt|vtt)(\.gz)?($|\?)/i.test(url)) return
    seen.add(url)
    const ext = (url.match(/\.(ass|ssa|srt|vtt)(?=\.gz|$|\?)/i)?.[1] || 'ass').toLowerCase()
    const cleanTitle = String(rawLabel || '').trim()
    out.push({
      id: `tosho:${idSuffix}`,
      source: 'AnimeTosho',
      name: `${cleanTitle.slice(0, 72) || `Episode ${epNum ?? ''}`}.${ext}`,
      label: cleanTitle.slice(0, 90) || 'AnimeTosho subtitle',
      lang: lang || 'eng',
      url,
      gzipped: /\.gz($|\?)/i.test(url),
      size: Number(size) || 0
    })
  }
  for (const item of Array.isArray(entries) ? entries : []) {
    if (!item || typeof item !== 'object') continue
    const title = String(item.title || '').trim()
    if (item.subtitles_url) {
      pushCandidate(item.subtitles_url, title, `${item.id || out.length}`, item.total_size)
    }
    if (Array.isArray(item.attachments)) {
      for (let i = 0; i < item.attachments.length; i++) {
        const att = item.attachments[i]
        pushCandidate(att?.url, att?.name || title, `${item.id || out.length}-a${i}`, att?.size || item.total_size, att?.lang)
      }
    }
    if (out.length >= 16) break
  }
  return out
}

/**
 * Normalize Jimaku file entries into Shiru subtitle search results, prioritizing the matching episode.
 * @param {Array<any>} files
 * @param {number | null} [episode]
 */
export function normalizeJimakuFiles (files = [], episode = null) {
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null
  const epPad = epNum != null ? String(epNum).padStart(2, '0') : ''
  const out = []
  for (const f of Array.isArray(files) ? files : []) {
    const name = String(f?.name || '').trim()
    const url = String(f?.url || '').trim()
    if (!name || !url || !/^https?:\/\//i.test(url)) continue
    if (!/\.(ass|ssa|srt|vtt)$/i.test(name)) continue
    const matchesEp = epNum != null && (
      new RegExp(`(?:^|[^0-9])0?${epNum}(?:[^0-9]|$)`).test(name) ||
      (epPad && name.includes(epPad))
    )
    out.push({
      id: `jimaku:${name}`,
      source: 'Jimaku (JP)',
      name,
      label: name,
      lang: 'jpn',
      url,
      size: Number(f?.size) || 0,
      matchesEp
    })
  }
  out.sort((a, b) => Number(b.matchesEp) - Number(a.matchesEp) || a.name.localeCompare(b.name))
  return out.slice(0, 20)
}

/**
 * Search online subtitle sources for `(anilistId, title, episode)`.
 * @param {{
 *   anilistId?: number | null,
 *   title?: string,
 *   episode?: number | null,
 *   jimakuApiKey?: string,
 *   fetchImpl?: typeof fetch
 * }} opts
 */
export async function searchOnlineSubtitles ({
  anilistId = null,
  title = '',
  episode = null,
  jimakuApiKey = '',
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, results: [], error: 'Fetch unavailable' }
  const results = []
  const errors = []

  // 1. Jimaku (Japanese subtitles by AniList ID when API key is provided)
  const cleanKey = String(jimakuApiKey || '').trim()
  const aid = Number(anilistId)
  if (cleanKey && Number.isSafeInteger(aid) && aid > 0) {
    try {
      const searchRes = await fetchImpl(`https://jimaku.cc/api/entries/search?anilist_id=${aid}`, {
        headers: { Authorization: cleanKey }
      })
      if (searchRes.ok) {
        const entries = await searchRes.json()
        const entryId = Array.isArray(entries) ? entries[0]?.id : null
        if (entryId) {
          const epParam = episode != null && Number.isFinite(Number(episode)) ? `?episode=${Number(episode)}` : ''
          const filesRes = await fetchImpl(`https://jimaku.cc/api/entries/${entryId}/files${epParam}`, {
            headers: { Authorization: cleanKey }
          })
          if (filesRes.ok) {
            const files = await filesRes.json()
            results.push(...normalizeJimakuFiles(files, episode))
          }
        }
      } else {
        errors.push(`Jimaku HTTP ${searchRes.status}`)
      }
    } catch (err) {
      errors.push(`Jimaku: ${err?.message || err}`)
    }
  }

  // 2. AnimeTosho JSON feed (keyless)
  const cleanTitle = String(title || '').trim()
  if (cleanTitle) {
    const epStr = episode != null && Number.isFinite(Number(episode)) ? ` ${String(Number(episode)).padStart(2, '0')}` : ''
    const q = encodeURIComponent(`${cleanTitle}${epStr}`.trim())
    try {
      const res = await fetchImpl(`https://feed.animetosho.org/json?q=${q}`)
      if (res.ok) {
        const data = await res.json()
        results.push(...parseAnimeToshoAttachments(data, episode))
      } else {
        errors.push(`AnimeTosho HTTP ${res.status}`)
      }
    } catch (err) {
      errors.push(`AnimeTosho: ${err?.message || err}`)
    }
  }

  return {
    ok: results.length > 0 || errors.length === 0,
    results,
    hasJimakuKey: Boolean(cleanKey),
    errors
  }
}

/**
 * Download an online subtitle file's text content safely (max 15 MB, UTF-8 text).
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 */
export async function downloadOnlineSubtitle (url, { fetchImpl = globalThis.fetch } = {}) {
  const clean = String(url || '').trim()
  if (!/^https?:\/\//i.test(clean)) return { ok: false, error: 'Invalid subtitle URL' }
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'Fetch unavailable' }
  try {
    const res = await fetchImpl(clean)
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    let text = ''
    if (/\.gz($|\?)/i.test(clean) && typeof DecompressionStream === 'function' && res.body) {
      const ds = new DecompressionStream('gzip')
      const decompressed = new Response(res.body.pipeThrough(ds))
      text = await decompressed.text()
    } else {
      text = await res.text()
    }
    if (!text || text.length > 15 * 1024 * 1024 || text.includes('\0')) {
      return { ok: false, error: 'Subtitle file is empty or binary' }
    }
    return { ok: true, content: text }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) }
  }
}

export { SUB_FILE_RX }
