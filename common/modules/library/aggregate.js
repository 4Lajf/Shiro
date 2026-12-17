import { resolveAiredCount, resolveTotalCount, uniqueEpisodeCount } from './episodeMath.js'

/**
 * @param {{ media: any, diskFiles?: any[], torrentEpisodes?: number[], torrentHashes?: string[], torrentBytes?: number }} opts
 * @returns {import('./types.js').LibraryCard}
 */
export function buildLibraryCard ({ media, diskFiles = [], torrentEpisodes = [], torrentHashes = [], torrentBytes = 0 }) {
  const fromTorrent = torrentEpisodes.map(episode => ({
    path: '', episode, mtime: 0, size: 0, source: 'torrent'
  }))
  const files = [...diskFiles, ...fromTorrent]
  const onDisk = uniqueEpisodeCount(files)
  return {
    media,
    watched: media?.mediaListEntry?.progress || 0,
    onDisk,
    aired: resolveAiredCount(media),
    total: resolveTotalCount(media),
    files: diskFiles,
    // Kept separate from `files` (scan-only, real paths) so actions.js can treat torrent
    // availability as "already have it" for play/download decisions without callers mistaking
    // a torrent episode for a deletable on-disk path (see `planRemoval`).
    torrentEpisodes: [...torrentEpisodes],
    torrentHashes: torrentHashes || [],
    torrentBytes: Number(torrentBytes) || 0
  }
}

export function mediaSortTitle (media) {
  return (media?.title?.userPreferred || media?.title?.english || media?.title?.romaji || media?.title?.native || '').toLowerCase()
}

const SEASON_LABELS = {
  WINTER: 'Winter',
  SPRING: 'Spring',
  SUMMER: 'Summer',
  FALL: 'Fall'
}

/** @param {any} media */
export function formatMediaSeason (media) {
  const season = SEASON_LABELS[media?.season]
  const year = media?.seasonYear
  if (season && year) return `${season} ${year}`
  if (season) return season
  if (year) return String(year)
  return ''
}
