/** @param {any} media */
export function resolveAiredCount (media) {
  if (!media) return 0
  const nodes = media.airingSchedule?.nodes || []
  const past = nodes.filter(n => n?.airingAt && n.airingAt * 1000 <= Date.now())
  let aired = 0
  for (const n of past) if (n.episode > aired) aired = n.episode
  if (!aired && media.nextAiringEpisode?.episode) {
    aired = Math.max(0, media.nextAiringEpisode.episode - 1)
  }
  if (!aired && media.status === 'FINISHED' && media.episodes) aired = media.episodes
  return aired || 0
}

/** @param {any} media */
export function resolveTotalCount (media) {
  if (!media) return 0
  return media.episodes || resolveAiredCount(media) || 0
}

export function uniqueEpisodeCount (files = []) {
  return new Set(files.map(f => Number(f.episode)).filter(n => Number.isFinite(n) && n > 0)).size
}

/**
 * Decides the mediaId/episode to persist for a scanned library file, given the file-name
 * resolution and (optionally) a Taiga-style parent-folder resolution used only to identify the
 * show when the file name itself didn't resolve to media.
 *
 * The folder probe's synthetic episode (from a fake "- 01" filename used purely to identify the
 * show) is never used to fill in a missing episode — only a real episode parsed from the file
 * name itself counts. So a file whose show got identified via the folder but has no episode
 * number of its own is still unmatched.
 *
 * @param {{ fileMediaId?: number, fileFailed?: boolean, fileEpisode?: number, folderMediaId?: number, folderFailed?: boolean }} opts
 * @returns {{ mediaId: number, episode: number } | null}
 */
export function resolveScanMatch ({ fileMediaId, fileFailed, fileEpisode, folderMediaId, folderFailed } = {}) {
  let mediaId = fileMediaId
  const episode = Number(fileEpisode)
  if ((!mediaId || fileFailed) && folderMediaId && !folderFailed) mediaId = folderMediaId
  if (!mediaId || !Number.isFinite(episode) || episode <= 0) return null
  return { mediaId, episode }
}

export function barWidths ({ watched = 0, onDisk = 0, aired = 0, total = 0 }) {
  const t = Math.max(1, Number(total) || 0)
  const w = Math.min(t, Math.max(0, Number(watched) || 0))
  const d = Math.max(0, Number(onDisk) || 0)
  const a = Math.max(0, Number(aired) || 0)
  return {
    total: 1,
    aired: Math.min(1, a / t),
    onDisk: Math.min(1, d / t),
    watched: Math.min(1, w / t),
    overflowDisk: d > a
  }
}
