/**
 * Shared Anitomy parse + Shiru corrections (extracted for AutoGrab + torrent UI parity).
 * Prefer importing this instead of duplicating season/year fixes.
 */
import _anitomyscript from 'anitomyscript'
import { applyInferredReleaseGroup } from './anitomyGroup.js'

export {
  applyInferredReleaseGroup,
  inferUnbracketedReleaseGroup,
  isWeakReleaseGroup
} from './anitomyGroup.js'

function addAnimeType (obj, type) {
  if (!obj.anime_type) {
    obj.anime_type = type
  } else if (Array.isArray(obj.anime_type)) {
    if (!obj.anime_type.includes(type)) obj.anime_type.push(type)
  } else if (obj.anime_type !== type) {
    obj.anime_type = [obj.anime_type, type]
  }
}

/**
 * @param  {...any} args
 * @returns {Promise<import('anitomyscript').AnitomyResult[]>}
 */
export async function anitomyscript (...args) {
  const res = await _anitomyscript(...args)
  const parseObjs = Array.isArray(res) ? res : [res]
  const inputs = Array.isArray(args[0]) ? args[0] : [args[0]]

  for (let i = 0; i < parseObjs.length; i++) {
    const obj = parseObjs[i]
    obj.anime_title ??= ''
    const seasonMatch = obj.anime_title.match(/S(\d{2})E(\d{2})|S(\d{2})|season-(\d+)/i)
    if (seasonMatch) {
      if (seasonMatch[1] && seasonMatch[2]) {
        obj.anime_season = seasonMatch[1]
        obj.episode_number = seasonMatch[2]
        obj.anime_title = obj.anime_title.replace(/S(\d{2})E(\d{2})/, '')
      } else if (seasonMatch[3]) {
        obj.anime_season = Number(seasonMatch[3])
        obj.anime_title = obj.anime_title.replace(/S\d{2}/, '')
      } else if (seasonMatch[4]) {
        obj.anime_season = seasonMatch[4]
        obj.anime_title = obj.anime_title.replace(/season-\d+/i, '')
      }
    } else if (Array.isArray(obj.anime_season)) {
      obj.anime_season = obj.anime_season[0]
    }
    const yearMatch = obj.anime_title.match(/ (19[5-9]\d|20\d{2})/)
    if (yearMatch && Number(yearMatch[1]) <= (new Date().getUTCFullYear() + 1)) {
      obj.anime_year = yearMatch[1]
      obj.anime_title = obj.anime_title.replace(/ (19[5-9]\d|20\d{2})/, '')
    }
    obj.anime_title = obj.anime_title.replace(/(?<=\s)-\s*|\s*-(?=\s)/g, '')
    if (Number(obj.anime_season) > 1) obj.anime_title += ' S' + Number(obj.anime_season)
    if ((!obj.anime_type || ((Array.isArray(obj.anime_type) ? obj.anime_type[0] : obj.anime_type).toUpperCase()).includes('OAV')) && obj.anime_title.match(/\s*\(?oav\)?\s*$/i)) {
      obj.anime_title = obj.anime_title.replace(/\s*\(?oav\)?\s*$/i, '')
      addAnimeType(obj, 'OAV')
    }
    if (obj.file_name?.match(/(^|[\s()[\]\-_])NCED($|[\s()[\]\-_])/i)) addAnimeType(obj, 'NCED')
    if (obj.file_name?.match(/(^|[\s()[\]\-_])NCOP($|[\s()[\]\-_])/i)) addAnimeType(obj, 'NCOP')
    if (obj.file_name && /(^|\s|[[(-_])trailer(?=$|\s|[\]))-_])/i.test(obj.file_name)) addAnimeType(obj, 'Trailer')

    // Unbracketed fansub groups (e.g. "… WEB-DL VARYG (Yani Neko)" / dotted equivalents).
    // Prefer the original search title — Anitomy file_name can strip/reorder tokens.
    const sourceTitle = inputs[i] || obj.file_name || ''
    applyInferredReleaseGroup(obj, sourceTitle)
    correctTitleDecimalFalseEpisode(obj, sourceTitle)
  }

  return parseObjs
}

/**
 * Anitomy often treats leading title decimals as episode numbers
 * (e.g. "2.5 Dimensional Seduction" → episode 2.5). Prefer real SxxExx / " - NN"
 * markers from the release line, otherwise clear the false episode.
 * @param {import('anitomyscript').AnitomyResult} obj
 * @param {string} sourceTitle
 */
function correctTitleDecimalFalseEpisode (obj, sourceTitle) {
  const epRaw = Array.isArray(obj.episode_number) ? null : String(obj.episode_number ?? '').trim()
  if (!epRaw || !/^\d+\.\d+$/.test(epRaw)) return

  const title = String(obj.anime_title || '').trim()
  const file = String(sourceTitle || obj.file_name || '')
  const decRe = epRaw.replace(/\./g, '\\.')
  const titleOwnsDecimal =
    new RegExp(`^${decRe}(?:\\s|$)`, 'i').test(title) ||
    new RegExp(`(?:^|[\\]\\s/(])${decRe}\\s+[A-Za-z]`, 'i').test(file)
  if (!titleOwnsDecimal) return

  const sxe = file.match(/(?:^|[^A-Za-z0-9])S(\d{1,2})E(\d{1,3})(?![0-9])/i)
  if (sxe) {
    if (!obj.anime_season) obj.anime_season = sxe[1]
    obj.episode_number = String(Number(sxe[2]))
    return
  }

  // Fansub dashed episode: "Title - 02" (ignore another copy of the title decimal)
  const dashed = file.match(/\s[-–]\s+(\d{1,3})(?!\.\d)(?:\s*[([.]|\s*$)/)
  if (dashed) {
    obj.episode_number = dashed[1]
    return
  }

  // Season pack / no real episode token — drop the title-decimal false positive
  obj.episode_number = ''
}

/**
 * @param {string} title
 * @returns {Promise<import('../seasonal/grab/types.js').ParsedRelease>}
 */
export async function parseReleaseTitle (title) {
  const [parsed] = await anitomyscript(title)
  return {
    animeTitle: parsed?.anime_title || '',
    episodeNumber: parsed?.episode_number || '',
    releaseGroup: parsed?.release_group || '',
    videoResolution: parsed?.video_resolution || '',
    releaseVersion: parsed?.release_version || '',
    animeSeason: parsed?.anime_season || '',
    animeYear: parsed?.anime_year || '',
    raw: parsed
  }
}
