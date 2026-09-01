/**
 * The file types Shiru considers playable video for torrent selection and reporting.
 *
 * This lives below UI/util modules so the pure episode selector, renderer client, and
 * benchmark can agree on one definition. A subtitle named `Show - 01.ass` must never
 * satisfy a wanted-episode lookup and cause the real video file to be deselected.
 */
export const VIDEO_FILE_EXTENSIONS = [
  '3g2', '3gp', 'asf', 'avi', 'dv', 'flv', 'gxf', 'm2ts', 'm4a', 'm4b', 'm4p', 'm4r',
  'm4v', 'mkv', 'mov', 'mp4', 'mpd', 'mpeg', 'mpg', 'mxf', 'nut', 'ogm', 'ogv', 'swf',
  'ts', 'vob', 'webm', 'wmv', 'wtv'
]

export const videoFileRx = new RegExp(`\\.(${VIDEO_FILE_EXTENSIONS.join('|')})$`, 'i')

/** @param {string} path */
export function isVideoFilePath (path) {
  return videoFileRx.test(String(path || ''))
}
