/**
 * Episode detection from a release / file name — pure regex, no Anitomy, no WASM.
 *
 * Split out of `anitomyParse.js` so the torrent client can import it. That module
 * loads anitomyscript at the top level, which is far too much to pull into the
 * background window just to answer "which file in this batch is episode 3".
 */
import { isVideoFilePath } from './videoFiles.js'
import { maskLiteralTargetTitles } from './titleOwnedTokens.js'

/** A number of four digits that can be an episode where nothing but its place says so: never a year (1900 on), nor a picture height unless the name states its own (`One Piece - 1080 [1080p]`). */
const isLongCount = (token, name) => {
  const n = Number(token)
  if (!(n >= 1000 && n < 1900)) return false
  return (n !== 1080 && n !== 1440) || /(?<!\d)(?:480|540|576|720|1080|1440|2160)[pi](?![a-z0-9])/i.test(name)
}

/** What ends a half count: the name, a space, a bracket, a dash, or in a dotted name its tags (`S01E07.5.1080p`, not `S01E07.5.Centimeters`). */
const HALF_END = String.raw`\.5(?=v\d|$|[\s_[\]()-]|\.(?:\d{3,4}[pi]\b|(?:web|bd|blu-?ray|dvd|hdtv|multi|v\d)|[a-z0-9]{2,4}$))`
const HALF_MARKED_RE = new RegExp(String.raw`(?:^|[^A-Za-z0-9])(?:S\d{1,2}E|(?<!\d[.,])\d{1,2}x|E(?:P(?:isode)?)?[\s._-]*)0*(\d{1,4})${HALF_END}`, 'i')
const HALF_DASHED_RE = new RegExp(String.raw`\s[-–—]\s+0*(\d{1,4})\.5(?:v\d+)?(?=\s*(?:[[(]|$|\.[a-z0-9]{2,4}$)|\s+[-–—]\s)`, 'i')

/** The half episode a marker states (`S01E07.5`, `EP07.5`, `1x07.5`), or null. A half episode is one of its own, never the whole one before it. @param {string} file */
function halfMarked (file) {
  const m = HALF_MARKED_RE.exec(file)
  return m ? Number(m[1]) + 0.5 : null
}

/**
 * Explicit episode marker only — `S01E02`, `01x12`, or ` - 02 `. Deliberately strict: it is
 * better to return null than to read a resolution or a year as an episode.
 * @param {string} sourceTitle
 * @returns {{ season?: number, episode: number } | null}
 */
export function explicitEpisodeFromTitle (sourceTitle) {
  // A leading hexadecimal group tag is not season zero, episode 539.
  const file = String(sourceTitle || '').replace(/(^|[\\/])\s*\[0x[0-9a-f]+\]/gi, '$1 ')
  if (halfMarked(file) != null) return null
  // Some long-running shows pad episode numbers to four digits. Only an
  // explicit episode anchor admits the extra digit; a bare year or resolution
  // must never become an episode number.
  const paddedSxe = file.match(/(?:^|[^A-Za-z0-9])S(\d{1,2})E0(\d{3})(?!\d)/i)
  if (paddedSxe && Number(paddedSxe[2]) > 0) return { season: Number(paddedSxe[1]), episode: Number(paddedSxe[2]) }
  // (Never a decimal's tail: `AC3x3 2.0x4` counts four stereo tracks.)
  const paddedNxn = file.match(/(?:^|[^A-Za-z0-9])(?<!\d[.,])(\d{1,2})x0(\d{3})(?![0-9a-z])/i)
  if (paddedNxn && Number(paddedNxn[2]) > 0) return { season: Number(paddedNxn[1]), episode: Number(paddedNxn[2]) }
  const paddedE = file.match(/(?:^|[\s._-])E(?:P(?:isode)?)?[\s._-]*0(\d{3})(?:v\d+)?(?!\.\d)(?=$|[\s[()._-])/i)
  if (paddedE && Number(paddedE[1]) > 0) return { episode: Number(paddedE[1]) }
  const paddedDashed = file.match(/\s[-–]\s+0(\d{3})(?:v\d+)?(?!\.\d)(?:\s*[([.]|\s*$)/)
  if (paddedDashed && Number(paddedDashed[1]) > 0) return { episode: Number(paddedDashed[1]) }
  const sxe = file.match(/(?:^|[^A-Za-z0-9])S(\d{1,2})E(\d{1,4})(?![0-9])/i)
  if (sxe) return { season: Number(sxe[1]), episode: Number(sxe[2]) }
  // Death Note-style `01x12` / `1x05` (not codecs like `H.264` / `x264` — those lack the season digits before x).
  const nxn = file.match(/(?:^|[^A-Za-z0-9])(?<!\d[.,])(\d{1,2})x(\d{1,3}|1[0-8]\d{2})(?![0-9a-z])/i)
  if (nxn) return { season: Number(nxn[1]), episode: Number(nxn[2]) }
  const eOnly = file.match(/(?:^|[\s._-])E(?:P(?:isode)?)?[\s._-]*(\d{1,3})(?!\.\d)(?=$|[\s[()._-])/i)
  if (eOnly) return { episode: Number(eOnly[1]) }
  const dashed = file.match(/\s[-–]\s+(\d{1,3})(?!\.\d)(?:\s*[([.]|\s*$)/)
  if (dashed) return { episode: Number(dashed[1]) }
  const long = file.match(/(?:^|[\s._-])E(?:P(?:isode)?)?[\s._-]*(\d{4})(?:v\d+)?(?!\.\d)(?=$|[\s[()._-])/i) || file.match(/\s[-–]\s+(\d{4})(?:v\d+)?(?!\.\d)(?:\s*[([.]|\s*$)/)
  if (long && isLongCount(long[1], file)) return { episode: Number(long[1]) }
  return null
}

/**
 * A `SxxExx` anchor plus any episodes chained onto it: `S01E02E03`, `S01E02-E03`,
 * `S01E02-03`. Webrips of two-part shows ship one file per pair, so reading only the
 * first number makes the second episode of every pair invisible — and an unfindable
 * episode is what makes the caller fall back to downloading the entire season.
 * A dashed number with a unit (`S01E05-10bit`, `S01E01-4K`, `S01E01-2nd Chance`) is no range.
 */
const SXE_RUN_RE = /(?:^|[^A-Za-z0-9])S(\d{1,2})E(\d{1,4})((?:[-._\s]*E\d{1,4}|-\d{1,4}(?!\d|[\s._-]*bits?\b|(?:k|d|p|i|st|nd|rd|th)\b))*)(?![0-9])/i

/** `01x12` / `01x12-13` style (same season×episode family as Death Note rips). */
const NXN_RUN_RE = /(?:^|[^A-Za-z0-9])(?<!\d[.,])(\d{1,2})x(1[0-8]\d{2}|\d{1,3})((?:[-._\s]*\d{1,3})*)(?![0-9a-z])/i

/** Dashed range with no season marker: `Show - 02-03 [1080p]`. */
const DASHED_RUN_RE = /\s[-–]\s+(\d{1,3}|1[0-8]\d{2}(?=\s*[-–]\s*\d{4}))\s*[-–]\s*(\d{1,3}|(?<=\d{4}\s*[-–]\s*)1[0-8]\d{2})(?!\.\d)(?:\s*[([.]|\s*$)/

/** Furthest a single file's episode run is believed to reach. */
const MAX_RUN_GAP = 12

/**
 * Every episode a single file covers, ascending.
 *
 * Same rules as {@link explicitEpisodeFromTitle}, but multi-episode files expand to
 * the whole run rather than just the opener. Returns `[]` when nothing parses.
 *
 * @param {string} sourceTitle
 * @returns {number[]}
 */
export function explicitEpisodesFromTitle (sourceTitle) {
  // A leading hexadecimal group tag is not season zero, episode 539.
  const file = String(sourceTitle || '').replace(/(^|[\\/])\s*\[0x[0-9a-f]+\]/gi, '$1 ')
  const run = file.match(SXE_RUN_RE)
  if (run) {
    const eps = [Number(run[2])]
    for (const m of String(run[3] || '').matchAll(/([-._\s]*E?)(\d{1,4})/g)) {
      const n = Number(m[2])
      // A continuation has to read as the next episode. Without this, `S01E02-720p`
      // hands back episode 720 — the resolution, wearing the range's clothes.
      if (!Number.isFinite(n) || n <= eps[eps.length - 1] || n - eps[eps.length - 1] > MAX_RUN_GAP) break
      if (m[1].includes('-')) {
        for (let episode = eps.at(-1) + 1; episode < n; episode++) eps.push(episode)
      }
      eps.push(n)
    }
    return dedupeEpisodes(eps)
  }
  const nxn = file.match(NXN_RUN_RE)
  if (nxn) {
    const eps = [Number(nxn[2])]
    for (const m of String(nxn[3] || '').matchAll(/([-._\s]*)(\d{1,3})/g)) {
      const n = Number(m[2])
      if (!Number.isFinite(n) || n <= eps[eps.length - 1] || n - eps[eps.length - 1] > MAX_RUN_GAP) break
      if (m[1].includes('-')) {
        for (let episode = eps.at(-1) + 1; episode < n; episode++) eps.push(episode)
      }
      eps.push(n)
    }
    return dedupeEpisodes(eps)
  }
  const dashedRun = file.match(DASHED_RUN_RE)
  if (dashedRun) {
    const from = Number(dashedRun[1])
    const to = Number(dashedRun[2])
    // Only a forward, plausible run — `- 01-1080` style noise must not expand.
    if (to > from && to - from <= MAX_RUN_GAP) {
      const eps = []
      for (let n = from; n <= to; n++) eps.push(n)
      return eps
    }
    return [from]
  }
  const single = explicitEpisodeFromTitle(file)
  return single ? [single.episode] : []
}

/**
 * @param {number[]} eps
 * @returns {number[]}
 */
function dedupeEpisodes (eps) {
  const out = []
  for (const n of eps) {
    // Episode 0 stays (`S02E00`, a prologue): dropped, the loose scan took a number of the name for it, or the whole pack was fetched.
    if (!Number.isFinite(n) || n < 0 || out.includes(n)) continue
    out.push(n)
  }
  return out.sort((a, b) => a - b)
}

/** Disc junk that can look numbered but is never the show. */
const JUNK_EXTRA_RE =
  /(?:^|[\s[(_.-])(?:NCOP|NCED|CM|(?<!AMZN[\s_.-])PV|trailer|preview|menu|creditless)(?:\s*[-#]?\s*\d+)?(?:$|[\s\])_.-])/i

/**
 * Content extras (OVA / ONA / Special / season-zero). Skipped when picking ordinary TV
 * episodes; kept — and preferred — when the AniList target is itself an extra.
 */
const CONTENT_EXTRA_TOKEN_RE =
  /(?:^|[\s[(_.-])(?:OVAs?|OADs?|ONAs?|Specials?|SPs?)(?:\s*[-#]?\s*\d+)?(?:$|[\s\])_.-]|(?<=\d)[[(])/i

/** An episode's number and what follows it: its title, in a name that has one. */
const TITLED_EPISODE_RE = /^(.*?(?:(?:^|[^A-Za-z0-9])(?:S\d{1,2}E\d{1,4}(?:-?E?\d{1,4})*|\d{1,2}x\d{2,3})(?:v\d+)?(?=[\s._-])|(?:^|\s[-–—]\s+)\d{1,4}(?:v\d+)?\s+[-–—]\s))(.+)$/i
// (Letters are written out: the phone's engine has no `\p{L}`, see torrentSelection.js.)
/** Where an episode's title ends: its tags. */
const TITLE_END_RE = /[[(]|(?:^|[\s._-])(?:\d{3,4}[pi]|4k|uhd|web(?:-?(?:dl|rip))?|bd(?:rip)?|blu-?ray|dvd(?:rip)?|hdtv|remux|multi|dual|vostfr|uncensored|repack|proper|[hx][\s._-]?26[45]|hevc|avc|av1|aac|flac|opus|subs?|subbed|dub(?:bed)?|raw|german|french|ita|eng|jpn)(?=$|[\s._-])/i
/** Words that say what an extra is beside `special`, `menu`, `preview` and `trailer`, so they make no title of it (`TV Special`, `Disc Menu`). */
const EXTRA_WORDS_RE = /^(?:tv|disc|disk|main|volume|vol|root|next|web|season|episode|ep|the|an?)$/i

/**
 * A path without the everyday words in its episode titles that also name an extra: `S01E05 - A Special Day`, `- 12 - The Menu of Truth` and
 * `S01E12.Preview.of.Hell` are episodes. The word alone (`- 05 - Special`), a preview or trailer closing the title (`- 05 - Next Episode
 * Preview`), and every word before the number (`Show Specials - 01`) stay. `OVA`, `NCOP` and the like are no everyday words.
 * @param {string} path
 */
function withoutTitleWords (path) {
  if (!/special|menu|preview|trailer/i.test(path)) return path
  return path.split(/([\\/])/).map((part) => {
    const m = TITLED_EPISODE_RE.exec(part)
    if (!m) return part
    const end = TITLE_END_RE.exec(m[2].replace(/\.[a-z0-9]{2,4}$/i, (ext) => ' '.repeat(ext.length)))
    const title = m[2].slice(0, end ? end.index : undefined).replace(/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i, '')
    const words = title.match(/[A-Za-z\u00C0-\uFFFF][A-Za-z\u00C0-\uFFFF']*/g) || []
    if (!words.some((word) => !EXTRA_WORDS_RE.test(word) && !/^(?:specials?|menu|preview|trailer)$/i.test(word))) return part
    return m[1] + title.replace(/(?<![A-Za-z])(?:specials?|menu|(?:preview|trailer)(?=[\s._-]+[A-Za-z\u00C0-\uFFFF]))(?![A-Za-z])/gi, 'x') + m[2].slice(title.length)
  }).join('')
}

/**
 * @param {string} sourceTitle
 */
export function isJunkExtraTitle (sourceTitle) {
  const title = withoutTitleWords(String(sourceTitle || ''))
  return JUNK_EXTRA_RE.test(title) || /(?:^|[\\/])(?:[^\\/]*\s)?samples?(?:[\\/]|\s*[-_.]\s*\d)/i.test(title)
}

/**
 * True when the path/name is an OVA, ONA, Special, or TVDB season-zero episode.
 * @param {string} sourceTitle
 */
export function isContentExtraTitle (sourceTitle) {
  let s = withoutTitleWords(String(sourceTitle || ''))
  const pathParts = s.split(/[\\/]/)
  if (pathParts.length > 1) {
    // A root contents list describes a mixed package, not each file's identity.
    // Only a complete season-plus-extras grammar is neutral; unknown qualifiers,
    // nested OVA directories and the basename retain their ordinary extra checks.
    pathParts[0] = pathParts[0].replace(/\(([^()]*)\)|\[([^\[\]]*)\]/g, (match, round, square) => {
      const terms = String(round || square).split('+').map(term => term.trim())
      const season = /^(?:S|Season\s*)0*[1-9]\d?$/i
      const extra = /^(?:OVAs?|OADs?|Specials?|Extras?)$/i
      return terms.length > 1 && terms.some(term => season.test(term)) &&
        terms.every(term => season.test(term) || extra.test(term)) ? ' ' : match
    })
    // Unbracketed lists use the same package convention (`S1 + S2 + OVA +
    // Movie`, `Title (2008) + OVA`, `S1 + S2 + Special EP`). Require a positive
    // season on the actual file, or a folder between the root and the file that
    // is that one season (`Show Season 1/Show - 01.mp4`), before discounting the
    // root's suffix; dedicated extras below it stay explicit, and unknown suffix
    // words do not fit this complete grammar.
    const seasonFolder = pathParts.slice(1, -1).some((segment) => /(?:^|[\s._-])(?:Season[\s._-]*|S)0*[1-9]\d?$/i.test(segment.trim()))
    if (Number(explicitEpisodeFromTitle(pathParts.at(-1))?.season) > 0 || seasonFolder) {
      pathParts[0] = pathParts[0].replace(
        /(?:\s*\+\s*(?:S(?:eason\s*)?0*[1-9]\d?|OVAs?|OADs?|Specials?(?:\s+EPs?)?|Extras?|Movies?))+(?=\s*(?:\[[^\]]*\]\s*)*$)/i,
        ' '
      )
    }
    s = pathParts.join('/')
  }
  if (!s || isJunkExtraTitle(s)) return false
  if (CONTENT_EXTRA_TOKEN_RE.test(s)) return true
  if (/\bS00E\d{1,3}\b/i.test(s)) return true
  if (/(?:^|[\\/])(?:OVA|OAD|ONAs?|Specials?|Extras?)(?:$|[\\/\s])/i.test(s)) return true
  return false
}

/**
 * Common disc extras that can look like numbered episodes.
 * Includes both junk (NCOP/PV) and content extras (OVA/Special), so ordinary TV
 * episode selection continues to ignore them.
 * @param {string} sourceTitle
 */
export function isReleaseExtraTitle (sourceTitle) {
  const s = String(sourceTitle || '')
  return isJunkExtraTitle(s) || isContentExtraTitle(s)
}

/**
 * Season / batch packs often list NCED/NCOP among bonus tracks. Those still hold
 * the show; only a release whose *identity* is the junk extra should be refused.
 * @param {string} sourceTitle
 */
function looksLikeSeriesOrBatchPack (sourceTitle) {
  const s = String(sourceTitle || '')
  if (/\b(?:season|batch|complete|int[eé]grale)\b/i.test(s)) return true
  // S01 / Season 01 — not season-zero specials numbering.
  if (/\bS(?!00)\d{1,2}\b/i.test(s)) return true
  if (/\b\d{1,3}\s*[-~–]\s*\d{1,3}\b/.test(s)) return true
  // "Show + NCED" / "S1 + OVA + NCOP" still implies the series contents.
  if (EXTRAS_LISTED_RE.test(s)) return true
  return false
}

/** "Show 01-12 + NCED + NCOP" — the pack advertises its bonus tracks, it is not one. */
const EXTRAS_LISTED_RE = /\+\s*(?:NC(?:ED|OP)|OVA|ONA|Specials?|Movies?|SPs?)\b/i

/**
 * The junk extra *is* the release: the line ends on it, optionally numbered
 * (`… - NCED 01v2`, `… NCOP 1-3`, `… - Menu`).
 */
const JUNK_EXTRA_TAIL_RE =
  /(?:^|[\s([_.-])(?:NCOP|NCED|CM|PV|trailer|preview|menu|creditless)\s*(\d{1,3}(?:v\d+)?(?:\s*[-~–]\s*\d{1,3})?)?\s*$/i

/**
 * The part of a release line that says what the release *is*, for the dedicated-extra
 * test below.
 *
 * `menu`, `preview` and `trailer` are ordinary English words, so a fansub episode title
 * carries them all the time ("Show - 12 - The Menu of Truth" is episode 12, not a disc
 * menu). Drop that tail the way `stripReleaseNoise` does before asking the question.
 * The leading group tag goes too — `[CM]` names a group. A release that puts the extra
 * in that same slot (`[NCED] Show 01`) loses the veto, which is the safer way to be
 * wrong: it is one ambiguous line against every episode title in the feed.
 *
 * @param {string} sourceTitle
 */
function junkExtraIdentityLine (sourceTitle) {
  return String(sourceTitle || '')
    .replace(/^\s*\[[^\]]*\]/, ' ')
    // "Bakugan Battle Brawlers 03 SUB - Just Do What You Want"
    .replace(/\b\d{1,3}(?:v\d+)?\s+(?:SUB|DUB|RAW)\s*[-–—]\s+.+$/i, ' ')
    // "Show - 03 - Episode Title Here"
    .replace(/\s[-–]\s*\d{1,3}(?:v\d+)?\s*[-–—]\s+.+$/i, ' ')
}

/**
 * Dedicated creditless OP/ED / PV / menu / CM release — not a season pack that
 * merely ships those as extras. `NCED 01` parses as episode 1 and must not
 * satisfy a normal TV target; file selection already refuses the same shapes
 * inside multi-file packs.
 * @param {string} sourceTitle
 */
export function isDedicatedJunkExtraTitle (sourceTitle) {
  const line = junkExtraIdentityLine(sourceTitle)
  if (!isJunkExtraTitle(line)) return false
  if (EXTRAS_LISTED_RE.test(line)) return false
  if (/\b(?:season|batch|complete|int[eé]grale)\b/i.test(line)) return false
  // Ending on the extra beats every other signal: "Show S01 - NCED 01" is a creditless
  // ED, not a season pack, and the season tag says which season it belongs to. Only a
  // *numbered* extra overrides, so "Show 01-12 NCED" — a pack whose last word happens to
  // be the bonus track — still reads as the pack it is.
  const tail = line.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ').trim()
  const owned = tail.match(JUNK_EXTRA_TAIL_RE)
  if (owned && (owned[1] || !looksLikeSeriesOrBatchPack(line))) return true
  if (looksLikeSeriesOrBatchPack(line)) return false
  return true
}

/**
 * A codec's number read as a free number: `H.264` / `x 265` give the scan below `264` after a delimiter. Only 264/265 right after an
 * H or x are codecs; a plain `One Piece 264.mkv` is episode 264 (the old token list skipped every 264 and 265, and its other
 * entries could never match a 1-3 digit token). @param {string} before the name up to the delimiter @param {string} token
 */
const isCodecNumber = (before, token) => /^26[45]$/.test(token) && /[hx]$/i.test(before)

/**
 * Episode number for one file inside a release, by name.
 *
 * Tries the strict markers first, then a padded trailing number — batch files are
 * routinely `Show_07.mkv` or `Show 07 (BD).mkv`, which carry no dash and no SxxExx.
 * Anything that parses as a resolution, codec or year is refused, and extras
 * (NCOP/PV/menu) never count. Content extras (OVA/Special) are skipped unless
 * `opts.allowContentExtras` is set — used when the AniList target is itself an OVA.
 *
 * @param {string} name file name, with or without path
 * @param {{ allowContentExtras?: boolean }} [opts]
 * @returns {number | null}
 */
export function episodeFromFileName (name, opts = {}) {
  const eps = episodesFromFileName(name, opts)
  return eps.length ? eps[0] : null
}

/**
 * The count a file name marks as its broadcast order (`- 03 (TV 07)`, `Chronological Ep03 Broadcast Ep07`,
 * `Story 03 - Aired 07`), else null. A file numbered in two orders (a DVD or chronological one beside the
 * broadcast) is the broadcast order's episode: catalogs number episodes as they aired. The mark follows a count of
 * the file's own (a bracketed `TV` count) or opens a part of the name (the word, after a dash, bracket or count), and
 * its number is a count: not a resolution (`[On Air 720p]`, `[TV 480]`), an ordinal (`Broadcast 30th`) or a date
 * (`(Aired 01.05.12)`, `[aired 03-05]`); a name's own word is no mark (`Kotobuki Broadcast 1`, `The Day It Aired 2`).
 *
 * @param {string} name file name, with or without path
 * @returns {number | null}
 */
export function broadcastOrderEpisode (name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/_/g, ' ')
  const count = String.raw`0*(\d{1,3})(?!\d|[.\-/]\d|[pi]\b|(?:st|nd|rd|th)\b)`
  // A bracketed `TV` count is one written as an episode number (`(TV 07)`, `(TV Ep7)`), not a label (`(TV 2)`).
  const tv = new RegExp(String.raw`[([]\s*TV\s*(?:(?:ep(?:isode)?\.?|#)\s*${count}|(?!0*(?:240|360|480|540|576|720)\b)(?=\d{2})${count})\s*[)\]]`, 'i').exec(base)
  const word = new RegExp(String.raw`(?<=(?:^|[([\-–—]|\d)\s*)(?:broadcast(?:\s+order)?|aired|on\s?air)\s*(?:ep(?:isode)?\.?\s*|#)?${count}`, 'i').exec(base)
  const m = tv && /\d/.test(base.slice(0, tv.index).replace(/^(?:\s*\[[^\]]*\])+/, '')) ? tv : word
  const n = m ? Number(m[1] || m[2]) : 0
  return n > 0 ? n : null
}

/**
 * Every episode one file covers, ascending — `[]` when the name yields nothing.
 *
 * The multi-episode counterpart of {@link episodeFromFileName}, which stays
 * single-valued for callers that only need "where does this file start".
 *
 * @param {string} name file name, with or without path
 * @param {{ allowContentExtras?: boolean }} [opts]
 * @returns {number[]}
 */
export function episodesFromFileName (name, opts = {}) {
  const full = String(name || '')
  const base = full.split(/[\\/]/).pop() || ''
  if (!base) return []
  if (isJunkExtraTitle(base) || isJunkExtraTitle(full)) return []
  const contentIdentity = String(opts.target?.format || '').toUpperCase() === 'TV'
    ? full.split(/[\\/]/).map(segment => maskLiteralTargetTitles(segment, opts.target)).join('/') : full
  if (!opts.allowContentExtras && isContentExtraTitle(contentIdentity)) {
    return []
  }
  const aired = broadcastOrderEpisode(base)
  if (aired) return [aired]

  // Directory episode ranges describe a batch. Only the basename can say which
  // episode these bytes contain; a root's E01 must not override a file's E07.
  const half = halfMarked(base)
  if (half != null) return [half]
  // A long count leads its title (`- 1071 - Title - 2`); one of the show's own name is followed by the episode (`- 1874 - 01`).
  const longLead = base.match(/(?:^|\s[-–—]\s)(\d{4})(?:v\d+)?\s+[-–—]\s+(?=[A-Za-z\u00C0-\uFFFF])/)
  if (longLead && isLongCount(longLead[1], base) && !SXE_RUN_RE.test(base)) return [Number(longLead[1])]
  const explicit = explicitEpisodesFromTitle(base)
  if (explicit.length) return explicit
  const halfDashed = HALF_DASHED_RE.exec(base)
  if (halfDashed) return [Number(halfDashed[1]) + 0.5]

  // A numbered subtitle begins with its episode. Numbers inside the subtitle
  // ("167 - 100 Against 1") must not replace that lead during the loose scan.
  const subtitleBase = base.replace(/^\s*\[[^\]]+\]\s*/, '')
  const episodeSubtitle = subtitleBase.match(
    /\s[-–—]\s(\d{1,3})(?:v\d+)?\s+[-–—]\s+.+\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i
  ) || subtitleBase.match(
    /^(\d{1,3})(?:v\d+)?\s+[-–—]\s+.+\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i
  )
  if (episodeSubtitle) return [Number(episodeSubtitle[1])]

  // Scene OVA naming: `Wolfs.Rain.Ova. E29.Multi.mkv` — the number sits after the
  // OVA token with no SxxExx / dashed form.
  if (opts.allowContentExtras) {
    // The count may also be glued to its kind word (`- OVA1`, `- SP01`, `_-_Special1[CRC]`, `S01OVA02-Title`); `SP` is
    // the specials' short form. A resolution right after the word (`OVA 720p`) is no count: the number must end there.
    const afterOva = base.match(/(?:^|[^A-Za-z0-9]|S\d{1,2})(?:OVAs?|OADs?|Specials?|SPs?)(?:[.\s_-]*E?|(?=\d))(\d{1,3})(?:v\d+)?(?![0-9A-Za-z])/i)
    if (afterOva) {
      const n = Number(afterOva[1])
      if (Number.isFinite(n) && n > 0) return [n]
    }
    // Season-tagged single OVA: `Mob Psycho 100 S2 OVA.mkv`. Without this, the bare
    // scan latches onto the franchise number (100) and cannot tell S2 OVA from S00E01
    // when both sit in the same parent pack.
    const seasonOva = base.match(/\bS(\d{1,2})\s*OVAs?\b/i) || full.match(/\bS(\d{1,2})\s*OVAs?\b/i)
    if (seasonOva) {
      const n = Number(seasonOva[1])
      if (Number.isFinite(n) && n > 0) return [n]
    }
  }

  // Drop the extension and every bracketed tag before looking for a bare number, so
  // `[1080p]` / `(BD 10bit)` cannot supply one.
  //
  // A trailing `.EP3` / `.EP03` is shaped exactly like an extension, so a torrent named
  // `Show.Name.EP3` — no container suffix, nothing after the episode — had its episode
  // eaten here and reached the `EP` pass below as a bare `Show.Name`. Anything followed by
  // a real extension (`Show.Name.EP3.mkv`) was never affected, which is what made this look
  // like a delimiter problem rather than an over-eager strip.
  const stem = base
    .replace(/\.(?!EP\d{1,3}$)[a-z0-9]{2,4}$/i, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    // A frame rate (`143.8561fps`) counts no episode.
    .replace(/\b\d{2,3}(?:\.\d+)?fps\b/gi, ' ')
    // Nor does a bit depth outside brackets (`ODDTAXI - 01 v2 [720p] 10-bit`): the scan below takes the last free number.
    .replace(/(?:^|(?<=[\s._-]))(?:8|10|12)[\s._-]?bits?(?![0-9A-Za-z])/gi, ' ')
    // Nor does an audio track's channel layout (`x265.Opus5.1`, `FLAC2.0`, `DDP 5.1`): its tail would read as episode 1 in every file.
    .replace(/(?:aac|flac|opus|e?-?ac-?3|ddp?|dd\+|dts(?:-?hd)?(?:[\s._-]?ma)?|truehd|l?pcm)[\s._-]?[1-9][.,][01](?![0-9])/gi, ' ')

  // `EP03` / `Ep3` glued to the number: the bare scan below needs a delimiter on both
  // sides, so `FLCL.EP3(...)` and `Brotherhood - Ep01 [...]` parse as nothing at all.
  // Only the `EP` spelling is safe to accept unspaced — a bare `E` would swallow the
  // `E` in codec tags (`E-AC-3`), and `S01E03` is already handled by the explicit pass.
  const epPrefix = stem.match(/(?:^|[\s._-])EP\s*(\d{1,3})(?=$|[\s._-]|[a-z])/i)
  if (epPrefix) {
    const n = Number(epPrefix[1])
    if (Number.isFinite(n) && n > 0) return [n]
  }
  // A scene file's `E01` between dots (`Show.E01.1080p.BluRay`), two or three digits standing alone, and the Japanese
  // episode counter (`第01話`, `第3回`) state the episode as plainly; so do the Chinese ones (`唯我独神第01话`, `山河社稷图 第2话`,
  // `第18集`; round 24: dmhy/Mikan files). A season counter (`第2季`, `第二季`) is no episode.
  const labelled = stem.match(/(?:^|[\s._-])E(\d{2,3})(?=$|[\s._-])/i) || base.normalize('NFKC').match(/第\s*(\d{1,4})\s*[話话回集]/)
  if (labelled) return [Number(labelled[1])]

  // A `v2` / `v3` revision suffix binds straight onto the episode number (`- 001v2 [BD]`),
  // and the delimiter the scan wants is on the far side of it. Whole BD packs are released
  // that way — every early file in the `[sam] Hunter x Hunter (2011)` season pack is
  // `NNNv2` — and each one parsed as no episode at all, so the pack matched the show,
  // selected nothing, and fell back to downloading all 28 files to watch one.
  // Only `v` + digit is allowed through; `1080p` and `x264` must stay unparsed.
  let found = null
  let hasPrologue = false
  for (const m of stem.matchAll(/(?:^|[\s._-])(\d{1,3})(?=v\d|$|[\s._-])/g)) {
    const token = m[1]
    if (isCodecNumber(stem.slice(0, m.index), token)) continue
    const n = Number(token)
    // `Show 00` is the prologue when nothing else counts; the 00 of Gundam 00 is its name.
    if (n === 0 && token.length === 2 && !/gundam[\s._-]*$/i.test(stem.slice(0, m.index + 1))) hasPrologue = /^(?:v\d+)?(?:[\s._-]+\d{3,4}[pi]\b.*)?\s*$/i.test(stem.slice(m.index + m[0].length))
    if (!Number.isFinite(n) || n <= 0) continue
    // The tail of `07.5`: that half episode, not episode 5. In a dotted name two digits must lead (`Show.2.5` is season 2).
    const whole = token === '5' && m[0][0] === '.' ? /(?:^|[\s_-])(\d{1,3})$|\.(\d{2,3})$/.exec(stem.slice(0, m.index)) : null
    if (whole) { found = Number(whole[1] || whole[2]) + 0.5; continue }
    // Later wins: `Show 2 - 07` is season 2 episode 7, and the episode is the tail.
    found = n
  }
  if (found != null) return [found]
  // A count after a number sign (`Puchimas! #01 - The Small Characters`, `Mahoyome #1`), where nothing else states one: an episode
  // title's `#1` after a plain number (`Show - 05 - We're #1`) never gets here.
  const numbered = stem.match(/(?:^|[\s._-])#\s*0*(\d{1,3})(?:v\d+)?(?=$|[\s._-])/)
  if (numbered && Number(numbered[1]) > 0) return [Number(numbered[1])]
  const bracketed = bracketedEpisode(base)
  if (bracketed != null) return [bracketed]
  const long = [...stem.matchAll(/(?:^|[\s._-])(\d{4})(?=v\d|$|[\s._-])/g)].map((m) => m[1]).filter((token) => isLongCount(token, base)).at(-1)
  return long ? [Number(long)] : hasPrologue ? [0] : []
}

/** Bare bracketed numbers that are resolutions written without their `p` (`[720]`), never episodes. */
const BRACKET_RESOLUTION = /^(?:240|360|480|540|576|720)$/

/**
 * The episode a file states only inside a bracket, once every unbracketed reading came up empty:
 * `[Group]_Show_[01].avi`, `[SoftSubs][EP01][314.38 MB][CRC].mp4`, or the in-season count paired
 * with the series count (`[S2][01_14]`: season two's first, the series' fourteenth). Exactly one
 * bracket may say it; two (`[01][02]`) say nothing. Sizes, CRCs, years, versions, bit depths and
 * resolutions never match: the bracket holds the count alone (or its label), 1-3 digits wide.
 *
 * @param {string} base file name without directories
 * @returns {number | null}
 */
function bracketedEpisode (base) {
  const stem = String(base || '').replace(/\.[a-z0-9]{2,4}$/i, '')
  const found = []
  for (const m of stem.matchAll(/\[([^\]]*)\]/g)) {
    const inner = m[1].trim()
    const labelled = /^(?:EP?|Episode)[\s._-]*0*(\d{1,3})(?:v\d+)?$/i.exec(inner)
    const bare = /^0*(\d{1,4})(?:v\d+)?$/.exec(inner)
    const paired = /^0*(\d{1,3})_0*(\d{1,3})$/.exec(inner)
    if (labelled) found.push(Number(labelled[1]))
    else if (bare && (bare[1].length < 4 ? !BRACKET_RESOLUTION.test(bare[1]) : isLongCount(bare[1], base))) found.push(Number(bare[1]))
    else if (paired && Number(paired[2]) > Number(paired[1])) found.push(Number(paired[1]))
  }
  return found.length === 1 ? found[0] : null
}

/**
 * Prefer main-series files over season-zero / OVA siblings when both match the
 * same episode number (S00E01 and S01E01 both parse as 1).
 * @param {string[]} list
 * @param {number[]} hits
 */
function preferMainOverExtras (list, hits) {
  if (hits.length < 2) return hits
  const main = hits.filter((i) => !isContentExtraTitle(list[i]))
  return main.length ? main : hits
}

/**
 * File indexes for an OVA / Special AniList target inside a parent-series pack.
 *
 * Restricts the search to content-extra files so S01E01 is never taken for an OVA
 * ep1. When extras are numbered but none match the wanted list (absolute OVA
 * numbering with no ani.zip map), every content-extra file is selected — short
 * OVA runs are a few hundred MB, and downloading the whole season pack instead is
 * far worse.
 *
 * `extrasKind: 'mini'` further prefers mini / S00 / Specials files and drops
 * franchise OVA featurettes (REIGEN, S2 OVA) that share the same parent pack.
 *
 * @param {string[]} list
 * @param {Set<number>} wanted
 * @param {{ extrasKind?: string | null }} [opts]
 * @returns {number[]}
 */
function wantedExtrasFileIndexes (list, wanted, opts = {}) {
  /** @type {{ i: number, ep: number | null }[]} */
  const extras = []
  for (let i = 0; i < list.length; i++) {
    const name = list[i]
    if (!isVideoFilePath(name)) continue
    if (isJunkExtraTitle(name)) continue
    if (!isContentExtraTitle(name)) continue
    extras.push({ i, ep: episodeFromFileName(name, { allowContentExtras: true }) })
  }
  if (!extras.length) {
    // Pack claims "+ OVA" but files are untagged — fall back to ordinary matching
    // with content extras allowed so a lone `Show OVA.mkv` still resolves.
    return matchWantedEpisodes(list, wanted, { allowContentExtras: true })
  }

  let pool = extras
  if (opts.extrasKind === 'mini') {
    const miniLike = (n) => /\bminis?\b/i.test(n) || /ミニ/.test(n)
    const specialsLike = (n) =>
      /\bS00E\d{1,3}\b/i.test(n) ||
      /[\\/]Specials?(?:[\\/]|$)/i.test(n) ||
      /\bSpecials?\b/i.test(n)
    const ovaFeaturette = (n) =>
      /\bREIGEN\b/i.test(n) ||
      /\bS2\s*OVA\b/i.test(n) ||
      /[\\/]OVA(?:[\\/]|$)/i.test(n)
    const named = extras.filter((e) => miniLike(list[e.i]))
    const specials = extras.filter((e) => specialsLike(list[e.i]) && !ovaFeaturette(list[e.i]))
    if (named.length) pool = named
    else if (specials.length) pool = specials
    else pool = extras.filter((e) => !ovaFeaturette(list[e.i]))
    if (!pool.length) return []
  }

  const hits = pool.filter((e) => e.ep != null && wanted.has(e.ep)).map((e) => e.i)
  if (hits.length) return hits

  // No episode overlap (Wolf's Rain OVA E27–E30 vs wanted [1]): take the extras.
  return pool.map((e) => e.i)
}

/**
 * @param {string[]} list
 * @param {Set<number>} wanted
 * @param {{ allowContentExtras?: boolean }} [opts]
 */
function matchWantedEpisodes (list, wanted, opts = {}) {
  /** @type {number[]} */
  const hits = []
  let anyParsed = false
  const wantedSeason = Number(opts?.seasonHint)
  const hasWantedSeason = Number.isFinite(wantedSeason) && wantedSeason > 0
  // `Show S01E13` for a later season's key TVDB numbers S01E13 (season 1 numbered on), or a streamer's season 1 of a run TVDB
  // files on in a later season (`BLEACH Thousand-Year Blood War S01E37`, TVDB S17E37): that key, when no file states the
  // wanted season. The verifier still proves the file.
  const absolute = Number(opts?.target?.mappedSeason) >= 1 ? Number(opts?.target?.mappedEpisode) : NaN
  const continuous = hasWantedSeason && wantedSeason > 1 && absolute > 1 && absolute !== Number(opts?.target?.nextEpisode)
  /** @type {number[]} */
  const seasonOneHits = []
  for (let i = 0; i < list.length; i++) {
    if (!isVideoFilePath(list[i])) continue
    const seasonOne = continuous && !fileCanBelongToSeason(list[i], wantedSeason) && fileCanBelongToSeason(list[i], 1)
    if (hasWantedSeason && !seasonOne && !fileCanBelongToSeason(list[i], wantedSeason)) continue
    // Multi-episode files (`S01E02E03`) must match on any episode they carry, not just
    // the one they open with, or the second of every pair looks absent and the caller
    // falls back to taking the entire pack.
    const eps = episodesFromFileName(list[i], opts)
    if (!eps.length) continue
    anyParsed = true
    if (seasonOne) { if (eps.length === 1 && eps[0] === absolute) seasonOneHits.push(i) } else if (eps.some((ep) => wanted.has(ep))) hits.push(i)
  }
  if (!hits.length) hits.push(...seasonOneHits)
  if (!anyParsed || !hits.length) return []
  return preferMainOverExtras(list, hits)
}

/** Normalize complete ordinal-season labels only; bare ordinal title words stay literal. */
export function normalizeOrdinalSeasonLabels (source) {
  const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']
  // Consume the complete label before reading an episode delimiter: in
  // `Second Season_-_01`, the 01 belongs to the episode, not to "Season".
  // An ordinal by itself (e.g. "Second Wind") remains part of the title.
  return String(source || '').replace(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d{1,2}(?:st|nd|rd|th))[\s._-]+season(?=$|[^A-Za-z0-9])/gi,
    (_label, ordinal) => ` S${/^\d/.test(ordinal) ? parseInt(ordinal, 10) : ordinals.indexOf(ordinal.toLowerCase()) + 1} `)
}

/**
 * Positive season labels in a file path are a veto, not an inference.  A plain `- 01.mkv`
 * may be the requested season when the torrent contains only that season, but an explicit
 * `S03E01` must not be selected for a Season 2 target merely because both files say episode
 * one.  Keep every label in a compound root (`S01 + S02/Season 02/01.mkv`) so a later,
 * path-specific season can still admit the file; an ambiguous compound path is left for the
 * stricter manifest verifier rather than silently assigned here.
 *
 * @param {string} source
 * @param {number} wantedSeason
 */
function fileCanBelongToSeason (source, wantedSeason) {
  const seasons = new Set()
  const text = normalizeOrdinalSeasonLabels(source)
  for (const match of text.matchAll(/(?:^|[^A-Za-z0-9])S0*([1-9]\d?)(?:E\d{1,3}|\b)/gi)) {
    const season = Number(match[1])
    if (Number.isFinite(season) && season > 0) seasons.add(season)
  }
  for (const match of text.matchAll(/(?:^|[^A-Za-z0-9])(?:season|s)[\s._-]*0*([1-9]\d?)(?!\d)/gi)) {
    const season = Number(match[1])
    if (Number.isFinite(season) && season > 0) seasons.add(season)
  }
  // `02x01` is less common but just as explicit as `S02E01`.
  for (const match of text.matchAll(/(?:^|[^A-Za-z0-9])(?<!\d[.,])0*([1-9]\d?)x0*\d{1,3}(?!\d)/gi)) {
    const season = Number(match[1])
    if (Number.isFinite(season) && season > 0) seasons.add(season)
  }
  return seasons.size === 0 || seasons.has(wantedSeason)
}

/**
 * Which files in a release cover the wanted episodes.
 *
 * Returns indexes into `names`. Empty means "no opinion" — callers must treat that as
 * take-everything rather than take-nothing, because a pack whose names we cannot read
 * is still a legitimate download.
 *
 * @param {string[]} names
 * @param {Array<number | string>} episodes wanted episode numbers
 * @param {{ extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number | null }} [opts]
 *   `seasonHint` rejects explicitly-labelled other-season files for ordinary TV targets;
 *   it is deliberately ignored for OVA/Special parent-pack lookup because `S00E01` is an
 *   extra numbering namespace, not the parent's Season 0.
 * @returns {number[]}
 */
export function wantedEpisodeFileIndexes (names, episodes, opts = {}) {
  const list = Array.isArray(names) ? names : []
  const wanted = new Set(
    // Episode 0 is an episode (a prologue, a `- 00`); a missing one is not, so null and ''
    // are dropped before `Number` can turn them into 0.
    (episodes || []).filter((e) => e != null && e !== '').map((e) => Number(e)).filter((n) => Number.isFinite(n) && n >= 0)
  )
  if (!wanted.size || !list.length) return []

  if (opts.extrasTarget) {
    return wantedExtrasFileIndexes(list, wanted, { extrasKind: opts.extrasKind || null })
  }
  return matchWantedEpisodes(list, wanted, { seasonHint: opts.seasonHint, target: opts.target })
}
