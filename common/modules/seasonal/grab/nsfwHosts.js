/**
 * NSFW mode classification + host eligibility for Hayase-style cascade.
 */

/**
 * @typedef {'sfw' | 'adult' | 'hentai'} NsfwMode
 */

/**
 * @typedef {'seadex' | 'animetosho' | 'torrentio' | 'tsukihime' | 'tokyotosho' | 'nyaa' | 'sukebei' | 'amenzb' | 'aninzb'} HostId
 */

/**
 * @param {{ isAdult?: boolean, genres?: string[] } | null | undefined} media
 * @param {{ adult?: 'none' | 'adult' | 'hentai' }} settings
 * @returns {NsfwMode | null} null = drop from AutoGrab (adult blocked)
 */
export function classifyNsfwMode (media, settings) {
  const adultPref = settings?.adult || 'none'
  const isAdult = !!(media?.isAdult)
  const genres = (media?.genres || []).map((g) => String(g || '').toLowerCase())
  const isHentai = genres.includes('hentai')

  if (!isAdult && !isHentai) return 'sfw'
  if (adultPref === 'none') return null
  if (isHentai) {
    if (adultPref !== 'hentai') return null
    return 'hentai'
  }
  // Adult (non-hentai) media — allowed when adult or hentai pref
  return 'adult'
}

/**
 * @param {{
 *   nsfwMode: NsfwMode,
 *   anilistId?: number | null,
 *   anidbAid?: number | null,
 *   anidbEid?: number | null,
 *   usenetOn?: boolean,
 *   amenzbKey?: string,
 *   aninzbOn?: boolean
 * }} opts
 * @returns {{ hosts: HostId[], skipped: Array<{ host: HostId, reason: string }> }}
 */
export function hostsFor (opts) {
  const {
    nsfwMode,
    anilistId,
    anidbAid,
    anidbEid,
    usenetOn = false,
    amenzbKey = '',
    aninzbOn = true,
    kitsuId = null,
    imdbId = ''
  } = opts

  /** @type {HostId[]} */
  const hosts = []
  /** @type {Array<{ host: HostId, reason: string }>} */
  const skipped = []

  const skip = (/** @type {HostId} */ host, reason) => { skipped.push({ host, reason }) }
  const add = (/** @type {HostId} */ host) => { hosts.push(host) }

  const sfw = nsfwMode === 'sfw'
  const hentai = nsfwMode === 'hentai'
  // `adult` (AniList isAdult, no Hentai genre — Redo of Healer / citrus-adjacent) lives on
  // Nyaa and the SFW ID hosts. Only genre-Hentai (`hentai`) is sukebei-scoped. Collapsing
  // both to sukebei left adult TV with zero Nyaa hits while euphoria-class OVAs still
  // needed sukebei — the classification already knew the difference; the matrix did not.
  const sukebeiOnly = hentai

  // SeaDex — SFW curated only; needs alID
  if (sukebeiOnly) skip('seadex', 'nsfw_skip')
  else if (!anilistId) skip('seadex', 'missing_alid')
  else add('seadex')

  // AT.xyz — SFW. Three addressing modes, any one of which is enough: the episode id for
  // per-episode releases, the anime id for batches (and for movies and specials, which
  // have no episode links at all), and a title search when the mapping has neither. The
  // reason key stays `missing_eid` because the cascade and client both branch on it.
  if (sukebeiOnly) skip('animetosho', 'nsfw_skip')
  else if (!anidbEid && !anidbAid && !anilistId) skip('animetosho', 'missing_eid')
  else add('animetosho')

  // Torrentio — id-addressed by Kitsu (or IMDb); no title, so nothing to flood.
  if (sukebeiOnly) skip('torrentio', 'nsfw_skip')
  else if (!kitsuId && !imdbId) skip('torrentio', 'missing_id')
  else add('torrentio')

  // Tokyo Toshokan — miss-only escalation; needs a title to search at all.
  if (sukebeiOnly) skip('tokyotosho', 'nsfw_skip')
  else add('tokyotosho')

  // TsukiHime — both; prefers alID or aid
  if (!anilistId && !anidbAid) skip('tsukihime', 'missing_id')
  else add('tsukihime')

  // Nyaa / Sukebei — tracker wave. Hentai → sukebei only; adult-non-hentai → nyaa
  // (same as SFW trackers). Optional: adult could escalate to sukebei on empty later.
  if (sukebeiOnly) {
    add('sukebei')
    skip('nyaa', 'nsfw_skip')
  } else {
    add('nyaa')
    skip('sukebei', sfw ? 'sfw_skip' : 'adult_nyaa_primary')
  }

  // Newznab
  if (!usenetOn) {
    skip('amenzb', 'usenet_off')
    skip('aninzb', 'usenet_off')
  } else {
    if (amenzbKey) add('amenzb')
    else skip('amenzb', 'missing_api_key')
    if (aninzbOn) add('aninzb')
    else skip('aninzb', 'disabled')
  }

  return { hosts, skipped }
}


/**
 * Display names for host ids. The ids are internal routing keys — showing `tokyotosho`
 * or `amenzb` in the UI leaks an implementation detail and reads like a typo. Anything
 * unlisted falls back to its id rather than being hidden, so a newly added host is
 * visibly unlabelled instead of silently invisible.
 * @type {Record<string, string>}
 */
export const HOST_LABELS = {
  seadex: 'SeaDex',
  animetosho: 'AnimeTosho',
  torrentio: 'Torrentio',
  tsukihime: 'TsukiHime',
  tokyotosho: 'Tokyo Toshokan',
  nyaa: 'Nyaa',
  sukebei: 'Sukebei',
  amenzb: 'ameNZB',
  aninzb: 'aniNZB'
}

/** @param {string} host */
export function hostLabel (host) {
  return HOST_LABELS[String(host)] || String(host)
}

/**
 * @param {HostId[]} hosts
 * @param {'A' | 'C' | 'E'} wave
 */
export function hostsInWave (hosts, wave) {
  /** @type {Record<'A' | 'C' | 'E', HostId[]>} */
  const map = {
    // Primary ID hosts — TsukiHime is demoted to extended (E); it often times out.
    A: ['seadex', 'animetosho', 'amenzb', 'aninzb'],
    C: ['nyaa', 'sukebei'],
    /**
     * Extended / slow mirror — opt-in in the torrent modal; AutoGrab runs after A–C fail.
     *
     * Torrentio sits here rather than in A because it is a general-purpose streaming
     * index, not an anime one: it carries none of the signals the rest of the pipeline
     * relies on — no trusted flag, no remake flag, no reliable size or upload date — so
     * its rows arrive stripped of everything the ranking uses to tell a good release from
     * a bad one. Measured on Mushoku Tensei, that let a "1080p S01 batch" reported as
     * 173 MiB take the top four slots ahead of real Blu-ray encodes. It is still worth
     * asking when the anime-native hosts come back empty.
     */
    E: ['torrentio', 'tsukihime', 'tokyotosho']
  }
  const allow = new Set(map[wave])
  return hosts.filter((h) => allow.has(h))
}
