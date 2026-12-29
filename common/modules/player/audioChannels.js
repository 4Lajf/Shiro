/**
 * Shared helpers to detect whether an audio track or mpv channel description is 5.1 surround.
 * Zero-dependency pure ESM so Electron main, Vite renderer, and Node selftests share one rule.
 */

const EXPLICIT_51_LAYOUT_RX = /^(?:5\.1(?:\(|$|\s)|fl-fr-fc-lfe-(?:bl-br|sl-sr)$)/i
const EXPLICIT_NON_51_LAYOUT_RX = /^(?:mono|stereo|1\.0|2\.0|2\.1|3\.0|3\.1|4\.0|4\.1|5\.0|6\.0|6\.1|7\.0|7\.1|quad|hexagonal|octagonal)(?:\(|$|\s)/i

/**
 * Check whether an mpv/FFmpeg channel layout string and/or numeric channel count denotes 5.1 surround.
 * @param {string | null | undefined} channels
 * @param {number | null | undefined} channelCount
 * @returns {boolean}
 */
export function is51ChannelSpec (channels, channelCount) {
  const layout = String(channels || '').trim().toLowerCase()
  const count = Number(channelCount) || 0
  if (layout) {
    if (EXPLICIT_51_LAYOUT_RX.test(layout)) return true
    if (EXPLICIT_NON_51_LAYOUT_RX.test(layout)) return false
  }
  return count === 6
}

/**
 * Check whether a normalized Shiro audio track or raw mpv track-list entry is a 5.1 surround track.
 * @param {any} track
 * @returns {boolean}
 */
export function is51AudioTrack (track) {
  if (!track || typeof track !== 'object') return false
  const layout = track.channels ?? track['demux-channels'] ?? ''
  const count = track.channelCount ?? track['demux-channel-count'] ?? track['channel-count'] ?? 0
  return is51ChannelSpec(layout, count)
}

/**
 * Determine from raw mpv `track-list` (preferred, unaffected by `audio-channels` downmix)
 * and optional `audio-params` fallback whether the currently selected audio track is 5.1 surround.
 * @param {Array<any> | null | undefined} trackList
 * @param {Record<string, any> | null | undefined} [audioParams]
 * @returns {boolean}
 */
export function isActiveMpvAudio51 (trackList, audioParams = null) {
  if (Array.isArray(trackList)) {
    const selectedAudio = trackList.find((t) => t && t.type === 'audio' && t.selected)
    if (selectedAudio) {
      const rawLayout = String(selectedAudio['demux-channels'] || '').trim()
      const rawCount = Number(selectedAudio['demux-channel-count']) || 0
      if (rawLayout || rawCount > 0) {
        return is51ChannelSpec(rawLayout, rawCount)
      }
    }
  }
  if (audioParams && typeof audioParams === 'object') {
    return is51ChannelSpec(audioParams.channels, audioParams['channel-count'])
  }
  return false
}
