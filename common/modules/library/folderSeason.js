/**
 * What the folder a file lies in says of its season, where the file's own name is silent: "Show/Season 02/Show - 05.mkv" is episode
 * 5 of the second season, and "Show/Specials/Show - 01.mkv" (or a name with S00) is no episode of the show itself. Never against
 * what the name states, and only when the numbers in the folder do not simply go on from the season before.
 *
 * Pure: the caller hands in the look-up of a name. Selftest: common/modules/library/selftest.mjs.
 */
import { extractEpisodeHint, isSeasonSubfolder, seasonNumberFromFolder } from './mediaServerLayout.js'
import { explicitEpisodeFromTitle, episodesFromFileName } from '../anime/episodeFromName.js'
import { normalizeTitleCompact } from '../anime/askedMediaFallback.js'

const SEASON_WORD = /(?:^|[\s._\-[(])(?:S\d{1,2}|Season[\s._-]*\d{1,2}|\d{1,2}(?:nd|rd|th)[\s._-]+Season)(?=$|[\s._\-\])])/gi
const SERIES = new Set(['TV', 'TV_SHORT', 'ONA'])
const partsOf = (path) => String(path || '').split(/[\\/]+/).filter(Boolean)
const nameOf = (path) => partsOf(path).pop() || ''
const isNumber = (value) => value != null && value !== '' && Number.isInteger(Number(value))

/**
 * The season the file's folder is, or null. `group`: the same for the other seasons of that show; `title`: the show as the folder
 * names it, '' for a plain "Season 02".
 * @param {string} path @returns {{ season: number, group: string, title: string } | null}
 */
export function folderSeason (path) {
  const parts = partsOf(path)
  const folder = parts.at(-2)
  if (!folder) return null
  const above = parts.slice(0, -2).join('/').toLowerCase()
  if (isSeasonSubfolder(folder)) {
    const season = seasonNumberFromFolder(folder)
    return season == null ? null : { season, group: above, title: '' }
  }
  const words = folder.match(SEASON_WORD)
  const { season } = extractEpisodeHint(folder)
  if (words?.length !== 1 || !season || /S\d{1,2}\s*[-~+&]\s*(?:S?\d)/i.test(folder)) return null // several seasons in one folder say nothing of a file
  const title = folder.slice(0, folder.indexOf(words[0]))
  return { season, group: `${above}/${normalizeTitleCompact(title)}`, title }
}

/**
 * The episode numbers in each season folder, by show.
 * @param {string[]} paths @returns {Map<string, Map<number, number[]>>}
 */
export function seasonFolderNumbers (paths = []) {
  const groups = new Map()
  for (const path of paths) {
    const place = folderSeason(path)
    if (!place?.season) continue
    const numbers = episodesFromFileName(nameOf(path)).filter(Number.isInteger)
    if (!numbers.length) continue
    if (!groups.has(place.group)) groups.set(place.group, new Map())
    const seasons = groups.get(place.group)
    seasons.set(place.season, [...(seasons.get(place.season) || []), ...numbers])
  }
  return groups
}

const statesNoSeries = (path) => /(?:^|[\s._-])S00E\d+/i.test(nameOf(path))

/** Whether the folder (or an S00 in the name) says something of the file that its name alone does not. @param {string} path */
export function folderSaysMore (path) {
  if (statesNoSeries(path)) return true
  const season = folderSeason(path)?.season
  return (season === 0 || season > 1) && !explicitEpisodeFromTitle(nameOf(path))?.season
}

/**
 * The answer for a file's name, corrected by its folder.
 * @param {{ path: string, resolved: any, resolve: (name: string) => Promise<any>, numbers?: ReturnType<typeof seasonFolderNumbers> | null, season?: number | null }} o
 *   `resolved`: what the name alone was taken for; `numbers`: of all the files known beside it; `season`: the folder's, when the caller knows it
 * @returns {Promise<{ resolved: any, isSpecial: boolean }>} `isSpecial`: a special that only its show was found for, so none of the show's episodes
 */
export async function withFolderSeason ({ path, resolved, resolve, numbers = null, season = null }) {
  const same = { resolved, isSpecial: false }
  const media = resolved?.media
  const place = folderSeason(path)
  const folder = season ?? place?.season ?? null
  const parsed = resolved?.parseObject
  const stated = isNumber(parsed?.anime_season) ? Number(parsed.anime_season) : null
  const isStatedSpecial = stated === 0 || statesNoSeries(path)
  if (isStatedSpecial || (stated == null && folder === 0)) {
    return { resolved, isSpecial: ['TV', 'TV_SHORT'].includes(media?.format) || (isStatedSpecial && media?.format === 'ONA') }
  }
  if (stated != null || !(folder > 1) || !media?.id || resolved.failed || !SERIES.has(media.format) || !Array.isArray(media.relations?.edges)) return same
  const count = [parsed?.episode_number].flat()
  const title = String(parsed?.anime_title || '').trim()
  if (!title || !count.every(isNumber)) return same
  if (place?.title && !normalizeTitleCompact(place.title).includes(normalizeTitleCompact(title))) return same // another show's folder
  const first = Number(count[0])
  const hasPrequel = (show) => !!show?.relations?.edges?.some((edge) => edge.relationType === 'PREQUEL' && SERIES.has(edge.node?.format))
  // The name already is a later season's ("Show II - 05"), not only counted on into one.
  if (hasPrequel(media) && parseInt(resolved.episode) === first) return same

  const seasons = (place && numbers?.get(place.group)) || new Map()
  const here = seasons.get(folder) || count.map(Number)
  const earlier = [...seasons].filter(([number]) => number < folder).map(([, own]) => Math.max(...own))
  // An episode 0 says nothing of where the numbers start.
  const lowest = Math.min(...(here.some((n) => n > 0) ? here.filter((n) => n > 0) : here))
  // The name alone was counted on into a later season: so many episodes lie before that one. The folder's numbers go on from them only
  // when all of them are past that; with one below, they are the season's own (13 of a second season is not its episode 1). So they are when
  // the folders before go further: the second half alone of a third season of 25.
  const counted = first - parseInt(resolved.episode)
  const isBelowEarlier = earlier.length > 0 && lowest <= Math.max(...earlier)
  if (counted > 0 && lowest > counted && !isBelowEarlier) return same
  // The numbers go on from the season before, which is how the name alone was read. With no season before to tell by, a number past one
  // season's usual length is taken as such a one.
  if (earlier.length ? lowest > Math.max(...earlier) : lowest > 12) return same

  const later = await resolve(`${title} S${String(folder).padStart(2, '0')} - ${count.map((n) => String(n).padStart(2, '0')).join('-')}.mkv`)
  // (A number past that season's last episode is none of its own.)
  const isLater = !!later?.media?.id && !later.failed && SERIES.has(later.media.format) && hasPrequel(later.media) && !(parseInt(later.episode) > Number(later.media.episodes || Infinity))
  // One AniList entry laid out as several seasons: together the folders hold exactly its episodes.
  const before = earlier.reduce((sum, last) => sum + last, 0)
  const all = [...seasons.values()].reduce((sum, own) => sum + Math.max(...own), 0)
  const isPart = earlier.length === folder - 1 && count.length === 1 && Number(resolved.episode) === first && all === Number(media.episodes)
  if (isPart && !(isLater && Number(later.media.episodes) === Math.max(...here))) return { resolved: { ...resolved, episode: before + first }, isSpecial: false }
  return isLater && !isPart ? { resolved: later, isSpecial: false } : same
}
