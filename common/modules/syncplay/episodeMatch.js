/**
 * Pure helpers to catalog locally playable episodes (Library disk files + completed/seeding torrents)
 * and match a Syncplay peer's filename or shared playlist item to a file already on disk.
 */
import { episodeFromFileName, explicitEpisodeFromTitle } from '../anime/episodeFromName.js'

const STOP_WORDS = new Set([
  'mkv', 'mp4', 'webm', 'avi', 'mov', 'm4v', 'ts', 'm2ts',
  '1080p', '720p', '480p', '2160p', '4k', 'hevc', 'x265', 'x264', 'h264', 'h265', 'av1',
  '10bit', '8bit', 'aac', 'flac', 'opus', 'web', 'webrip', 'webdl', 'bluray', 'bdrip',
  'v0', 'v1', 'v2', 'v3', 'repack', 'proper', 'dual', 'audio', 'multi', 'sub', 'subs'
])

/**
 * Extract the basename from either a Windows or POSIX file path.
 * @param {string} p
 */
export function fileBaseName (p) {
  const s = String(p || '')
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  return idx >= 0 ? s.slice(idx + 1) : s
}

/**
 * Normalize a video filename for fuzzy comparison (lowercase, strip bracketed group/CRC tags, punctuation).
 * @param {string} name
 */
export function normalizeFilename (name) {
  return fileBaseName(name)
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    // The codec and the sound are no episode ("H.264", "AAC2.0", "5.1"), and 06.5 is one of its own, not episode 5.
    .replace(/(^|[^a-z0-9])(?:[hx][ ._-]?26[45]|(?:aac|ddp?a?|e?ac3|flac|opus|dts|truehd)[ ._-]?[1257]\.[01]|[57]\.1)(?![a-z0-9])/g, '$1 ')
    .replace(/((?:\d{2,4}|(?:[^\p{L}\p{N}]*- |ep?|(?:ep|episode) )\d)\.5)(?!\d)|[^\p{L}\p{N}]+/gu, (_, half) => half?.replace(/^.*- /, ' ') || ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const ROMAN_SEASON = { ii: 2, iii: 3, iv: 4 }

/** A bracket that holds only a count: `[05]`, `[05v2]`, `[00]`, `[1071]`, `[05.5]`, `[05 END]`, `[01-02]`. */
const BRACKET_COUNT_RX = /^(\d{1,4}(?:\.5)?)(\s*[-~_]\s*\d{1,4})?(?:v\d)?(?:[\s_-]*(?:END|FIN))?$/i
const NO_EPISODE_RX = /^(?:240|360|480|540|576|720|1080|1440|2160|(?:19|20)\d{2})$/

/**
 * What a filename says inside square brackets, which `normalizeFilename` drops: its season, its episode, and its counts as written
 * (`[01][02]` states two, so no episode, but is still not the file of `[03][04]`).
 * @param {string} base
 */
function readBrackets (base) {
  const inner = [...base.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].trim())
  const season = inner.join(' ').match(/(?:^|\s)(?:s|season\s*)(\d{1,2})(?:\s*e\d{1,4}(?:v\d)?)?(?=\s|$)/i)
  const counts = inner.map((text) => text.match(BRACKET_COUNT_RX)).filter((m) => m && !NO_EPISODE_RX.test(m[1]))
  // Only the brackets are read here, so a number of the title ("Mob Psycho 100 [05]") is not taken for the episode.
  const episode = inner.length ? episodeFromFileName(inner.map((text) => `[${text}]`).join(''), { allowContentExtras: true }) : null
  return {
    season: season ? Number(season[1]) : null,
    episode: episode ?? (counts.length === 1 && !counts[0][2] ? Number(counts[0][1]) : null),
    counts: counts.map((m) => `${Number(m[1])}${m[2] ? `-${Number(m[2].replace(/\D/g, ''))}` : ''}`).join()
  }
}

/**
 * Extract explicit season marker, episode number, and meaningful title tokens from a filename.
 * @param {string} name
 */
export function tokenizeFilename (name) {
  const norm = normalizeFilename(name)
  const base = fileBaseName(name)
  const brackets = readBrackets(base)

  // Detect explicit season markers (`S02`, `S2`, `Season 2`, `2nd Season`, `S02E05v2`, Roman `II`/`III`/`IV`, `Final Season`, `Part 2`).
  /** @type {number | string | null} */
  let season = null
  const sMatch =
    norm.match(/\bs(\d{1,2})\s*e\d{1,4}(?:v\d)?\b/i) ||
    norm.match(/\bs(\d{1,2})\b/i) ||
    norm.match(/\bseason\s*(\d{1,2})\b/i) ||
    norm.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i)
  if (sMatch) {
    season = Number(sMatch[1])
  } else if (brackets.season != null) {
    season = brackets.season
  } else {
    const romanMatch = norm.match(/\b(ii|iii|iv)\b/i)
    const partMatch = norm.match(/\b(?:part|cour)\s*(\d{1,2})\b/i)
    if (romanMatch) season = ROMAN_SEASON[romanMatch[1].toLowerCase()]
    else if (/\bfinal(?:\s+season)?\b/i.test(norm)) season = 'final'
    else if (partMatch) season = `part:${Number(partMatch[1])}`
  }

  // Detect episode number (`S01E04`, `S01E04v2`, `Ep 04`, `Episode 4`, a bracket like `[04]`, or trailing standalone number like `01` / `01v2`).
  let episode = null
  const seMatch = norm.match(/\bs\d{1,2}\s*e(\d{1,4}(?:\.5)?)(?:v\d)?\b/i) || norm.match(/\b(?:ep|episode)\s*(\d{1,4}(?:\.5)?)(?:v\d)?\b/i)
  const rawTokens = norm.split(' ').filter(Boolean)
  if (seMatch) {
    episode = Number(seMatch[1])
  } else if (brackets.episode != null && !explicitEpisodeFromTitle(base.replace(/\[[^\]]*\]/g, ' '))) {
    episode = brackets.episode
  } else {
    for (let i = rawTokens.length - 1; i >= 0; i--) {
      const epTok = rawTokens[i].match(/^(\d{1,4}(?:\.5)?)(?:v\d)?$/i)
      if (epTok) {
        const n = Number(epTok[1])
        if (n < 1900 || n > 2099) {
          episode = n
          break
        }
      }
    }
  }

  // Strip season/episode markers from word tokens so bidirectional coverage compares show titles cleanly.
  const titleTokens = new Set(
    rawTokens.filter((t) =>
      !STOP_WORDS.has(t) &&
      !/^[a-f0-9]{8}$/i.test(t) &&
      !/^\d+(?:\.5)?(?:v\d)?$/i.test(t) &&
      !/^s\d{1,2}(?:e\d{1,4}(?:\.5)?(?:v\d)?)?$/i.test(t) &&
      !/^(?:ep|episode)\d*(?:\.5)?(?:v\d)?$/i.test(t) &&
      !/^(?:ii|iii|iv)$/i.test(t) &&
      t !== 'season' &&
      !/^\d{1,2}(?:st|nd|rd|th)$/i.test(t)
    )
  )

  return { norm, tokens: titleTokens, season, episode, counts: brackets.counts }
}

/**
 * Score how well a local episode candidate matches a target Syncplay filename (0 = no match, 100 = exact match).
 * Uses bidirectional token coverage and strictly rejects season or episode mismatches.
 * @param {string} targetName
 * @param {{ name: string, size?: number, title?: string, episode?: number | null, _parsed?: ReturnType<typeof tokenizeFilename>, _titleTokens?: Set<string> }} candidate
 * @param {number} [targetSize]
 * @param {ReturnType<typeof tokenizeFilename> | null} [targetParsed]
 */
export function scoreFilenameMatch (targetName, candidate, targetSize = 0, targetParsed = null) {
  const targetBase = fileBaseName(targetName).trim()
  const candBase = fileBaseName(candidate?.name || '').trim()
  if (!targetBase || !candBase) return 0

  if (targetBase.toLowerCase() === candBase.toLowerCase()) {
    return targetSize > 0 && candidate.size > 0 && targetSize === candidate.size ? 100 : 96
  }

  const target = targetParsed || tokenizeFilename(targetBase)
  const cand = candidate._parsed || tokenizeFilename(candBase)

  // Reject season mismatches (e.g. "Oshi no Ko - 05" vs "Oshi no Ko S2 - 05", "S01E01" vs "S02E01", "Mob Psycho 100" vs "Mob Psycho 100 III").
  // Treat an unspecified season as Season 1 so "Show - 05" still matches "Show S01E05".
  if ((target.season ?? 1) !== (cand.season ?? 1)) {
    return 0
  }
  // Brackets with counts that name no single episode: different ones are different files.
  if (target.episode == null && cand.episode == null && target.counts && cand.counts && target.counts !== cand.counts) return 0
  if (target.norm && target.norm === cand.norm && target.episode === cand.episode) return 90

  // The Library counts whole episodes only, so a name that states a half one is believed.
  const candEpisode = Number.isInteger(cand.episode ?? 0) && candidate.episode != null && Number.isFinite(Number(candidate.episode)) && Number(candidate.episode) >= 0
    ? Number(candidate.episode)
    : cand.episode

  // If both clearly identify an episode number and they disagree, do not match.
  if (target.episode != null && candEpisode != null && target.episode !== candEpisode) {
    return 0
  }

  // Fallback to AniList show title tokens when a Library file has a bare filename (e.g. `01.mkv`).
  const candTokens = cand.tokens.size > 0
    ? cand.tokens
    : (candidate._titleTokens || (candidate.title ? tokenizeFilename(candidate.title).tokens : cand.tokens))

  if (target.tokens.size === 0 || candTokens.size === 0) return 0

  let overlap = 0
  for (const t of target.tokens) {
    if (candTokens.has(t)) overlap += 1
  }
  if (overlap === 0) return 0

  // Bidirectional coverage (F1-style): both target and candidate filename tokens must agree closely
  // (0.75 rejects subtitle-named sequels like "Kaguya-sama wa Kokurasetai Ultra Romantic" vs Season 1).
  const recall = overlap / target.tokens.size
  const precision = overlap / candTokens.size
  const minRatio = Math.min(recall, precision)
  if (minRatio < 0.75) return 0

  const harmonic = (2 * recall * precision) / (recall + precision)
  const bothEpisodeless = target.episode == null && candEpisode == null
  const baseWeight = bothEpisodeless ? 80 : 62
  const episodeBonus = target.episode != null && candEpisode === target.episode ? 18 : 0
  const sizeBonus = targetSize > 0 && candidate.size > 0 && targetSize === candidate.size ? 10 : 0
  return Math.min(88, Math.round(harmonic * baseWeight) + episodeBonus + sizeBonus)
}

/**
 * Build a unified list of locally playable episodes from Library disk files and completed/seeding torrents.
 * @param {{
 *   diskMap?: Record<string, { mediaId?: number, episode?: number, size?: number, mtime?: number }>,
 *   completedTorrents?: Array<{ infoHash: string, name?: string, size?: number, length?: number }>,
 *   seedingTorrents?: Array<{ infoHash: string, name?: string, size?: number, length?: number, done?: boolean, progress?: number }>,
 *   mediaCache?: Record<string | number, any>
 * }} sources
 * @returns {Array<{
 *   id: string,
 *   source: 'disk' | 'torrent',
 *   name: string,
 *   title: string,
 *   episode: number | null,
 *   size: number,
 *   path?: string,
 *   infoHash?: string,
 *   media?: any,
 *   mtime: number
 * }>}
 */
export function collectLocalEpisodes ({
  diskMap = {},
  completedTorrents = [],
  seedingTorrents = [],
  mediaCache = {}
} = {}) {
  /** @type {Array<any>} */
  const items = []
  const seenNames = new Set()

  for (const [filePath, meta] of Object.entries(diskMap || {})) {
    if (!filePath) continue
    const name = fileBaseName(filePath)
    if (!name) continue
    const media = meta?.mediaId ? mediaCache?.[meta.mediaId] || null : null
    const title = media?.title?.userPreferred || media?.title?.english || media?.title?.romaji || ''
    const episode = meta?.episode != null && meta.episode !== '' && Number.isFinite(Number(meta.episode)) && Number(meta.episode) >= 0
      ? Number(meta.episode)
      : null
    const parsed = tokenizeFilename(name)
    items.push({
      id: `disk:${filePath}`,
      source: 'disk',
      name,
      title,
      episode,
      size: Number(meta?.size) || 0,
      path: filePath,
      media,
      mtime: Number(meta?.mtime) || 0,
      _parsed: parsed,
      ...(parsed.tokens.size === 0 && title ? { _titleTokens: tokenizeFilename(title).tokens } : {})
    })
    seenNames.add(name.toLowerCase())
  }

  for (const list of [seedingTorrents || [], completedTorrents || []]) {
    for (const t of list) {
      if (!t?.infoHash || !t?.name) continue
      if (t.progress != null && Number(t.progress) < 1 && t.done !== true) continue
      // Prefer per-episode rows inside batch torrents when available so smart-match opens the exact episode file.
      const epRows = Array.isArray(t.episodes) && t.episodes.length ? t.episodes : null
      if (epRows) {
        let addedRow = false
        for (const row of epRows) {
          if (row?.done === false || (row?.progress != null && Number(row.progress) < 1)) continue
          const rowName = fileBaseName(row?.name || row?.path || '')
          if (!rowName || seenNames.has(rowName.toLowerCase())) continue
          seenNames.add(rowName.toLowerCase())
          addedRow = true
          items.push({
            id: `torrent:${t.infoHash}:${row.fileHash || rowName}`,
            source: 'torrent',
            name: rowName,
            title: '',
            episode: row?.episode != null && row.episode !== '' && Number.isFinite(Number(row.episode)) && Number(row.episode) >= 0 ? Number(row.episode) : null,
            size: Number(row.length) || Number(row.size) || 0,
            infoHash: t.infoHash,
            fileHash: row.fileHash || '',
            mtime: Number(t.addedAt) || 0,
            _parsed: tokenizeFilename(rowName)
          })
        }
        if (addedRow) continue
      }
      const name = fileBaseName(t.name)
      if (!name || seenNames.has(name.toLowerCase())) continue
      seenNames.add(name.toLowerCase())
      items.push({
        id: `torrent:${t.infoHash}`,
        source: 'torrent',
        name,
        title: '',
        episode: null,
        size: Number(t.size) || Number(t.length) || 0,
        infoHash: t.infoHash,
        mtime: Number(t.addedAt) || 0,
        _parsed: tokenizeFilename(name)
      })
    }
  }

  items.sort((a, b) => (b.mtime - a.mtime) || a.name.localeCompare(b.name))
  return items
}

/**
 * Find the single best local episode match for a target Syncplay filename.
 * Pre-tokenizes the target once per lookup and reuses pre-tokenized catalog entries so large Libraries stay instant.
 * @param {string} targetName
 * @param {ReturnType<typeof collectLocalEpisodes>} candidates
 * @param {number} [targetSize]
 * @param {{ minScore?: number }} [opts]
 */
export function findBestLocalMatch (targetName, candidates = [], targetSize = 0, { minScore = 65 } = {}) {
  const targetBase = fileBaseName(targetName).trim()
  if (!targetBase || !candidates?.length) return null
  const targetParsed = tokenizeFilename(targetBase)
  let best = null
  let bestScore = 0
  for (const cand of candidates) {
    const score = scoreFilenameMatch(targetBase, cand, targetSize, targetParsed)
    if (score > bestScore) {
      bestScore = score
      best = cand
    }
  }
  return bestScore >= minScore ? { candidate: best, score: bestScore } : null
}

/**
 * Determine whether two Syncplay filenames refer to the same episode (allowing different release groups,
 * rejecting different episode numbers or seasons). Never relies on duration alone since seasonal anime
 * episodes almost always share an identical ~23:40 runtime.
 * @param {string} nameA
 * @param {string} nameB
 */
export function isSameEpisodeFile (nameA, nameB) {
  const a = fileBaseName(nameA).trim()
  const b = fileBaseName(nameB).trim()
  if (!a || !b) return false
  if (a.toLowerCase() === b.toLowerCase()) return true
  return scoreFilenameMatch(a, { name: b }) >= 65
}

/**
 * Classify how a peer's open file compares to our own open file.
 * Same episode from a different release group with matching duration stays quiet (`warn: false`);
 * a different episode, different length (>2s), or different size on the exact same filename warns (`warn: true`).
 * @param {{ user: { name?: string, file?: string, duration?: number, size?: number }, selfUsername?: string, ownFile?: string, ownDuration?: number, ownSize?: number }} params
 */
export function evaluatePeerMismatch ({ user, selfUsername = '', ownFile = '', ownDuration = 0, ownSize = 0 }) {
  if (!user?.file || !ownFile || user.name === selfUsername) return { text: '', warn: false }
  const sameExact = user.file === ownFile
  const diffLength = user.duration > 0 && ownDuration > 0 && Math.abs(user.duration - ownDuration) > 2
  if (sameExact) {
    if (diffLength) return { text: 'Different length', warn: true }
    if (user.size > 0 && ownSize > 0 && user.size !== ownSize) return { text: 'Different size', warn: true }
    return { text: '', warn: false }
  }
  if (!isSameEpisodeFile(user.file, ownFile)) {
    return { text: 'Different episode', warn: true }
  }
  if (diffLength) return { text: 'Different length', warn: true }
  return { text: 'Different release', warn: false }
}

/**
 * Decide which shared playlist item to open when the current episode finishes.
 * Computes the next item from the viewer's own currently playing file rather than blindly adding 1
 * to the room's playlistIndex, so if a peer already advanced the playlist we follow their item
 * instead of skipping an episode.
 * @param {{ currentName?: string, playlist?: string[], roomIndex?: number | null }} params
 * @returns {{ action: 'follow' | 'advance' | 'none', targetIndex: number | null, targetName: string }}
 */
export function decideNextPlaylistStep ({ currentName = '', playlist = [], roomIndex = null }) {
  if (!Array.isArray(playlist) || !playlist.length) {
    return { action: 'none', targetIndex: null, targetName: '' }
  }
  const curBase = fileBaseName(currentName).trim().toLowerCase()
  let myIndex = -1
  if (curBase) {
    myIndex = playlist.findIndex((p) => fileBaseName(p).trim().toLowerCase() === curBase)
    if (myIndex < 0) {
      let bestScore = 0
      for (let i = 0; i < playlist.length; i++) {
        const s = scoreFilenameMatch(playlist[i], { name: currentName })
        if (s >= 65 && s > bestScore) {
          bestScore = s
          myIndex = i
        }
      }
    }
  }
  const validRoomIdx = typeof roomIndex === 'number' && roomIndex >= 0 && roomIndex < playlist.length ? roomIndex : null
  if (myIndex >= 0 && validRoomIdx != null && validRoomIdx !== myIndex) {
    return { action: 'follow', targetIndex: validRoomIdx, targetName: playlist[validRoomIdx] }
  }
  const baseIdx = myIndex >= 0 ? myIndex : validRoomIdx
  if (baseIdx != null && baseIdx + 1 < playlist.length) {
    return { action: 'advance', targetIndex: baseIdx + 1, targetName: playlist[baseIdx + 1] }
  }
  return { action: 'none', targetIndex: null, targetName: '' }
}

/**
 * Decide how a viewer's newly loaded video metadata should synchronize with the Syncplay room.
 * - If a peer already has the same episode open (by filename match, never duration alone): adopt the room clock.
 * - Else if the viewer just switched from a previous episode to a different episode: open at 0:00 paused
 *   and reset the room clock whenever the room was playing or past 1s so no client stays split-brained.
 * - Else if the room is playing, or a peer has a file and the room isn't parked at the end: adopt the room clock.
 * - Else if parked at the end: start cleanly at 0:00 paused and reset the room.
 * @param {{
 *   currentName?: string,
 *   prevEpisode?: string,
 *   duration?: number,
 *   playstate?: { paused?: boolean, position?: number } | null,
 *   users?: Record<string, any>,
 *   selfUsername?: string,
 *   room?: string
 * }} params
 * @returns {{ action: 'adopt' | 'reset', targetTime: number, paused: boolean, forceResetRoom: boolean } | null}
 */
export function decideMetadataSync ({ currentName = '', prevEpisode = '', duration = 0, playstate = null, users = {}, selfUsername = '', room = '' }) {
  if (!playstate) return null
  const otherPeers = Object.entries(users || {}).filter(([name, info]) => {
    if (name === selfUsername) return false
    const userRoom = typeof info?.room === 'string' ? info.room : info?.room?.name
    return !userRoom || userRoom === room
  })
  const anyPeerHasFile = otherPeers.some(([, info]) => !!info?.file?.name)
  const peerHasSameEpisode = !!currentName && otherPeers.some(([, info]) => {
    const pf = info?.file
    return !!pf?.name && isSameEpisodeFile(pf.name, currentName)
  })

  const dur = Number.isFinite(duration) && duration > 1 ? duration : 0
  const roomPlaying = playstate.paused === false
  const roomPos = Math.max(0, Number(playstate.position) || 0)
  const clampedPos = dur > 1 ? Math.min(roomPos, Math.max(0, dur - 1)) : roomPos
  const parkedAtEnd = dur > 1 && roomPos >= dur - 2
  const switchedToNewEpisode = !!prevEpisode && !!currentName && !isSameEpisodeFile(prevEpisode, currentName)

  if (peerHasSameEpisode) {
    return { action: 'adopt', targetTime: clampedPos, paused: !roomPlaying, forceResetRoom: false }
  }
  if (switchedToNewEpisode) {
    // Always sync the room cleanly to 0:00 paused when moving to a new episode that no peer has open yet,
    // avoiding split-brain between the local paused video and a stale playing room clock.
    return { action: 'reset', targetTime: 0, paused: true, forceResetRoom: roomPos > 1 || roomPlaying }
  }
  if (roomPlaying || (anyPeerHasFile && !parkedAtEnd)) {
    return { action: 'adopt', targetTime: clampedPos, paused: !roomPlaying, forceResetRoom: false }
  }
  if (parkedAtEnd) {
    return { action: 'reset', targetTime: 0, paused: true, forceResetRoom: roomPos > 1 }
  }
  return { action: 'adopt', targetTime: clampedPos, paused: true, forceResetRoom: false }
}
