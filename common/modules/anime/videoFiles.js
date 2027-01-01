/**
 * The file types Shiro considers playable video for torrent selection and reporting.
 *
 * This lives below UI/util modules so the pure episode selector, renderer client, and
 * benchmark can agree on one definition. A subtitle named `Show - 01.ass` must never
 * satisfy a wanted-episode lookup and cause the real video file to be deselected.
 *
 * Not video (security audit 2026-11-12): `mpd` is a text file that points a player at other addresses, and `swf` is a Flash
 * file that runs script and that the app's player cannot play. In the Anime Tosho snapshot's 645,888 releases (1,296,580
 * video files as the list stood) none ends in .mpd and 8 end in .swf, all in one release.
 */
export const VIDEO_FILE_EXTENSIONS = [
  '3g2', '3gp', 'asf', 'avi', 'dv', 'flv', 'gxf', 'm2ts',
  'm4v', 'mkv', 'mov', 'mp4', 'mpeg', 'mpg', 'mxf', 'nut', 'ogm', 'ogv',
  'ts', 'vob', 'webm', 'wmv', 'wtv'
]

/**
 * Sound in an mp4 file: played like a video when a release has nothing else, and a dub beside the episode when it has one
 * (`playableTest`). Counted as video, "Movie.pol.m4a" made two videos of a film, and then none was downloaded.
 */
export const MP4_AUDIO_EXTENSIONS = ['m4a', 'm4b', 'm4p', 'm4r']

/** What the player can open, whatever else the release has. */
export const videoFileRx = new RegExp(`\\.(${[...VIDEO_FILE_EXTENSIONS, ...MP4_AUDIO_EXTENSIONS].join('|')})$`, 'i')
const realVideoRx = new RegExp(`\\.(${VIDEO_FILE_EXTENSIONS.join('|')})$`, 'i')

/** @param {string} path */
export function isVideoFilePath (path) {
  return realVideoRx.test(String(path || ''))
}

/**
 * Which files of a release are its videos: the real ones, or its mp4 sound files when it has no other.
 * @param {Array<{ path?: string, name?: string }>} files all files of the release
 * @returns {(file: { path?: string, name?: string } | null | undefined) => boolean}
 */
export function playableTest (files) {
  const pathOf = (file) => String(file?.path || file?.name || '')
  const hasVideo = (Array.isArray(files) ? files : []).some((file) => isVideoFilePath(pathOf(file)))
  return (file) => (hasVideo ? realVideoRx : videoFileRx).test(pathOf(file))
}
