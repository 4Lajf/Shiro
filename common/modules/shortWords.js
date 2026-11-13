/**
 * Shorter words for a line of ours that has no room (owner 2026-11-13, R343: "when cut off switch to "Ep" and shorten subtitles
 * to "subs" if needed", "dont wrap use shorter wording"). A label of ours stays on one line and is never cut off: where the full
 * wording has room it stays ("Episode 7 subtitles expected in"), and only where it has not is the next shorter one shown
 * ("Ep 7 subtitles expected in", then "Ep 7 subs expected in"). Which one has room is measured on the page, never guessed from
 * a width (components/FitWords.svelte). Pure, so the plain-Node selftest covers it.
 */

/** "Episode" -> "Ep", keeping the capital. */
const shortEpisode = (text) => text.replace(/\b(E|e)pisode\b/g, (_, e) => `${e}p`)
/** "subtitles" -> "subs", keeping the capital. */
const shortSubtitles = (text) => text.replace(/\b(S|s)ubtitles\b/g, (_, s) => `${s}ubs`)

/**
 * The wordings of one line, longest first: the full one, then "Ep" for "Episode", then "subs" for "subtitles" as well. A line
 * with neither word has one wording.
 * @param {string | null | undefined} text
 * @returns {string[]}
 */
export function wordings (text) {
  const full = String(text ?? '')
  const ep = shortEpisode(full)
  return [...new Set([full, ep, shortSubtitles(ep)])]
}

/**
 * Which wording a room takes: the first (longest) one whose width fits, else the last (shortest) one, which then does not fit.
 * Half a pixel is forgiven (measured widths are fractions of pixels).
 * @param {number[]} widths each wording's width on one line, longest wording first
 * @param {number} room the width there is
 * @returns {{ index: number, fits: boolean }}
 */
export function wordingThatFits (widths, room) {
  for (let i = 0; i < widths.length; i++) if (widths[i] <= room + 0.5) return { index: i, fits: true }
  return { index: Math.max(0, widths.length - 1), fits: false }
}

/**
 * Even the shortest wording has no room: how much smaller its letters are drawn so that it has, never smaller than `smallest`
 * of their size (then it does not fit, and the caller is told).
 * @param {number} width the wording's width at full size
 * @param {number} room the width there is
 * @param {number} [smallest] the smallest size allowed, as a part of the full size
 * @returns {{ scale: number, fits: boolean }}
 */
export function lettersScale (width, room, smallest = 0.8) {
  if (!(width > 0) || width <= room + 0.5) return { scale: 1, fits: true }
  const wanted = (room - 0.5) / width
  if (wanted >= smallest) return { scale: wanted, fits: true }
  return { scale: Math.min(1, Math.max(0, smallest)), fits: false }
}
