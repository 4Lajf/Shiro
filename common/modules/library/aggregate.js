import { resolveAiredCount, resolveTotalCount, uniqueEpisodeCount } from './episodeMath.js'

/**
 * @param {{ media: any, diskFiles?: any[], torrentEpisodes?: number[], torrentHashes?: string[] }} opts
 * @returns {import('./types.js').LibraryCard}
 */
export function buildLibraryCard ({ media, diskFiles = [], torrentEpisodes = [], torrentHashes = [] }) {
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
    torrentHashes: torrentHashes || []
  }
}

export function mediaSortTitle (media) {
  return (media?.title?.userPreferred || media?.title?.english || media?.title?.romaji || '').toLowerCase()
}
