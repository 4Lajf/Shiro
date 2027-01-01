/**
 * A file that holds several catalogue episodes ("joined file").
 *
 * Some shows are released with several short catalogue episodes in one file (The Disastrous Life of Saiki K., Onipan!: catalogue
 * episode 7 is in the file named 02). The server proves such a file for the episode asked and states what the file holds on that
 * proven file: `joined: { lo, hi, episode, place, episodes }` (server: src/live/answer-detail.mjs). `lo`, `hi` and `episode`
 * are in the FILE'S own numbering, which is not always the catalogue's; `place` (the asked episode's place inside the file,
 * from 1) and `episodes` (how many the file holds) are free of any numbering. From those two and the catalogue episode that
 * was asked the app makes the file's span in catalogue episodes (`catalogueSpan`), keeps it beside the proof, and reads it
 * here, in one place, wherever it used to assume "one file is one episode". Inside the app the span is `{ first, last }`,
 * both ends included; the app reads no span from the server under any other name.
 *
 * Pure: no store, no engine. The stored record is the app's mapping record (animehash.js): its `episodeRange` is the span.
 */

/**
 * The catalogue episodes a proven file holds, from the server's `joined` on that file and the catalogue episode that was asked:
 * first = asked - (place - 1), last = first + episodes - 1. Only when the file holds more than one episode, the place lies
 * inside it and everything is a whole number; anything else is no span, and the file is one episode as before. `lo`, `hi` and
 * `episode` are not read: they count in the file's own numbering (a file named 31-35 can hold catalogue episodes 11 to 15).
 * @param {any} joined the server's `selectedFiles[i].joined` @param {unknown} askedEpisode the catalogue episode asked
 * @returns {{ first: number, last: number } | null}
 */
export function catalogueSpan (joined, askedEpisode) {
  if (!joined || typeof joined !== 'object' || askedEpisode == null || askedEpisode === '') return null
  const asked = Number(askedEpisode)
  const place = Number(joined.place)
  const count = Number(joined.episodes)
  if (!Number.isInteger(asked) || !Number.isInteger(place) || !Number.isInteger(count)) return null
  if (count <= 1 || place < 1 || place > count) return null
  const first = asked - (place - 1)
  return first >= 0 ? { first, last: first + count - 1 } : null
}

/**
 * A span as the app carries it (`{ first, last }`), or null. One episode is not a span (a file of one episode has none).
 * @param {any} value `{ first, last }`
 * @returns {{ first: number, last: number } | null}
 */
export function provenSpan (value) {
  if (!value || typeof value !== 'object') return null
  const first = Number(value.first)
  const last = Number(value.last)
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last <= first) return null
  return { first, last }
}

/**
 * Whether a span holds an episode.
 * @param {{ first: number, last: number } | null | undefined} span @param {unknown} episode
 */
export function spanHolds (span, episode) {
  if (!span || episode == null || episode === '') return false
  const n = Number(episode)
  return Number.isInteger(n) && n >= span.first && n <= span.last
}

/** @param {any} a @param {any} b */
export const sameSpan = (a, b) => !!a && !!b && a.first === b.first && a.last === b.last

/**
 * Two proofs of one file: do they say the same thing? The same episode of the same show does. So do two episodes of the same
 * show when both proofs state the same span and each episode lies inside it: that is one joined file, proven twice. Anything
 * else is two claims on one file, and neither stands.
 * @param {{ mediaId: number, episode: number, span?: { first: number, last: number } | null }} a
 * @param {{ mediaId: number, episode: number, span?: { first: number, last: number } | null }} b
 */
export function proofsAgree (a, b) {
  if (!a || !b || a.mediaId !== b.mediaId) return false
  if (a.episode === b.episode) return true
  return sameSpan(a.span, b.span) && spanHolds(a.span, a.episode) && spanHolds(b.span, b.episode)
}

/**
 * The span a stored file record states that is sure: the server's proof wrote it (`seasonalRuntimeVerified`), or the viewer set it
 * themselves (`locked`). Else null: a range read off a file's name is not a proof and is never returned.
 * @param {any} file a mapping record's file
 */
export function recordSpan (file) {
  return file?.seasonalRuntimeVerified || file?.locked ? provenSpan(file.episodeRange) : null
}

/**
 * A file's span when the viewer says its episode `from` is `to`: as many episodes as before, starting where that puts the first.
 * @param {any} span @param {unknown} from null: the first it holds @param {unknown} to
 * @returns {{ first: number, last: number } | null}
 */
export function movedSpan (span, from, to) {
  const held = provenSpan(span)
  const target = episodeNumber(to)
  if (!held || !Number.isInteger(target)) return null
  const moved = held.first + target - (episodeNumber(from) ?? held.first)
  const first = moved < Math.min(1, target) ? target : moved
  return { first, last: first + held.last - held.first }
}

/**
 * Whether a stored file record is kept past the age at which the app stops trusting a record (a day for a show still airing, a
 * week for a finished one): a proven joined file's is. An ordinary file's record that has gone stale is read off its name
 * again and comes out the same; a joined file's name gives another answer (the file named 02 is episodes 6 to 10, and reads
 * as episode 2), so its proof is the only thing that says what it holds. The record is asked about only for a download the
 * app holds, a file being played or a file found on disk, so it is used for as long as the file is there.
 * @param {any} file a download's file record
 */
export const keptPastExpiry = (file) => !!recordSpan(file)

/** The longest run one file's name is believed to hold, as `episodeFromName.js` has it: a whole season in one name is a batch's. */
const MAX_NAMED_RUN = 13

/**
 * The episodes a file's name states when it states several (the resolver's "3 ~ 4", or the two ends), or null.
 * @param {unknown} episode
 * @returns {{ first: number, last: number } | null}
 */
export function namedRun (episode) {
  const ends = Array.isArray(episode) ? episode : typeof episode === 'string' ? episode.split('~') : []
  if (ends.length !== 2 || ends.some((end) => !/^\s*\d+\s*$/.test(String(end)))) return null
  const [first, last] = ends.map(Number)
  return last > first && last - first < MAX_NAMED_RUN ? { first, last } : null
}

/**
 * Whether a stored file record answers for an episode: it is that episode, or its span holds it (proven, or stated by its name).
 * @param {any} file @param {unknown} episode
 */
export function recordHoldsEpisode (file, episode) {
  if (!file) return false
  return file.episode === episode || spanHolds(recordSpan(file) || namedRun(file.episode), episode)
}

/**
 * The one file of a download that is known to be an episode: the server's proof says so, or the viewer did (their own choice
 * for that file). Null when no file is, or more than one claims it. A number in a file's name is not asked: episode 7 of a
 * show released five to a file is in the file named 02, and the file named 07 holds episodes 31 to 35.
 * @param {any[] | null | undefined} files a download's file records @param {unknown} mediaId @param {unknown} episode
 */
export function provenFileOf (files, mediaId, episode) {
  const show = Number(mediaId)
  const n = episode == null || episode === '' ? NaN : Number(episode)
  if (!Array.isArray(files) || !Number.isInteger(n) || !(show > 0)) return null
  const hits = files.filter((file) => file?.fileHash && (file.locked || file.seasonalRuntimeVerified) && !file.failed && Number(file.mediaId) === show && recordHoldsEpisode(file, n))
  return hits.length === 1 ? hits[0] : null
}

/** An episode's number, 0 included, or null where none is given. @param {unknown} episode @returns {number | null} */
export function episodeNumber (episode) {
  const n = episode == null || episode === '' ? NaN : Number(episode)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * The episodes a file holds, for the Library's counting: every episode of its span, else its one episode. A file on disk carries
 * the span the scan took from the stored proof (`span`, library/scan.js); a download's file record carries it as the proof wrote
 * it (`recordSpan`), or the run its name states as text (`namedRun`). Episode 0 (a prologue) is one of them; no number given is none.
 * @param {any} file a Library file, a disk-map entry or a download's file record
 * @returns {number[]}
 */
export function heldEpisodes (file) {
  const span = provenSpan(file?.span) || recordSpan(file) || namedRun(file?.episode)
  if (span) return Array.from({ length: span.last - span.first + 1 }, (_, i) => span.first + i)
  const n = episodeNumber(file?.episode)
  return n == null ? [] : [n]
}

/** Whether a file holds an episode (`heldEpisodes`). @param {any} file @param {unknown} episode */
export const holdsEpisode = (file, episode) => heldEpisodes(file).includes(Number(episode))

const slashed = (value) => String(value || '').replace(/\\/g, '/').replace(/^\/+/, '').trim().toLocaleLowerCase()
/** A bare file name shorter than this names no particular release ("01.mkv") and is not matched to a file on disk. */
const BARE_NAME_MIN = 16

/**
 * What the stored proofs say a file on disk is: the show, the episode it is filed under and, for a joined file, its span. A
 * proof remembers its file's path inside the download (`seasonalFilePath`); the file on disk is that proof's when its path
 * ends with it, on a folder boundary. Null when no proof names the path, or two proofs name it and say different things.
 * The proofs are read once, for all the files a scan asks about.
 * @param {any[] | null | undefined} items the app's stored download records (animehash.js)
 * @returns {(diskPath: unknown) => { mediaId: number, episode: number, span: { first: number, last: number } | null } | null}
 */
export function provenPaths (items) {
  /** @type {Array<{ tail: string, mediaId: number, episode: number, span: { first: number, last: number } | null }>} */
  const claims = []
  for (const item of Array.isArray(items) ? items : []) {
    for (const file of Array.isArray(item?.files) ? item.files : []) {
      if (!file?.seasonalRuntimeVerified || file.failed) continue
      const tail = slashed(file.seasonalFilePath)
      if (!tail || (!tail.includes('/') && tail.length < BARE_NAME_MIN)) continue
      const claim = { tail, mediaId: Number(file.mediaId), episode: episodeNumber(file.episode) ?? NaN, span: recordSpan(file) }
      if (claim.mediaId > 0 && Number.isInteger(claim.episode) && claim.episode >= 0) claims.push(claim)
    }
  }
  return (diskPath) => {
    const path = claims.length ? slashed(diskPath) : ''
    if (!path) return null
    let found = null
    for (const claim of claims) {
      if (path !== claim.tail && !path.endsWith(`/${claim.tail}`)) continue
      if (found && (found.mediaId !== claim.mediaId || found.episode !== claim.episode || ((found.span || claim.span) && !sameSpan(found.span, claim.span)))) return null
      found = claim
    }
    return found && { mediaId: found.mediaId, episode: found.episode, span: found.span }
  }
}

/** `provenPaths` for one path. @param {any[] | null | undefined} items @param {unknown} diskPath */
export const provenForPath = (items, diskPath) => provenPaths(items)(diskPath)

/**
 * The last catalogue episode of what is playing (the player's `nowPlaying`): the span's last when a proven joined file plays
 * (`joinedFile`, set by the player only for a proven span), else the episode itself. "Next" then goes past the whole file: the
 * episode after episode 6 of a file that holds 6 to 10 is 11, not 7 (which is the same file again). A range the player guessed
 * from a file's length is not a proven span and is left to the player's own counting.
 * @param {any} playing
 */
export function lastEpisodePlaying (playing) {
  const span = playing?.joinedFile ? provenSpan(playing.episodeRange) : null
  return span ? span.last : playing?.episode
}
