/**
 * NSFW mode classification + host eligibility for Hayase-style cascade.
 */

/**
 * @typedef {'sfw' | 'adult' | 'hentai'} NsfwMode
 */

/**
 * @typedef {'seadex' | 'animetosho' | 'tsukihime' | 'acgrip' | 'nyaa' | 'sukebei' | 'amenzb' | 'aninzb'} HostId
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
    aninzbOn = true
  } = opts

  /** @type {HostId[]} */
  const hosts = []
  /** @type {Array<{ host: HostId, reason: string }>} */
  const skipped = []

  const skip = (/** @type {HostId} */ host, reason) => { skipped.push({ host, reason }) }
  const add = (/** @type {HostId} */ host) => { hosts.push(host) }

  const sfw = nsfwMode === 'sfw'
  const nsfw = !sfw

  // SeaDex — SFW curated only; needs alID
  if (nsfw) skip('seadex', 'nsfw_skip')
  else if (!anilistId) skip('seadex', 'missing_alid')
  else add('seadex')

  // AT.xyz — SFW; needs eid
  if (nsfw) skip('animetosho', 'nsfw_skip')
  else if (!anidbEid) skip('animetosho', 'missing_eid')
  else add('animetosho')

  // TsukiHime — both; prefers alID or aid
  if (!anilistId && !anidbAid) skip('tsukihime', 'missing_id')
  else add('tsukihime')

  // acg.rip — SFW Wave B
  if (nsfw) skip('acgrip', 'nsfw_skip')
  else add('acgrip')

  // Nyaa / Sukebei — fallback only (caller gates with needFallback)
  if (sfw) {
    add('nyaa')
    skip('sukebei', 'sfw_skip')
  } else {
    add('sukebei')
    skip('nyaa', 'nsfw_skip')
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
 * Legacy helper: true when the merged pool is empty and a tracker host is scheduled.
 * Cascade uses pick failure after A+B (`!probe.ok`), which also covers non-empty pools
 * with no acceptable candidates — prefer that gate in call sites.
 * @param {unknown[]} items
 * @param {HostId[]} hosts
 */
export function needFallback (items, hosts) {
  const hasTracker = hosts.includes('nyaa') || hosts.includes('sukebei')
  if (!hasTracker) return false
  const list = Array.isArray(items) ? items : []
  return list.length === 0
}

/**
 * @param {HostId[]} hosts
 * @param {'A' | 'B' | 'C' | 'E'} wave
 */
export function hostsInWave (hosts, wave) {
  /** @type {Record<'A' | 'B' | 'C' | 'E', HostId[]>} */
  const map = {
    // Primary ID hosts — TsukiHime is demoted to extended (E); it often times out.
    A: ['seadex', 'animetosho', 'amenzb', 'aninzb'],
    B: ['acgrip'],
    C: ['nyaa', 'sukebei'],
    /** Extended / slow mirror — opt-in in the torrent modal; AutoGrab runs after A–C fail. */
    E: ['tsukihime']
  }
  const allow = new Set(map[wave])
  return hosts.filter((h) => allow.has(h))
}
