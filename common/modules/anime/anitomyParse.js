/**
 * Shared Anitomy parse + Shiru corrections (extracted for AutoGrab + torrent UI parity).
 * Prefer importing this instead of duplicating season/year fixes.
 */
import _anitomyscript from 'anitomyscript'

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

  for (const obj of parseObjs) {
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
  }

  return parseObjs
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
