/**
 * Perceived release quality scoring for torrent ranking.
 * Higher score = better. Used as a tiebreaker after fansub group / resolution preference.
 *
 * Ladders (best → worst within each axis):
 *   codec:   AV1 > HEVC/H.265/x265 > AVC/H.264/x264 > MPEG/XviD > unknown
 *            (efficiency order — AV1/HEVC typically yield much smaller files at the same quality)
 *   depth:   10-bit > 8-bit/unknown
 *   source:  BluRay/Remux > BDRip > WEB-DL > WEBRip > HDTV > DVD > unknown
 *   audio:   lossless > Opus > EAC3/DDP > AAC > AC3 > MP3 > unknown
 *   res:     exact preferred match > higher than preferred > 1080p sweet spot > lower
 *   seeds:   healthy peer counts boost; low/zero seeders are heavily penalized (see scoreSeedHealth)
 *
 * When video/audio tags are missing (common for SubsPlease), AVC/AAC are assumed
 * unless `assumeDefaults` is false (SeaDex filenames keep exact parsed tags only).
 */

/**
 * @param {string} [title]
 * @param {{ videoResolution?: string|number, raw?: { file_name?: string, video_term?: string|string[], audio_term?: string|string[], video_resolution?: string } } | null} [parsed]
 * @param {{ preferredResolution?: string, preferredCodecs?: string[], assumeDefaults?: boolean, remake?: boolean, trusted?: boolean }} [opts]
 * @returns {number}
 */
export function scoreReleaseQuality (title, parsed = null, opts = {}) {
  return buildQualityBreakdown(title, parsed, opts).total
}

/**
 * Seed health contribution. Large enough that a "Best" encode with 2 seeders
 * loses the top slot to a slightly worse encode with many seeders.
 * @param {number | null} [seeders]
 * @returns {number}
 */
export function scoreSeedHealth (seeders) {
  if (seeders == null || !Number.isFinite(Number(seeders))) return 0
  const n = Number(seeders)
  if (n <= 0) return -100
  if (n <= 2) return -55
  if (n <= 5) return -30
  if (n <= 9) return -15
  if (n <= 19) return -5
  if (n <= 49) return 0
  if (n <= 99) return 8
  return 15
}

/**
 * @param {string} [title]
 * @param {any} [parsed]
 * @param {{ preferredResolution?: string, preferredCodecs?: string[], assumeDefaults?: boolean }} [opts]
 */
export function buildQualityBreakdown (title, parsed = null, opts = {}) {
  const hay = buildHaystack(title, parsed)
  const assumeDefaults = opts.assumeDefaults !== false
  const codecInfo = scoreCodecDetailed(hay, opts.preferredCodecs, assumeDefaults)
  const audioInfo = scoreAudioDetailed(hay, assumeDefaults)
  const bitDepth = scoreBitDepth(hay)
  const disc = scoreDisc(hay)
  const web = scoreWeb(hay)
  const source = disc + web
  const resolution = scoreResolution(hay, parsed, opts.preferredResolution)
  const total = codecInfo.score + bitDepth + source + audioInfo.score + resolution
  return {
    codec: codecInfo.score,
    codecId: codecInfo.id,
    codecAssumed: codecInfo.assumed,
    bitDepth,
    disc,
    web,
    source,
    audio: audioInfo.score,
    audioId: audioInfo.id,
    audioAssumed: audioInfo.assumed,
    resolution,
    total
  }
}

/**
 * @param {string} [title]
 * @param {any} [parsed]
 * @returns {string} 'av1' | 'hevc' | 'avc' | 'mpeg' | ''
 */
export function detectCodec (title, parsed = null) {
  const hay = buildHaystack(title, parsed)
  if (/\bAV1\b/.test(hay)) return 'av1'
  if (/\b(?:HEVC|H\.?265|X265|H265)\b/.test(hay)) return 'hevc'
  if (/\b(?:AVC|H\.?264|X264|H264)\b/.test(hay)) return 'avc'
  if (/\b(?:MPEG-?2|XVID|DIVX)\b/.test(hay)) return 'mpeg'
  return ''
}

/**
 * @param {string} [title]
 * @param {any} [parsed]
 * @returns {string} 'flac' | 'opus' | 'eac3' | 'aac' | 'ac3' | 'mp3' | ''
 */
export function detectAudio (title, parsed = null) {
  const hay = buildHaystack(title, parsed)
  if (/\b(?:FLAC|TRUEHD|TRUE-HD|DTS-?HD(?:\s*MA)?|DTSMA|MLP)\b/.test(hay)) return 'flac'
  if (/\bOPUS\b/.test(hay)) return 'opus'
  // EAC3 / DDP before AAC and before plain AC3
  if (/\b(?:E-?AC-?3|EAC3|DDP(?:\d(?:\.\d)?)?)\b/.test(hay)) return 'eac3'
  if (/\bAAC\b/.test(hay)) return 'aac'
  if (/\b(?:AC-?3|DD(?:\d(?:\.\d)?)?)\b/.test(hay)) return 'ac3'
  if (/\bMP3\b/.test(hay)) return 'mp3'
  return ''
}

/**
 * @param {string} [title]
 * @param {any} [parsed]
 */
function buildHaystack (title, parsed) {
  const parts = [
    title,
    parsed?.raw?.file_name,
    parsed?.videoResolution,
    flatTerm(parsed?.raw?.video_term),
    flatTerm(parsed?.raw?.audio_term),
    parsed?.raw?.video_resolution
  ]
  return parts.filter(Boolean).join(' ').toUpperCase()
}

/** @param {string|string[]|undefined} term */
function flatTerm (term) {
  if (!term) return ''
  return Array.isArray(term) ? term.join(' ') : String(term)
}

/**
 * @param {string} hay
 * @param {string[]} [preferredCodecs]
 * @param {boolean} assumeDefaults
 */
function scoreCodecDetailed (hay, preferredCodecs, assumeDefaults) {
  let id = ''
  if (/\bAV1\b/.test(hay)) id = 'av1'
  else if (/\b(?:HEVC|H\.?265|X265|H265)\b/.test(hay)) id = 'hevc'
  else if (/\b(?:AVC|H\.?264|X264|H264)\b/.test(hay)) id = 'avc'
  else if (/\b(?:MPEG-?2|XVID|DIVX)\b/.test(hay)) id = 'mpeg'

  let assumed = false
  if (!id && assumeDefaults) {
    id = 'avc'
    assumed = true
  }

  const base = { av1: 40, hevc: 30, avc: 12, mpeg: 0 }[id] ?? (assumed ? 12 : 8)

  // Boost / demote relative to user preferred codec order
  const order = Array.isArray(preferredCodecs) && preferredCodecs.length
    ? preferredCodecs.map((c) => String(c).toLowerCase())
    : null
  if (order && id) {
    const idx = order.indexOf(id)
    if (idx >= 0) {
      const boost = Math.max(0, (order.length - idx) * 6)
      return { id, score: base + boost - 6, assumed }
    }
  }
  return { id, score: base, assumed }
}

/** @param {string} hay */
function scoreBitDepth (hay) {
  if (/\b(?:10[\s-]?BIT|HI10P?|10BITS)\b/.test(hay)) return 12
  return 0
}

/** Blu-ray / Remux / BD — often large quality & size swings vs WEB. */
function scoreDisc (hay) {
  if (/\b(?:BDREMUX|REMUX)\b/.test(hay)) return 20
  if (/\b(?:BLURAY|BLU-RAY|BD(?:RIP)?)\b/.test(hay)) return 16
  return 0
}

/**
 * WEB family: WEB-DL (untouched) > WEBRip (re-encode) > HDTV / DVD / unknown.
 * Skipped when a disc source is present so Blu-ray isn't double-counted.
 */
function scoreWeb (hay) {
  if (scoreDisc(hay)) return 0
  if (/\bWEB-?DL\b/.test(hay)) return 12
  if (/\bWEBRIP\b/.test(hay)) return 6
  if (/\bHDTV\b/.test(hay)) return 4
  if (/\b(?:DVDRIP|DVD)\b/.test(hay)) return 2
  return 3
}

/** @deprecated use scoreDisc + scoreWeb */
function scoreSource (hay) {
  return scoreDisc(hay) + scoreWeb(hay)
}

/**
 * @param {string} hay
 * @param {boolean} assumeDefaults
 */
function scoreAudioDetailed (hay, assumeDefaults) {
  let id = ''
  let score = 4
  if (/\b(?:FLAC|TRUEHD|TRUE-HD|DTS-?HD(?:\s*MA)?|DTSMA|MLP)\b/.test(hay)) {
    id = 'flac'
    score = 10
  } else if (/\bOPUS\b/.test(hay)) {
    id = 'opus'
    score = 7
  } else if (/\b(?:E-?AC-?3|EAC3|DDP(?:\d(?:\.\d)?)?)\b/.test(hay)) {
    // Dolby Digital Plus — typically better than AAC stereo fansub tracks
    id = 'eac3'
    score = 6
  } else if (/\bAAC\b/.test(hay)) {
    id = 'aac'
    score = 5
  } else if (/\b(?:AC-?3|DD(?:\d(?:\.\d)?)?)\b/.test(hay)) {
    id = 'ac3'
    score = 3
  } else if (/\bMP3\b/.test(hay)) {
    id = 'mp3'
    score = 1
  } else if (assumeDefaults) {
    id = 'aac'
    score = 5
    return { id, score, assumed: true }
  }
  return { id, score, assumed: false }
}

/**
 * @param {string} hay
 * @param {any} parsed
 * @param {string} [preferred]
 */
function scoreResolution (hay, parsed, preferred) {
  const got = detectResolution(hay, parsed)
  const want = String(preferred || '').replace(/p$/i, '')
  if (want && got) {
    if (got === want) return 15
    if (Number(got) > Number(want)) return 8
    return 0
  }
  if (!got) return 4
  if (got === '2160') return 10
  if (got === '1080') return 15
  if (got === '720') return 8
  if (got === '540' || got === '480') return 3
  return 4
}

/**
 * @param {string} hay
 * @param {any} parsed
 * @returns {string}
 */
export function detectResolution (hay, parsed) {
  const fromParsed = String(
    parsed?.videoResolution ||
    parsed?.video_resolution ||
    parsed?.raw?.video_resolution ||
    ''
  ).replace(/p$/i, '')
  if (/^(2160|1080|720|540|480)$/.test(fromParsed)) return fromParsed
  const m = String(hay || '').match(/\b(2160|1080|720|540|480)P?\b/i)
  return m ? m[1] : ''
}

/**
 * Exact resolution gate for modal display / AutoGrab hard filter.
 * Empty wantRes ("Any") matches everything. Unknown resolution does not match a specific tier.
 * @param {string} [title]
 * @param {any} [parsed]
 * @param {string} [wantRes] e.g. '1080' or '1080p'
 * @returns {boolean}
 */
export function matchesPreferredResolution (title, parsed, wantRes) {
  const want = String(wantRes || '').replace(/p$/i, '').trim()
  if (!want) return true
  return detectResolution(title, parsed) === want
}

/**
 * Fansub revision (v2 / v3 / 01v2). Defaults to 1 when absent.
 * @param {string} [title]
 * @param {any} [parsed]
 * @returns {number}
 */
export function detectReleaseVersion (title, parsed = null) {
  const fromParsed = parsed?.release_version ?? parsed?.releaseVersion ?? parsed?.raw?.release_version
  if (fromParsed != null && String(fromParsed).trim() !== '') {
    const n = parseInt(String(fromParsed).replace(/^v/i, ''), 10)
    if (Number.isFinite(n) && n >= 1 && n <= 99) return n
  }
  const hay = [
    title,
    parsed?.file_name,
    parsed?.raw?.file_name,
    parsed?.episode_number,
    parsed?.episodeNumber
  ].filter(Boolean).join(' ')
  // "01v2", "13v3" (common Erai / SubsPlease)
  const glued = hay.match(/\b\d{1,4}v(\d{1,2})\b/i)
  if (glued) {
    const n = parseInt(glued[1], 10)
    if (Number.isFinite(n) && n >= 1 && n <= 99) return n
  }
  // Standalone "v2" / "[v3]" — not AV1 / HEVC
  const stand = hay.match(/(?:^|[\s\[(_./-])v(\d{1,2})(?=[\s\])_./-]|$)/i)
  if (stand) {
    const n = parseInt(stand[1], 10)
    if (Number.isFinite(n) && n >= 1 && n <= 99) return n
  }
  return 1
}
