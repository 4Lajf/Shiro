/**
 * Shared Anitomy parse + Shiru corrections (extracted for AutoGrab + torrent UI parity).
 * Prefer importing this instead of duplicating season/year fixes.
 */
import _anitomyscript from 'anitomyscript'
import { applyInferredReleaseGroup } from './anitomyGroup.js'
import { explicitEpisodeFromTitle } from './episodeFromName.js'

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
 * The one in-flight cold call that owns WASM initialisation.
 *
 * `anitomyscript` boots its Emscripten module lazily behind a bare `let anitomyModule`, with
 * no guard for a second caller arriving while the first is still awaiting `AnitomyNative()`.
 * Nothing in this app calls the parser one at a time — `cascadeSearch` fans out over host
 * rows, AutoGrab runs several targets at once — so on a cold start *every* concurrent caller
 * sees the module still unset and instantiates a WASM heap of its own. Measured here: 300
 * concurrent titles booted enough copies to trip Node's 10-listener warning, took 5,946ms
 * against 599ms sequential, and doubled RSS.
 *
 * The parse *results* were byte-identical either way (27,295 corpus titles, forward vs
 * reverse vs all-concurrent), so this is not a correctness fix — it is what makes the cost
 * of a parse independent of how many other parses happen to be in flight, which is the
 * property the `.local/scripts` benches need to be comparable run to run.
 *
 * Only the first call waits. Once the module is warm every caller goes straight through, so
 * this adds no serialisation to the steady state.
 *
 * @type {Promise<void> | null}
 */
let anitomyWarmup = null

/**
 * @param {any[]} args
 * @returns {Promise<any>}
 */
async function callAnitomy (args) {
  if (anitomyWarmup) {
    await anitomyWarmup
    return _anitomyscript(...args)
  }
  const pending = _anitomyscript(...args)
  // Keep the settle signal, never the settled value. The first caller through here is
  // whatever ran first, and callers pass arrays — the extensions handler hands over a whole
  // result page at once — so holding `pending` itself would pin that page's parse objects
  // for the life of the process. Both handlers return undefined, which also means awaiting
  // this can never reject and no caller needs to guard it.
  anitomyWarmup = pending.then(() => {}, () => {})
  try {
    return await pending
  } catch (e) {
    // Boot failed, so the module is still unset: release ownership so the next call retries.
    anitomyWarmup = null
    throw e
  }
}

/**
 * @param  {...any} args
 * @returns {Promise<import('anitomyscript').AnitomyResult[]>}
 */
export async function anitomyscript (...args) {
  const res = await callAnitomy(args)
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
    correctTitleNumberFalseEpisode(obj, sourceTitle)
  }

  return parseObjs
}

export {
  explicitEpisodeFromTitle,
  isJunkExtraTitle,
  isContentExtraTitle,
  isReleaseExtraTitle,
  isDedicatedJunkExtraTitle,
  episodeFromFileName,
  wantedEpisodeFileIndexes
} from './episodeFromName.js'

/**
 * Anitomy can treat a title number as the episode:
 * - "2.5 Dimensional Seduction" → 2.5
 * - "NieR:Automata Ver1.1a" → 1a
 * Prefer an explicit SxxExx / " - NN" marker, otherwise clear the false episode.
 * @param {import('anitomyscript').AnitomyResult} obj
 * @param {string} sourceTitle
 */
function correctTitleNumberFalseEpisode (obj, sourceTitle) {
  const epRaw = Array.isArray(obj.episode_number) ? null : String(obj.episode_number ?? '').trim()
  if (!epRaw) return

  const title = String(obj.anime_title || '').trim()
  const file = String(sourceTitle || obj.file_name || '')
  const escaped = epRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // A Cour/Part/Season ordinal is a span, not an episode. "…Season 2 Cour 2 (WEB…)"
  // parses as episode 2, so a whole-cour box set resolves as episode 2 of the season
  // and is rejected as the wrong episode. Only fires when that number appears nowhere
  // else — "Part 2 - 05" keeps its 05, and "S2 - 02" keeps its dashed 02.
  const spanSource = `\\b(?:cour|part|season)\\s*${escaped}\\b`
  const numberElsewhere = new RegExp(
    `(?:^|[\\s\\-_[(])${escaped}(?:v\\d)?(?:$|[\\s\\-_.\\])])`,
    'i'
  )
  // Strip every span marker, not just the first — "Season 2 Cour 2" carries the ordinal
  // twice, and leaving the second one makes it look like a loose episode number.
  const spanOwnsNumber =
    /^\d{1,2}$/.test(epRaw) &&
    new RegExp(spanSource, 'i').test(file) &&
    !numberElsewhere.test(file.replace(new RegExp(spanSource, 'gi'), ' '))

  const titleOwnsNumber =
    spanOwnsNumber ||
    (/^\d+\.\d+$/.test(epRaw) && (
      new RegExp(`^${escaped}(?:\\s|$)`, 'i').test(title) ||
      new RegExp(`(?:^|[\\]\\s/(])${escaped}\\s+[A-Za-z]`, 'i').test(file)
    )) ||
    (/^\d+[a-z]$/i.test(epRaw) &&
      new RegExp(`\\b(?:ver(?:sion)?\\s*)?\\d+\\.${escaped}\\b`, 'i').test(file))
  if (!titleOwnsNumber) return

  const explicit = explicitEpisodeFromTitle(file)
  if (explicit) {
    if (!obj.anime_season && explicit.season) obj.anime_season = String(explicit.season)
    obj.episode_number = String(explicit.episode)
    return
  }

  // Season pack / no real episode token — drop the title-number false positive.
  obj.episode_number = ''
}

/**
 * @param {string} title
 * @returns {Promise<import('../seasonal/grab/types.js').ParsedRelease>}
 */
/**
 * Nyaa RSS entity-encodes apostrophes ("W&#39;z").
 * @param {string} s
 */
function decodeHtmlEntities (s) {
  return String(s || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const n = Number.parseInt(h, 16)
      return Number.isFinite(n) ? String.fromCodePoint(n) : ''
    })
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
}

export async function parseReleaseTitle (title) {
  const [parsed] = await anitomyscript(decodeHtmlEntities(title))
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

/**
 * Let an indexer's own metadata win over what was read out of the file name.
 *
 * AnimeTosho's `/json/v1/*` endpoints state `release_group` and `resolution` as fields
 * rather than leaving them to be recovered from the title, and a stated value beats a
 * parsed one: the parser has to guess which bracket is the group, and loses on titles that
 * put the group last, translate it, or wrap it in unusual punctuation.
 *
 * It only ever *fills*, never clears. Plenty of real rows carry no group at all — a
 * "Fansub Collection [Various Groups]" release has none to state — and overwriting a
 * parsed group with an empty one would strip the release of the identity that group
 * affinity and the last-used-group gate both key on.
 *
 * `raw` is patched alongside, because the torrent modal reads `parseObject.release_group`
 * directly; leaving it stale would show one group on the card and rank by another.
 *
 * @template {{ releaseGroup?: string, videoResolution?: string, raw?: any }} T
 * @param {T} parsed
 * @param {{ releaseGroup?: string, videoResolution?: string } | null | undefined} item
 * @returns {T}
 */
export function applyIndexerMetadata (parsed, item) {
  if (!parsed || !item) return parsed
  const group = String(item.releaseGroup || '').trim()
  const resolution = String(item.videoResolution || '').trim()
  if (!group && !resolution) return parsed
  const out = { ...parsed }
  if (group) out.releaseGroup = group
  if (resolution) out.videoResolution = resolution
  out.raw = {
    ...(parsed.raw || {}),
    ...(group ? { release_group: group } : {}),
    ...(resolution ? { video_resolution: resolution } : {})
  }
  return out
}
