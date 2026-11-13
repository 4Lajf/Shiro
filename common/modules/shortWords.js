/**
 * Shorter words for a line of ours that has no room (owner 2026-11-13, R343: "when cut off switch to "Ep" and shorten subtitles
 * to "subs" if needed", "dont wrap use shorter wording"). A label of ours stays on one line and is never cut off: where the full
 * wording has room it stays ("Episode 7 subtitles expected in"), and only where it has not is the next shorter one shown
 * ("Ep 7 subtitles expected in", then "Ep 7 subs expected in", then with a word dropped, "Ep 7 subs in"). Which one has room is
 * measured on the page, never guessed from a width (components/FitWords.svelte). The letters are never drawn smaller (the
 * coordinator on the owner's behalf, 2026-11-13: "drop a word ... full-size letters always"). Pure, so the plain-Node selftest
 * covers it.
 */

/** "Episode" -> "Ep", keeping the capital. */
const shortEpisode = (text) => text.replace(/\b(E|e)pisode\b/g, (_, e) => `${e}p`)
/** "subtitles" -> "subs", keeping the capital. */
const shortSubtitles = (text) => text.replace(/\b(S|s)ubtitles\b/g, (_, s) => `${s}ubs`)
/** A word dropped: "subs expected in" -> "subs in" (the countdown follows, so the line still says when). */
const withoutExpected = (text) => text.replace(/\b((?:S|s)ubs) expected in\b/g, '$1 in')

/**
 * The wordings of one line, longest first: the full one, then "Ep" for "Episode", then "subs" for "subtitles" as well, then
 * "subs in" for "subs expected in". A line with none of these words has one wording.
 * @param {string | null | undefined} text
 * @returns {string[]}
 */
export function wordings (text) {
  const full = String(text ?? '')
  const ep = shortEpisode(full)
  const subs = shortSubtitles(ep)
  return [...new Set([full, ep, subs, withoutExpected(subs)])]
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
