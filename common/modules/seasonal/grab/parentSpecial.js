/**
 * The AniDB identity of an extra AniDB keeps as a special of its parent series.
 *
 * AniList and MyAnimeList catalogue many OVAs, ONAs and specials as works of their own, while AniDB files them as `S#` episodes of the
 * series they came with (`Angel Beats! Tokubetsu-hen` is AniDB 6564's S2, `Stairway to Heaven`). No id dataset links the two: ani.zip
 * maps such an entry to no AniDB work, so its target carries no AniDB episode, no episode title, no TVDB special number and no length, and
 * every proof aimed at those has nothing to aim at. The link is read from the two catalogues themselves: the entry's one AniList PARENT
 * (`extrasParentMedia`, the series it belongs to), whose ani.zip record lists AniDB's specials, and the one special among them that is
 * this entry by its name (the entry's own title past the parent's) and its air date (AniList's premiere, within a day of AniDB's or TVDB's
 * date for the special). Nothing is guessed: two specials answering, a title naming nothing but a kind and a number, or an entry of
 * several episodes whose first one the catalogues do not single out, map nothing.
 */
import { episodeRowAirDate, episodeTitleKeys, extrasParentMedia, mediaStartAirDate } from './episodeMapping.js'

export const PARENT_SPECIAL_VERSION = 'parent-special-v1'

const DAY_MS = 86400000

/** Lower-case letters, digits, kana and CJK of a title, everything else dropped (`Angel Beats!` -> `angelbeats`). */
function fold (title) {
  return String(title || '').normalize('NFKC').toLowerCase().replace(/[`´’']/g, '')
    .replace(/[^0-9a-z぀-ヿ㐀-鿿]+/g, '')
}

// What remains of a title that names only an extra's kind and a number (`Tokubetsu-hen`, `Specials`, `OVA 2`, `Episode S1`, `Recap`):
// it names no special in particular.
const KIND_ONLY = /^(?:(?:episode|ep|specials?|sp|ova|oad|oav|ona|extras?|bonus|omake|recap|summary|picturedrama|tokubetsuhen|tokubetsu|hen|movie|film|gekijouban|preview|trailers?|pv|cm|the|special(?:episode)?|特別編|総集編|特典|映像特典)+[a-z]?\d*)$/

/** A folded title past the parent's name it starts with (its longest), or the whole title. */
function pastParent (title, parentNames) {
  const name = parentNames.filter((p) => p.length >= 3 && title.startsWith(p) && title.length > p.length).sort((a, b) => b.length - a.length)[0]
  return name ? title.slice(name.length) : title
}

/** Whether a folded remainder names a special of its own: long enough, and more than a kind and a number. */
const distinctive = (title) => title.length >= 6 && !KIND_ONLY.test(title) && !/^\d+$/.test(title)

function rowTitles (row) {
  return [...new Set(Object.values(row?.title || {}).map(fold).filter(Boolean))]
}

// Words that name no special: articles and conjunctions, and an extra's kinds.
const PLAIN_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'special', 'specials', 'ova', 'oad', 'oav', 'ona', 'episode', 'extra', 'extras',
  'bonus', 'omake', 'recap', 'movie', 'tokubetsu', 'hen', 'picture', 'drama'])

/** A title's words of three letters or more, folded (`fold`), but those of the parent's names and the plain ones. */
function titleWords (title, parentWords) {
  return new Set(String(title || '').normalize('NFKC').toLowerCase().replace(/[`´’']/g, '').split(/[^0-9a-z぀-ヿ㐀-鿿]+/)
    .filter((word) => word.length >= 3 && !PLAIN_WORDS.has(word) && !parentWords.has(word)))
}

/** Two titles naming one special by their words in another order (`Venice Film Festival Footage`, `Footage at the Venice Film Festival`). */
function sameWords (a, b) {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  return small.size >= 2 && [...small].every((word) => large.has(word))
}

function mediaTitles (media, mappings) {
  const titles = [media?.title?.romaji, media?.title?.english, media?.title?.native, media?.title?.userPreferred, ...(media?.synonyms || []),
    ...Object.values(mappings?.titles || {})]
  return [...new Set(titles.map(fold).filter(Boolean))]
}

/** Days between AniList's premiere and the row's dates (TVDB's, AniDB's), the nearest; Infinity without both. */
function airGapDays (media, row) {
  const start = Date.parse(mediaStartAirDate(media) || '')
  if (!Number.isFinite(start)) return Infinity
  const dates = [row?.airDate, row?.airdate].map((date) => Date.parse(episodeRowAirDate({ airDate: date }) || '')).filter(Number.isFinite)
  return dates.length ? Math.min(...dates.map((date) => Math.abs(date - start) / DAY_MS)) : Infinity
}

/**
 * The parent series' AniDB special this entry is, or null.
 *
 * `evidence`: `title` (one special's own title, past the parent's name, is the entry's title past it, or the other way round) and `date`
 * (AniList's premiere within a day of the special's air date). A title names one special or none; where it names none, the air date may
 * single one out. An entry of several episodes maps only where both agree (its first episode is the special its name and date name).
 *
 * @param {any} media the AniList entry (its relations, titles, start date, format and episode count)
 * @param {any} mappings the entry's own ani.zip record, or null
 * @param {any} parentMappings the ani.zip record of its one AniList PARENT (`extrasParentMedia`)
 * @returns {{ version: string, parentAnilistId: number, aid: number, key: string, eid: number | null, tvdbSpecial: number | null,
 *   length: number | null, airDate: string | null, titles: string[], evidence: string[] } | null}
 */
export function parentSpecialIdentity (media, mappings, parentMappings) {
  if (!['OVA', 'ONA', 'SPECIAL'].includes(String(media?.format || '').toUpperCase())) return null
  if (mappings?.mappings?.anidb_id != null) return null
  const parent = extrasParentMedia(media)
  const aid = Number(parentMappings?.mappings?.anidb_id)
  if (!parent?.id || !(aid > 0) || Number(parentMappings?.mappings?.anilist_id) !== Number(parent.id)) return null
  const specials = Object.entries(parentMappings?.episodes || {}).filter(([key]) => /^S\d+$/.test(key))
  if (!specials.length) return null
  const parentNames = [...new Set([parent.title?.romaji, parent.title?.english, parent.title?.native, parent.title?.userPreferred,
    ...(parent.synonyms || []), ...Object.values(parentMappings?.titles || {})].map(fold).filter(Boolean))]
  const own = mediaTitles(media, mappings).map((title) => pastParent(title, parentNames)).filter(distinctive)
  const parentWords = new Set([parent.title?.romaji, parent.title?.english, parent.title?.userPreferred, ...(parent.synonyms || []),
    ...Object.values(parentMappings?.titles || {})].flatMap((title) => [...titleWords(title, new Set())]))
  const ownWords = [media?.title?.romaji, media?.title?.english, ...(media?.synonyms || [])].map((title) => titleWords(title, parentWords))
  // 2: one of the special's titles spells the entry's (or the other way round); 1: the two name it by the same words in another order.
  const named = (row) => rowTitles(row).map((title) => pastParent(title, parentNames)).filter(distinctive)
    .some((title) => own.some((mine) => mine.includes(title) || title.includes(mine)))
    ? 2
    : Object.values(row?.title || {}).some((title) => ownWords.some((mine) => sameWords(titleWords(title, parentWords), mine))) ? 1 : 0
  // AniDB's length of the special against AniList's episode length: within two minutes or a quarter (null where either is unknown).
  const minutes = Number(media?.duration)
  const lengthFits = (row) => {
    const length = Number(row?.length ?? row?.runtime)
    if (!(minutes > 0) || !(length > 0)) return null
    return Math.abs(minutes - length) <= Math.max(2, 0.25 * Math.max(minutes, length))
  }
  const levels = specials.map(([, row]) => named(row))
  // The words count only where no special spells the entry's title (`... Full` beside its parts `... P1`, `... P2`).
  const level = Math.max(...levels)
  const rows = specials.map(([key, row], i) => ({ key, row, title: level > 0 && levels[i] === level, date: airGapDays(media, row) <= 1, length: lengthFits(row) }))
  // The one row left of `list` once each further agreement narrows it, or null.
  const single = (list, agreements) => {
    for (const keep of [() => true, ...agreements]) {
      const narrowed = list.filter(keep)
      if (narrowed.length === 1) return narrowed[0]
      if (narrowed.length) list = narrowed
    }
    return null
  }
  const titled = rows.filter((r) => r.title)
  const dated = rows.filter((r) => r.date)
  const fits = (r) => r.length === true
  const count = Number(media?.episodes)
  // An entry of several episodes is named for all of them: only its premiere singles out the special that is its first, among those its
  // name names where it names any.
  const pick = count > 1 ? single(titled.length ? dated.filter((r) => r.title) : dated, [fits])
    : titled.length ? single(titled, [(r) => r.date, fits]) : single(dated, [fits])
  // A length AniDB and AniList disagree on is another special's (a 2-minute ending beside a 25-minute episode).
  if (!pick || pick.length === false) return null
  // And the parent holds the entry's run from there: as many specials of its length, aired from its premiere on (or undated), as AniList
  // counts episodes. Fewer, and AniList's first episode is an earlier one, or AniDB files two of AniList's episodes as one special.
  if (count > 1) {
    const from = Date.parse(episodeRowAirDate(pick.row) || '') - DAY_MS
    const run = rows.filter((r) => r.length === true && !(Date.parse(episodeRowAirDate(r.row) || '') < from))
    if (run.length < count) return null
  }
  const evidence = [pick.title ? 'title' : null, pick.date ? 'date' : null, pick.length ? 'length' : null].filter(Boolean)
  const row = pick.row
  return {
    version: PARENT_SPECIAL_VERSION,
    parentAnilistId: Number(parent.id),
    aid,
    key: pick.key,
    eid: Number(row?.anidbEid) > 0 ? Number(row.anidbEid) : null,
    // TVDB's special number, where TVDB files the row as a special: a row TVDB merged onto a regular episode carries that episode's.
    tvdbSpecial: Number(row?.seasonNumber) === 0 && Number(row?.episodeNumber) > 0 ? Number(row.episodeNumber) : null,
    length: Number(row?.length ?? row?.runtime) > 0 ? Number(row?.length ?? row?.runtime) : null,
    airDate: episodeRowAirDate(row),
    titles: [...new Set(Object.values(row?.title || {}).filter(Boolean).map(String))],
    evidence
  }
}

/**
 * The episode titles (`episodeTitleKeys`: `own`, `parts`, `other`) of an entry's first episode where ani.zip has none of its own and the
 * entry is its parent's AniDB special (`parentSpecialIdentity`): the special's titles are its own, every other episode and special of the
 * parent another key's. The title proof and the other-title checks then read them as they read any key's; the entry's numbers, absolute
 * and TVDB numbering stay its own (a special's TVDB absolute counts the parent's episodes).
 *
 * @param {any} media
 * @param {any} mappings the entry's own ani.zip record, or null
 * @param {any} parentMappings the ani.zip record of its one AniList PARENT (`extrasParentMedia`)
 * @param {number} episode
 * @returns {{ own: string[], parts?: string[], other: string[] } | null}
 */
export function parentSpecialEpisodeTitles (media, mappings, parentMappings, episode) {
  if (Number(episode) !== 1) return null
  const identity = parentSpecialIdentity(media, mappings, parentMappings)
  if (!identity) return null
  // The parent's other rows under keys no reader takes for the entry's own episodes or AniDB specials.
  const rows = { 1: parentMappings.episodes[identity.key] }
  for (const [key, row] of Object.entries(parentMappings.episodes)) if (key !== identity.key) rows[`P${key}`] = row
  const titles = episodeTitleKeys({ episodes: rows }, 1)
  if (!titles?.own?.length) return null
  return { own: titles.own, ...(titles.parts ? { parts: titles.parts } : {}), other: titles.other }
}
