/**
 * What an NZB must look like before the app reads it (security audit 2026-11-11, second pass, row 27).
 *
 * An NZB comes from outside (a Usenet site, an extension's own link) and is read in the main process by patterns
 * (nzbManifest.js `parseNzb`, `trimNzb`). On a text made for it those patterns take time that grows with the square of its
 * length: a few megabytes of `<file` openings with no closing tag keep the whole app from answering for minutes. So the text is
 * checked first, in one pass, and one that fails is not read at all:
 * - its size, and how many files and articles it lists;
 * - every `<` is closed by a `>` before the next `<` (no tag runs into another);
 * - a `<file>` is closed by `</file>` before the next one opens;
 * - an article (`<segment ...>`) holds only its id, at most 1,024 characters, and is closed right after it.
 * Every NZB a posting program writes is like this. Pure.
 */

/** The longest NZB read, in characters. A 100 GB post in 700 KB articles lists about 150,000 of them, under 20 MB of text. */
export const MAX_NZB_CHARS = 32 * 1024 * 1024
/** The most files one NZB may list. */
export const MAX_NZB_FILES = 20_000
/** The most articles one NZB may list. */
export const MAX_NZB_SEGMENTS = 600_000
/** The longest text an article may hold (a message id is at most 250 characters). */
const MAX_SEGMENT_TEXT = 1024

const isWord = (/** @type {string} */ ch) => /[\w-]/.test(ch)

/**
 * Why an NZB is not read, or null when it may be.
 * @param {unknown} xml
 * @returns {'empty' | 'too_large' | 'malformed' | 'too_many_files' | 'too_many_segments' | null}
 */
export function nzbProblem (xml) {
  if (typeof xml !== 'string' || !xml) return 'empty'
  if (xml.length > MAX_NZB_CHARS) return 'too_large'
  let files = 0
  let segments = 0
  let inFile = false
  /** Where the article whose opening tag was just read began its text, or -1. */
  let segmentTextAt = -1
  let at = xml.indexOf('<')
  while (at >= 0) {
    const end = xml.indexOf('>', at + 1)
    const next = xml.indexOf('<', at + 1)
    if (end < 0 || (next >= 0 && next < end)) return 'malformed'
    const closing = xml[at + 1] === '/'
    const nameAt = closing ? at + 2 : at + 1
    // Enough of the tag to read its name.
    const head = xml.slice(nameAt, Math.min(end, nameAt + 8)).toLowerCase()
    const named = (/** @type {string} */ name) => head.startsWith(name) && !isWord(head[name.length] || '')
    if (segmentTextAt >= 0) {
      // Right after an article's opening tag: only its id, then its closing tag, written exactly.
      if (!closing || xml.slice(at, end + 1).toLowerCase() !== '</segment>' || at - segmentTextAt > MAX_SEGMENT_TEXT) return 'malformed'
      segmentTextAt = -1
    } else if (named('segment')) {
      if (closing || xml[end - 1] === '/') return 'malformed'
      if (++segments > MAX_NZB_SEGMENTS) return 'too_many_segments'
      segmentTextAt = end + 1
    } else if (named('file')) {
      if (closing) {
        if (!inFile || xml.slice(at, end + 1).toLowerCase() !== '</file>') return 'malformed'
        inFile = false
      } else {
        if (inFile || xml[end - 1] === '/') return 'malformed'
        if (++files > MAX_NZB_FILES) return 'too_many_files'
        inFile = true
      }
    }
    at = next
  }
  return inFile || segmentTextAt >= 0 ? 'malformed' : null
}
