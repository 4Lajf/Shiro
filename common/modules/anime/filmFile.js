/**
 * Which file of a release is the film. A film is asked for as episode 1, and that is also the number of an extra beside it ("Interview 1"),
 * while the film itself mostly has no number at all. The one rule for torrents (torrentDelivery.js `intentFileSelection`) and for Usenet
 * posts (seasonal/grab/nzbSelection.js). Pure.
 */
import { isJunkExtraTitle, isReleaseExtraTitle } from './episodeFromName.js'
import { isVideoFilePath } from './videoFiles.js'
import { isDangerousTorrentFileName } from '../torrentSafety.js'
import { collectMediaTitles } from './askedMediaFallback.js'

/** A film in one piece; one that AniList lists in several episodes is asked for by episode. @param {any} media */
export const isFilm = (media) => media?.format === 'MOVIE' && !(Number(media.episodes) > 1)

/** So many of a film's titles go with its request, each so long at most: they are stored with it. */
const MAX_TITLES = 12
const MAX_TITLE_LENGTH = 120
/** @param {unknown} titles @returns {string[]} */
export const boundedTitles = (titles) => [...new Set((Array.isArray(titles) ? titles : []).flatMap((title) => typeof title === 'string' && title.trim() ? [title.trim().slice(0, MAX_TITLE_LENGTH)] : []))].slice(0, MAX_TITLES)
/** What a film is called, to find its file by. @param {any} media */
export const filmTitles = (media) => boundedTitles(collectMediaTitles(media))

/**
 * What a request says of the show it is for: a film and what it is called, or that it is none. Nothing where that is not known, as in a
 * request saved by an older version. @param {any} media @returns {{ isFilm?: boolean, filmTitles?: string[] }}
 */
export function filmMark (media) {
  if (!media?.format) return {}
  const titles = isFilm(media) ? filmTitles(media) : []
  return { isFilm: isFilm(media), ...(titles.length ? { filmTitles: titles } : {}) }
}

/** A video beside a film or an episode that is none: an opening, a preview, a sample. @param {string} name */
export const isNoVideoOfItsOwn = (name) => isJunkExtraTitle(name) || /(?:^|[\s[(_.-])sample(?:$|[\s\])_.-])/i.test(name)

/** A name without its ending, brackets, years and picture heights. @param {string} name */
const bare = (name) => name.replace(/\.\w{2,4}$/, '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/(?<!\d)(?:(?:19|20)\d{2}|\d{3,4}[pi])(?![a-z\d])/gi, ' ')
const inWords = (text) => text.toLowerCase().replace(/[\s._-]+/g, ' ').trim()
/** What a name says before its first number; null when it has none. @param {string} name */
const beforeNumber = (name) => { const text = /^(.*?)\d/.exec(bare(name))?.[1]; return text == null ? null : inWords(text) }
/** What a name says before its first number, part or tag. @param {string} name */
const titleOf = (name) => inWords(bare(name).replace(/(?:\d|(?:^|[\s._-])(?:cd|dis[ck]|part|pt|vol(?:ume)?|zenpen|ch[uū]+hen|k[oō]u?hen|前編|中編|後編|(?:first|second|latter)[\s._-]half|bd(?:rip)?|blu-?ray|web(?:-?(?:dl|rip))?|dvd(?:rip)?|hdtv|remux|uhd|hevc|avc|[hx][\s.]?26[45])(?=$|[\s._\d-])).*$/is, ''))

/** What a video beside a film says it is, in its name or as its folder's. */
const EXTRA_WORD = /(?:^|[\s[(_.-])(?:making[\s._-]*of|behind[\s._-]+the[\s._-]+scenes?|interviews?|entrevistas?|intervist[ae]|entretiens?|bonus(?:es)?|extras?|featurettes?|commentary|storyboards?|trailers?|teasers?|promos?|deleted[\s._-]+scenes?|stage[\s._-]+greetings?|digest|documentary)(?=$|[\s\])_.\d-])|特典|メイキング/i
const EXTRA_FOLDER = /^(?:extras?|bonus(?:es)?|featurettes?|interviews?|trailers?|making[\s._-]*of|behind[\s._-]+the[\s._-]+scenes)$/i
/** Films lie in a folder of this name as often as extras do. */
const SPECIALS_FOLDER = /^(?:specials?|season[\s._-]*0+|s00)$/i
const foldersOf = (/** @type {string} */ path) => path.split(/[\\/]/).slice(0, -1).map((folder) => folder.trim())
const SEASON_0 = /(?<![a-z\d])S0+E\d+/i
/** @param {string} name */
const saysExtra = (name) => isReleaseExtraTitle(name.replace(SEASON_0, ' ')) || EXTRA_WORD.test(name)

/** A plain episode's mark; season 0 holds films too. */
const EPISODE_MARK = /(?<![a-z\d])(?:S(?!0+E)\d{1,2}[\s._-]*E\d|\d{1,2}x\d{2,3}(?!\d))/i
const FILM_WORD = /(?:^|[^a-z])(?:movies?|films?|gekijou?ban|eiga)(?![a-z])|劇場版|映画/i
/** So many videos numbered in one row, with no word of a film, are a series' episodes. */
const EPISODE_ROW = 3

/** Where a name's tags begin: a year or a picture height after something else, a source, a codec. */
const TAGS = /[\s._-]+(?:(?:19|20)\d{2}|\d{3,4}[pi]|bd(?:rip|remux)?|blu-?ray|web(?:-?(?:dl|rip))?|dvd(?:rip)?|hdtv|remux|uhd|4k|hevc|avc|av1|[hx][\s.]?26[45]|(?:8|10)[\s._-]?bits?|multi|dual|vostfr|aac|flac|opus|e?ac-?3|ddp?|dts|truehd)(?=$|[\s._\d-]).*$/is
const SMALL_WORDS = new Set(['the', 'movie', 'film', 'gekijouban', 'gekijoban', 'eiga', 'a', 'an', 'of', 'and', 'to', 'in', 'no', 'wa', 'ga', 'ni', 'wo', 'de'])
/**
 * The words of a name or a title; a number is a word of its own, without leading zeros ("05" is 5, "3.33" stays one).
 * (The ranges are written out: the phone's engine has no `\p{L}`, see torrentSelection.js.)
 * @param {string} text
 */
const wordsOf = (text) => (text.normalize('NFD').replace(/[\u0300-\u036f'\u2019]/g, '').normalize('NFKC').toLowerCase().replace(/劇場版|映画/g, ' ')
  .match(/(?<![a-z\d])\d{1,2}\.\d{1,2}(?![a-z\d])|[a-z0-9\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+/g) || []).map((word) => /^\d/.test(word) ? word.replace(/^0+(?=\d)/, '') : word)
const isNumber = (/** @type {string} */ word) => /^\d+(?:\.\d+)?$/.test(word)
const numbersIn = (/** @type {string[]} */ words) => words.filter(isNumber)
/** The same number; a film released again counts its decimals on (Evangelion 1.0, 1.11). @param {string} a @param {string} b */
const isSameNumber = (a, b) => a === b || (a.includes('.') && b.includes('.') && parseInt(a) === parseInt(b))
const areSame = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.length === b.length && a.every((one, at) => isSameNumber(one, b[at]))
/** @param {string[]} words */
const mainOf = (words) => { const main = words.filter((word) => !SMALL_WORDS.has(word)); return main.every(isNumber) ? words : main }
const cutTags = (/** @type {string} */ name) => wordsOf(name.replace(/\.\w{2,4}$/, '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').trim().replace(TAGS, ''))

/**
 * What a film's titles are compared by: each, and each of a numbered film up to its number ("Made in Abyss Movie 3: ...").
 * @param {string[]} titles @returns {string[][]}
 */
function comparedTitles (titles) {
  return titles.flatMap((title) => {
    const words = wordsOf(title.replace(TAGS, (tags) => /^[\s._-]+(?:19|20)\d{2}$/.test(tags) ? '' : tags))
    const end = words.reduce((last, word, at) => isNumber(word) ? at : last, 0)
    return [words, ...(end > 0 && end < words.length - 1 ? [words.slice(0, end + 1)] : [])].filter((one) => one.length)
  })
}

/**
 * How well a file's name fits a film: 3 when it says the title and nothing its titles do not, 2 when it is the first of a row called so, 1 when
 * it says more before or between, 0 when it is not that film: another number, or the title and then more of its own ("One Piece Film Red" is not "One Piece").
 * @param {string} name @param {string[][]} titles @param {boolean} isEpisode whether it is one of a row that looks like a series' episodes
 */
function titleFit (name, titles, isEpisode) {
  const words = cutTags(name)
  const numbers = numbersIn(words)
  const numbered = titles.filter((title) => numbersIn(title).length)
  const isNumbered = numbered.some((title) => areSame(numbersIn(title), numbers))
  if (numbers.length && numbered.length && !isNumbered) return 0
  const own = mainOf(words)
  const known = new Set(titles.flat())
  let best = 0
  for (const title of titles) {
    // An episode only when it is called that, word for word, or its own title after the number is the film's.
    if (isEpisode && words.join(' ') === title.join(' ')) return 3
    const main = mainOf(title)
    const isWhole = own.join('') === main.join('') && areSame(numbersIn(own), numbersIn(main))
    if (!isEpisode && isWhole) return 3
    // The first film of a row is often called as the row is: "Film" is the file "Film 1".
    if (!isEpisode && own.length > 1 && own.at(-1) === '1' && own.slice(0, -1).join('') === main.join('')) best = Math.max(best, 2)
    const holds = (/** @type {string} */ word) => own.some((one) => one === word || (isNumber(one) && isNumber(word) && isSameNumber(one, word)))
    // Said shorter, to its end: "Demon Slayer Mugen Train". Its beginning alone is the show's own name.
    const isShort = own.length > 2 && own.at(-1) === main.at(-1) && own.every((word) => main.includes(word)) && main.slice(0, own.length).join(' ') !== own.join(' ')
    const text = main.filter((word) => !isNumber(word))
    if (!isShort && !(text.length && text.every(holds))) continue
    const last = Math.max(...main.map((word) => own.lastIndexOf(word)))
    const number = own.findIndex(isNumber)
    if (isEpisode && !(number >= 0 && last > number)) continue
    if (own.slice(last + 1).some((word) => !known.has(word) && !(isNumber(word) && isNumbered))) continue
    best = Math.max(best, own.every((word) => known.has(word) || (isNumber(word) && isNumbered)) ? 3 : 1)
  }
  return best
}

const leafName = (/** @type {string} */ path) => String(path || '').split(/[\\/]/).at(-1) || ''

/** Whether two of a release's videos are one row of numbered films, or parts or versions of one. @param {string} a @param {string} b */
const isOfARow = (a, b) => { const before = beforeNumber(a); return before != null && beforeNumber(b) === before }
const isAlike = (/** @type {string} */ a, /** @type {string} */ b) => isOfARow(a, b) || titleOf(a) === titleOf(b)

/**
 * The files of a release that are the film, one or none. Its titles tell: the one file that says the title whole, else the one that holds it
 * and is not small beside the largest. An opening, an interview, another number and a plain episode are never it. Where no name fits (one in
 * another language), the largest only among plain extras. Else none: which one it is stays the viewer's to say, two versions or parts too.
 *
 * With no titles (a request saved by an older version): the largest video, at least twice the next one and no extra by its name, unless a
 * number or its title puts it in a row with another; else the files the number names (`numbered`).
 * @param {Array<{ path?: string, name?: string, length?: number, _destroyed?: boolean }>} files @param {number[]} [numbered] the files the number names
 * @param {string[]} [titles] what the film is called
 * @returns {number[]} their indexes
 */
export function filmFiles (files, numbered = [], titles = []) {
  const videos = files.flatMap((file, index) => {
    const path = String(file?.path || file?.name || '')
    const name = leafName(path)
    return file && !file._destroyed && isVideoFilePath(path) && !isDangerousTorrentFileName(path) && !isNoVideoOfItsOwn(name) ? [{ index, path, name, size: Number(file.length) || 0 }] : []
  }).sort((a, b) => b.size - a.size)
  const [largest, next] = videos
  if (!largest) return numbered
  const known = boundedTitles(titles)
  if (!known.length) {
    if (isReleaseExtraTitle(largest.name) || (next && !(next.size > 0 && largest.size >= next.size * 2))) return numbered
    const isInARow = numbered.length
      ? numbered.some((index) => index !== largest.index && isOfARow(largest.name, leafName(files[index]?.path || files[index]?.name || '')))
      : videos.some(({ index, name }) => index !== largest.index && isAlike(largest.name, name))
    return isInARow ? numbered : [largest.index]
  }
  if (videos.length === 1) return [largest.index]
  const compared = comparedTitles(known)
  const isCalledExtra = known.some(saysExtra)
  const isExtra = (/** @type {typeof largest} */ { path, name }) => (!isCalledExtra && saysExtra(name)) || foldersOf(path).some((folder) => EXTRA_FOLDER.test(folder))
  const isOfSeries = (/** @type {typeof largest} */ { path, name }) => !FILM_WORD.test(name) && !SEASON_0.test(name) && !foldersOf(path).slice(-1).some((folder) => FILM_WORD.test(folder)) &&
    videos.filter((other) => isOfARow(other.name, name)).length >= EPISODE_ROW
  const fits = videos.filter((video) => !isExtra(video) && !EPISODE_MARK.test(video.name)).map((video) => ({ ...video, fit: titleFit(video.name, compared, isOfSeries(video)) }))
  const best = Math.max(0, ...fits.map(({ fit }) => fit))
  const held = best ? fits.filter(({ fit }) => fit === best) : []
  if (held.length) return held.length === 1 && (best > 1 || held[0].size * 2 >= largest.size) ? [held[0].index] : []
  const isBeside = (/** @type {typeof largest} */ video) => isExtra(video) || foldersOf(video.path).some((folder) => SPECIALS_FOLDER.test(folder))
  const hasOtherNumber = (/** @type {string} */ name) => { const own = numbersIn(cutTags(name)); const all = compared.map(numbersIn).filter((one) => one.length); return own.length > 0 && all.length > 0 && !all.some((one) => areSame(one, own)) }
  return !isBeside(largest) && !EPISODE_MARK.test(largest.name) && !hasOtherNumber(largest.name) && videos.every((video) => video === largest || isBeside(video)) ? [largest.index] : []
}
