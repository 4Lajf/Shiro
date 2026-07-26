/**
 * SeaDex (https://releases.moe) curated anime release lookup.
 * @see https://releases.moe/about/
 */
import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
import { status } from '@/modules/networking.js'
import Debug from 'debug'

const debug = Debug('ui:seadex')
const SEADEX_ENTRIES = 'https://releases.moe/api/collections/entries/records'
const CACHE_TTL_MS = 60 * 60 * 1000

/** @type {Map<number, { at: number, torrents: SeaDexTorrentMeta[] }>} */
const cache = new Map()

/**
 * @typedef {Object} SeaDexTorrentMeta
 * @property {string} infoHash
 * @property {boolean} isBest
 * @property {string} releaseGroup
 * @property {boolean} dualAudio
 * @property {string} tracker
 * @property {string} url
 * @property {string} created
 * @property {{ name: string, length: number }[]} files
 */

/**
 * @param {number} anilistId
 * @returns {Promise<SeaDexTorrentMeta[]>}
 */
export async function fetchSeadexTorrents (anilistId) {
  const id = Number(anilistId)
  if (!Number.isFinite(id) || id <= 0) return []
  if (status.value === 'offline') return []

  const cached = cache.get(id)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.torrents

  try {
    const url = `${SEADEX_ENTRIES}?expand=trs&filter=alID=${id}&perPage=50`
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    })
    if (!res?.ok) {
      debug(`SeaDex HTTP ${res?.status} for alID=${id}`)
      return cached?.torrents || []
    }
    const data = await res.json()
    /** @type {SeaDexTorrentMeta[]} */
    const torrents = []
    for (const entry of data?.items || []) {
      for (const tr of entry?.expand?.trs || []) {
        const infoHash = String(tr.infoHash || '').toLowerCase().trim()
        if (!infoHash || infoHash.includes('<redacted>') || infoHash.includes('redacted')) continue
        torrents.push({
          infoHash,
          isBest: !!tr.isBest,
          releaseGroup: String(tr.releaseGroup || '').trim(),
          dualAudio: !!tr.dualAudio,
          tracker: String(tr.tracker || '').trim(),
          url: String(tr.url || '').trim(),
          created: String(tr.created || ''),
          files: Array.isArray(tr.files)
            ? tr.files.map((f) => ({ name: String(f?.name || ''), length: Number(f?.length) || 0 }))
            : []
        })
      }
    }
    cache.set(id, { at: Date.now(), torrents })
    debug(`SeaDex alID=${id}: ${torrents.length} public torrents`)
    return torrents
  } catch (e) {
    debug(`SeaDex fetch failed for alID=${id}`, e?.message || e)
    return cached?.torrents || []
  }
}

/**
 * @param {string} fileName
 * @param {number} episode
 * @returns {Promise<boolean>}
 */
async function fileMatchesEpisode (fileName, episode) {
  if (!fileName || !Number.isFinite(episode)) return false
  try {
    const parsed = await parseReleaseTitle(fileName)
    const ep = Number(parsed?.episodeNumber)
    if (Number.isFinite(ep) && ep === episode) return true
    if (Array.isArray(parsed?.raw?.episode_number)) {
      const nums = parsed.raw.episode_number.map(Number).filter(Number.isFinite)
      if (nums.includes(episode)) return true
      if (nums.length >= 2) {
        const lo = Math.min(...nums)
        const hi = Math.max(...nums)
        if (episode >= lo && episode <= hi) return true
      }
    }
  } catch { /* ignore */ }

  // Lightweight fallback when Anitomy misses (e.g. " - 01v2 ")
  const pad = String(episode).padStart(2, '0')
  const name = String(fileName)
  const needles = [
    ` - ${pad} `,
    ` - ${pad}v`,
    ` - ${episode} `,
    ` - ${episode}v`,
    ` ${pad} (`,
    `[${pad}]`,
    `(${pad})`,
    `E${pad}`,
    `S01E${pad}`
  ]
  return needles.some((n) => name.includes(n))
}

/**
 * Build torrent modal results for a specific episode from SeaDex.
 * @param {import('../../../extensions').TorrentQuery} options
 * @returns {Promise<import('../../../extensions').TorrentResult[]>}
 */
export async function searchSeadexTorrentResults (options) {
  const media = options?.media
  const episode = Number(options?.episode)
  const anilistId = media?.id || options?.anilistId
  if (!anilistId || !Number.isFinite(episode) || episode < 1) return []

  const torrents = await fetchSeadexTorrents(anilistId)
  if (!torrents.length) return []

  /** @type {import('../../../extensions').TorrentResult[]} */
  const results = []

  for (const tr of torrents) {
    let title = ''
    let size = 0

    if (tr.files?.length) {
      let matched = null
      for (const file of tr.files) {
        if (await fileMatchesEpisode(file.name, episode)) {
          matched = file
          break
        }
      }
      // Single-file packs / movies: accept when episode is 1 or only one file
      if (!matched && tr.files.length === 1 && (episode === 1 || options?.movie)) {
        matched = tr.files[0]
      }
      if (!matched) continue
      title = matched.name
      size = matched.length || 0
    } else {
      title = tr.releaseGroup
        ? `[${tr.releaseGroup}] episode ${String(episode).padStart(2, '0')}`
        : `SeaDex release · ep ${episode}`
    }

    const nyaaUrl = /^https?:\/\/nyaa\.si\//i.test(tr.url) ? tr.url : ''
    const magnet = `magnet:?xt=urn:btih:${tr.infoHash}`

    results.push({
      title,
      link: magnet,
      seeders: 1,
      leechers: 0,
      downloads: 0,
      hash: tr.infoHash,
      size,
      date: tr.created ? new Date(tr.created) : new Date(),
      accuracy: 'high',
      type: tr.isBest ? 'best' : 'alt',
      trusted: true,
      seadex: true,
      seadexBest: !!tr.isBest,
      qualityScore: tr.isBest ? 200 : 150
    })

    if (nyaaUrl) {
      const nyaaId = Number(nyaaUrl.match(/\/view\/(\d+)/)?.[1])
      if (Number.isFinite(nyaaId)) results[results.length - 1].id = nyaaId
    }
  }

  results.sort((a, b) => {
    if (!!b.seadexBest !== !!a.seadexBest) return (b.seadexBest ? 1 : 0) - (a.seadexBest ? 1 : 0)
    return (b.qualityScore || 0) - (a.qualityScore || 0)
  })

  return results
}
