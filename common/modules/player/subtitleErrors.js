/**
 * Why an online subtitle search or download failed, in the viewer's words; the raw text goes to the console. Pure: no app state.
 */
import { TIMED_OUT_RX, UNREACHED_RX } from './subtitleSearch.js'

/** The sites that ask for a key of the viewer's own (Settings > Player): only there can a refusal be about it. */
const HAS_KEY = new Set(['subdl', 'jimaku'])

/** @param {string[]} errors the first is told */
export function friendlySearchError (errors) {
  if (!Array.isArray(errors) || !errors.length) return ''
  const first = String(errors[0] || '')
  const provider = first.match(/^(OpenSubtitles|SubDL|Jimaku|AnimeTosho)\b/i)?.[1] || 'Subtitle sources'
  if (/\b429\b/.test(first)) return `${provider} is busy right now. Try again shortly.`
  if (/\b401\b|\b403\b/.test(first)) return HAS_KEY.has(provider.toLowerCase()) ? `${provider} rejected the API key. Check Settings > Player.` : `${provider} turned the search down. Try again later.`
  if (TIMED_OUT_RX.test(first)) return `${provider} timed out. Try again in a moment.`
  if (/\b5\d\d\b/.test(first)) return `${provider} is temporarily unavailable. Try again shortly.`
  if (UNREACHED_RX.test(first)) return `${provider} could not be reached. Check your connection and try again.`
  return `${provider} did not respond. Try again in a moment.`
}

/** @param {unknown} rawError */
export function friendlyDownloadError (rawError) {
  const raw = String(rawError || '').trim()
  if (/15 MB|ZIP|empty or binary|unsupported|does not have this episode/i.test(raw)) return raw
  if (/\b429\b/.test(raw)) return 'This subtitle site is busy right now. Try again shortly.'
  if (TIMED_OUT_RX.test(raw)) return 'The download took too long. Try again, or try another result.'
  if (/\b4\d\d\b|\b5\d\d\b/.test(raw)) return 'The subtitle file could not be fetched from this provider. Try another result.'
  if (UNREACHED_RX.test(raw)) return 'Check your connection and try again.'
  return 'Try another result.'
}
