import { anilistClient, getDistanceFromTitle } from '@/modules/providers/anilist/anilist.js'
import { agedNo } from '@/modules/notFinal.js'
import { cache, mediaCache } from '@/modules/cache.js'
import { anitomyscript, hasZeroEpisode } from '@/modules/anime/anime.js'
import { chunks, matchKeys, isValidNumber } from '@/modules/util.js'
import { status } from '@/modules/networking.js'
//import levenshtein from 'js-levenshtein'
import { cleanFileName } from '@/modules/anime/cleanFileName.js'
import { titleMatchesMediaCompactExact, normalizeTitleCompact } from '@/modules/anime/askedMediaFallback.js'
import Debug from 'debug'
const debug = Debug('ui:animeresolver')

/**
 * The original app's per-show name rules (c44d11e2), only for the shows our general naming finds no show for: measured 18 Nov with
 * real release names against AniList, each of these names found nothing before its rule and the right show with it. The original's
 * All Works Maid rule is left out: the names it rewrites were already found. Applied after cleanFileName,
 * which has already folded the period and double space the original's Tai-Ari rule expected: hence its `\.?`.
 * @param {string} name
 */
export function showNameRules (name) {
  if (name.match(/Toukutsu Ou/i)) name = name.replace(/Toukutsu Ou/i, 'Tomb Raider King') // Tomb Raider King fix...
  if (name.match(/Yoroi Shin Den Samurai Troopers/i)) name = name.replace(/Yoroi Shin Den Samurai Troopers/i, 'Yoroi-Shinden Samurai Troopers') // Yoroi-Shinden Samurai Troopers fix...
  if (name.match(/Tai-Ari deshita\.? Ojousama wa Kakutou Game nante Shinai/i)) name = name.replace(/Tai-Ari deshita\.? Ojousama wa Kakutou Game nante Shinai/i, 'Young Ladies Don\'t Play Fighting Games') // Young Ladies Don't Play Fighting Games fix...
  if (name.match(/Suterare Seijo no Isekai/i) && (name.match(/Gohan Tabi/i) || !name.match(/Kakure Skill/i))) name = name.replace(/Gohan Tabi/i, 'Gohantabi').replace('Gohan Tabi', 'Gohan Tabi: Kakure Skill de Camping Car wo Shoukan shimashita') // The Forsaken Saintess and her Foodie Roadtrip in Another World fix...
  if (name.match(/Futsutsuka na Akujo dewa/i)) name = name.replace(/Futsutsuka na Akujo dewa/i, 'Futsutsuka na Akujo de wa') // Though I Am an Inept Villainess fix...
  if (name.match(/wa Tensei shitemo Kenka ga Shitai/i)) name = name.replace(/Hanaorisan/i, 'Hanaori-san').replace(/Hanaori san/i, 'Hanaori-san').replace(/Hanaori-san wa Tensei shitemo Kenka ga Shitai/i, 'Hanaori-san Still Wants to Fight in the Next Life') // Hanaori-san Still Wants to Fight in the Next Life fix...
  return name
}

const postfix = {
  1: 'st', 2: 'nd', 3: 'rd'
}

export default new class AnimeResolver {
  // name: media cache from title resolving
  animeNameCache = {}
  // Titles in it that were only guessed from the shows the app holds, AniList not answering: asked about again once it can answer.
  guessedNames = new Set()
  // Titles whose search came back without a show's record (the search named a show, the lookup of its record missed it): not
  // asked about again for ten minutes. They were kept as "no show" for the session (notFinal.js).
  noShow = agedNo({ maxAgeMs: 10 * 60_000 })

  /**
   * @param {import('anitomyscript').AnitomyResult} obj
   * @returns {string}
   */
  getCacheKeyForTitle (obj) {
    let key = obj.anime_title
    if (obj.anime_year) key += obj.anime_year
    if (obj.release_information) key += obj.release_information
    return key
  }

  /**
   * @param {string} title
   * @returns {string[]}
   */
  alternativeTitles (title) {
    const titles = new Set()

    // Every rewrite below is an addition, so the input itself is always a candidate: a release whose
    // headline already names the entry the way AniList does is searched under it.
    titles.add(title)

    let modified = title
    // preemptively change S2 into Season 2 or 2nd Season, otherwise this will have accuracy issues
    const seasonMatch = title.match(/ S(\d+)/)
    if (seasonMatch) {
      if (Number(seasonMatch[1]) === 1) { // if this is S1, remove the " S1" or " S01"
        modified = title.replace(/ S(\d+)/, '')
        titles.add(modified)
      } else {
        modified = title.replace(/ S(\d+)/, ` ${Number(seasonMatch[1])}${postfix[Number(seasonMatch[1])] || 'th'} Season`)
        titles.add(modified)
        titles.add(title.replace(/ S(\d+)/, ` Season ${Number(seasonMatch[1])}`))
      }
    }

    // remove - :
    const specialMatch = modified.match(/[-:]/g)
    if (specialMatch) {
      modified = modified.replace(/[-:]/g, '').replace(/[ ]{2,}/, ' ')
      titles.add(modified)
    }

    // remove (TV)
    const tvMatch = modified.match(/\(tv\)/i)
    if (tvMatch) {
      modified = modified.replace(/\(tv\)/i, '')
      titles.add(modified)
    }

    // Remove (Movie)
    const movieMatch = modified.match(/\(movie\)/i) || modified.match(/movie/i)
    if (movieMatch) {
      modified = modified.replace(/\(movie\)/i, '').replace(/movie/i, '')
      titles.add(modified)
    }

    // Remove (OVA)
    const ovaMatch = modified.match(/\(ova\)/i) || modified.match(/ova/i)
    if (ovaMatch) {
      modified = modified.replace(/\(ova\)/i, '').replace(/ova/i, '')
      titles.add(modified)
    }

    // Remove (OAV)
    const oavMatch = modified.match(/\(oav\)/i) || modified.match(/oav/i)
    if (oavMatch) {
      modified = modified.replace(/\(oav\)/i, '').replace(/oav/i, '')
      titles.add(modified)
    }

    // Remove (ONA)
    const onaMatch = modified.match(/\(ona\)/i) || modified.match(/ona/i)
    if (onaMatch) {
      modified = modified.replace(/\(ona\)/i, '').replace(/ona/i, '')
      titles.add(modified)
    }

    // Remove Episode Titles identified by -
    const splitMatch = title.match(/\s+-\s+/)
    if (splitMatch) {
      titles.add(title.split(/\s+-\s+/)[0].trim())
    }

    // Detect and add alternate title within parentheses
    const multiTitleMatch = modified.match(/^(.+?)\s*\((.+?)\)$/)
    if (multiTitleMatch) {
      const [_, mainTitle, altTitle] = multiTitleMatch
      titles.add(mainTitle.trim())
      titles.add(altTitle.trim())
    }

    // Remove numbers with spaces
    const numbersMatch = modified.match(/\s?\d{2,}(?:\s?\d{2,})*\s?/g, '')
    if (numbersMatch) {
      modified = modified.replace(/\s?\d{2,}(?:\s?\d{2,})*\s?/g, '')
      titles.add(modified)
    }
    return [...titles]
  }

/*  /!**
   * @param {import('../al.d.ts').Media} media
   * @param {string} name
   * @param {number} threshold (optional, percentage of title length)
   * @returns {boolean}
   *!/
  matchesTitle(media, name, threshold = 0.2) { // Decent but is still hit-miss, #isVerified is more accurate.
    if (!media) return false
    const target = name.toLowerCase()
    const maxDistance = Math.floor(target.length * threshold)
    for (const title of [ ...Object.values(media.title || {}), ...(media.synonyms || [])].filter(Boolean)) {
      if (levenshtein(title.toLowerCase(), target) <= maxDistance) return true
    }
    return false
  }*/

  /**
   * resolve anime name based on file name and store it
   * @param {import('anitomyscript').AnitomyResult[]} parseObjects
   * @param retry
   * @returns {Promise<boolean | undefined>} true when AniList answered about every title
   */
  async findAnimesByTitle (parseObjects, retry = false) {
    if (!parseObjects.length) return
    const parseObjByKey = new Map()
    const titleObjects = parseObjects.flatMap(obj => {
      const key = this.getCacheKeyForTitle(obj)
      if (!parseObjByKey.has(key)) parseObjByKey.set(key, obj)
      const titles = this.alternativeTitles(this.cleanFileName(obj.anime_title))
      const titleObjects = titles.flatMap(title => {
        const titleObject = { title, key, isAdult: false }
        const titleVariants = [{ ...titleObject }]
        if (obj.anime_year) titleVariants.unshift({ ...titleObject, year: obj.anime_year })
        if (obj.release_information?.length > 0) {
          if (obj.anime_year) titleVariants.unshift({...titleObject, title: title + ' ' + obj.release_information, year: obj.anime_year})
          titleVariants.unshift({...titleObject, title: title + ' ' + obj.release_information})
        }
        return titleVariants
      })
      titleObjects.push({ ...titleObjects.at(-1), isAdult: true })
      return titleObjects
    })
    debug(`Finding ${titleObjects?.length} titles: ${titleObjects?.map(obj => obj.title).join(', ')}`)

    let missingTitles = titleObjects
    // Check mediaCache first for a STRICT space/punctuation-collapsed title equality (e.g. "Daiseijo" vs "Dai Seijo")
    // so cached shows resolve immediately without ever substring-matching a base title onto a sequel/OVA.
    const cachedList = Object.values(mediaCache.value || {})
    if (cachedList.length) {
      missingTitles = []
      for (const titleObj of titleObjects) {
        if (this.animeNameCache?.[titleObj.key]) continue
        const compactTarget = normalizeTitleCompact(titleObj.title)
        if (compactTarget.length >= 10) {
          const origObj = parseObjByKey.get(titleObj.key)
          const verifyObj = {
            anime_title: titleObj.title,
            anime_year: titleObj.year,
            ...(origObj?.anime_season ? { anime_season: origObj.anime_season } : {}),
            ...(origObj?.anime_type ? { anime_type: origObj.anime_type } : {})
          }
          const exact = cachedList.find((m) =>
            (!titleObj.year || !m?.seasonYear || m.seasonYear >= Number(titleObj.year)) &&
            titleMatchesMediaCompactExact(titleObj.title, m) &&
            this.isVerified(m, verifyObj, ['title.userPreferred', 'title.english', 'title.romaji', 'title.native', 'synonyms'], 0.15)
          )
          if (exact) {
            this.animeNameCache[titleObj.key] = exact
            debug(`Compact cache hit: ${titleObj.title} -> ${exact?.id}: ${exact?.title?.userPreferred}`)
            continue
          }
        }
        missingTitles.push(titleObj)
      }
    }
    // Handle resolving titles during AniList API outage and while offline.
    // Works pretty well but has edge cases that cause it to choose incorrect media, primarily issues with sequel series like Shield Hero.
    // TODO: Improve accuracy so we can utilize this while online.
    if (status.value.match(/offline/i)) {
      debug('Detected that AniList API is down or network is offline, attempting to resolve titles from cache.')
      missingTitles = []
      for (const titleObj of titleObjects) {
        let foundInCache = false
        const candidates = []
        for (const media of Object.values(mediaCache.value)) {
          const scoredMedia = getDistanceFromTitle(media, titleObj.title)
          if (scoredMedia?.lavenshtein != null) candidates.push(scoredMedia)
        }
        candidates.sort((a, b) => a.lavenshtein - b.lavenshtein)
        for (const media of candidates.slice(0, 25)) {
          if (!this.animeNameCache?.[titleObj.key] && this.isVerified(media, { anime_title: titleObj.title, anime_year: titleObj.year }, ['title.userPreferred', 'title.english', 'title.romaji', 'title.native', 'synonyms'], titleObj.title.length > 15 ? 0.15 : titleObj.title.length > 9 ? 0.1 : 0.05)) {
            this.animeNameCache[titleObj.key] = media
            this.guessedNames.add(titleObj.key)
            this.lookupsUnanswered = (this.lookupsUnanswered || 0) + 1 // a guess is no answer
            debug(`Cache hit: ${titleObj.title} -> ${media?.id}: ${media?.title?.userPreferred}`)
            foundInCache = true
            break
          }
        }
        if (!this.animeNameCache?.[titleObj.key] && !foundInCache) missingTitles.push(titleObj)
      }
    }

    if (missingTitles?.length > 0) debug(`Missing ${missingTitles?.length} titles as they were not found in the media cache, titles: ${missingTitles?.map(obj => `${obj.title} (year: ${obj.year ?? 'N/A'}, isAdult: ${obj.isAdult})`).join(', ')}`)
    let isAnswered = !status.value.match(/offline/i)
    for (const chunk of chunks(missingTitles, 55)) {
      // single title has a complexity of 8.1, al limits complexity to 500, so this can be at most 62, undercut it to ~~60~~ 55, al pagination is 50, but at most we'll do 30 titles since isAdult duplicates each title
      let search
      try {
        search = await anilistClient.alSearchCompound(chunk)
      } catch (error) {
        if (status.value.match(/offline/i)) {
          if (!retry) {
            debug('Failed to compound search, AniList API is down or network is offline... retrying!')
            return this.findAnimesByTitle(parseObjects, true)
          } else {
            debug('Detected second attempt to compound search and AniList API is down or network is offline... assuming we are missing some series from the cache, these will now be skipped!')
            return
          }
        }
        debug('Failed to compound search and the network is online.')
        throw error
      }
      // No answer from AniList (an error, nothing at all): counted, so a caller can tell "no such show" from "not answered" (library/scan.js).
      if (!search || search?.errors) { this.lookupsUnanswered = (this.lookupsUnanswered || 0) + 1; return }
      if (search.unanswered) {
        this.lookupsUnanswered = (this.lookupsUnanswered || 0) + 1
        isAnswered = false
      }
      for (const [key, media] of search) {
        if (!media) { this.noShow.note(key); continue }
        if (!this.animeNameCache[key]) {
          debug(`Found ${key} as ${media?.id}: ${media?.title?.userPreferred}`)
          this.animeNameCache[key] = media
        } else {
          debug(`Duplicate key found ${key} as ${this.animeNameCache[key]?.id}: ${this.animeNameCache[key]?.title?.userPreferred}, skipping new value [${media?.id}: ${media?.title?.userPreferred}]`)
        }
      }
    }
    return isAnswered
  }

  /**
   * @param {number} id
   */
  async getAnimeById (id) {
    if (!id) return null
    // getMedia returns the record (or {} when missing); the season walk needs its relations, so a record without them is fetched.
    const cachedMedia = cache.getMedia(id)
    if (cachedMedia?.id && cachedMedia.relations?.edges) return cachedMedia
    const res = await anilistClient.searchIDSingle({ id })
    if (!res?.data) this.lookupsUnanswered = (this.lookupsUnanswered || 0) + 1 // no answer is not "no such show"
    return res?.data?.Media
  }

  async findAndCacheTitle(fileName, findAnime = true) {
    const parseObjs = await anitomyscript(fileName)
    const TYPE_EXCLUSIONS = ['ED', 'ENDING', 'NCED', 'NCOP', 'OP', 'OPENING', 'PREVIEW', 'PV']

    /** @type {Record<string, import('anitomyscript').AnitomyResult>} */
    const uniq = {}
    const guesses = new Map()
    const canAsk = findAnime && !status.value.match(/offline/i)
    for (const obj of parseObjs) {
      const key = this.getCacheKeyForTitle(obj)
      const isGuess = this.guessedNames.has(key)
      if (isGuess && !canAsk) this.lookupsUnanswered = (this.lookupsUnanswered || 0) + 1 // used for now, still no answer
      if (isGuess ? !canAsk : (this.animeNameCache[key] || this.noShow.fresh(key))) continue // skip already resolved (a "no show" only while it is fresh)
      if (obj.anime_type && TYPE_EXCLUSIONS.includes((Array.isArray(obj.anime_type) ? obj.anime_type[0] : obj.anime_type).toUpperCase())) continue // skip non-episode media
      uniq[key] = obj
      if (isGuess) {
        guesses.set(key, this.animeNameCache[key])
        delete this.animeNameCache[key]
        this.guessedNames.delete(key)
      }
    }
    let isAnswered = false
    try {
      if (findAnime) isAnswered = await this.findAnimesByTitle(Object.values(uniq))
    } finally {
      // Still no answer about a guessed title: the guess serves on, as a guess.
      for (const [key, media] of guesses) {
        if (isAnswered || this.animeNameCache[key]) continue
        this.animeNameCache[key] = media
        this.guessedNames.add(key)
        this.lookupsUnanswered = (this.lookupsUnanswered || 0) + 1
      }
    }
    return parseObjs
  }

  /**
   * Fixes issues with awful file names from groups like ToonsHub.
   * Because.They.Cant.Take.Two.Seconds.To.Design.A.Better.Name.Scheme.
   *
   * @param fileName Array or fileNames or a single fileName to be cleansed.
   * @returns {*}
   */
  cleanFileName(fileName) {
    const cleaned = cleanFileName(fileName)
    return typeof cleaned === 'string' ? showNameRules(cleaned) : cleaned?.map(showNameRules)
  }

  /**
   * Checks if any of the media titles matches the parsed anime title.
   *
   * @param {Object} parseObj - The parsed object containing details about the anime episode (e.g., title, episode number).
   * @param {Object} media - The media object that contains data about the anime (e.g., title, episodes, format).
   * @param {string[]} titleKeys - The list of title keys to match against when verifying media (e.g., 'title.english', 'title.userPreferred').
   * @param {number} threshold - The threshold value to use when comparing titles for similarity (0 to 1 scale).
   *
   * @returns {boolean} If any of the media titles matches the parsed anime title.
   */
  isVerified(media, parseObj, titleKeys, threshold) {
    // Edge case: prevent "Golden Time" movie from being misidentified as the TV series.
    if (String(parseObj?.episode_number).replace(/^0+/, '') === '1' && /Golden Time/i.test(parseObj?.anime_title) && media?.format === 'MOVIE') return false

    // Fail if the release year doesn't match (Must be the expected year or later)
    if (parseObj?.anime_year && media?.seasonYear < Number(parseObj?.anime_year)) return false

    // Fail if anime_type is ONA or OVA and the matched media isn't that format.
    if (parseObj.anime_type?.length) {
      const types = parseObj.anime_type ? (Array.isArray(parseObj.anime_type) ? parseObj.anime_type : [parseObj.anime_type]).map(type => String(type).toUpperCase()) : []
      if (types.includes('ONA') && media?.format !== 'ONA') return false
      if (types.includes('OVA') && media?.format !== 'OVA') return false
    }

    // Prepare title variations for matching
    const baseTitle = parseObj?.anime_title?.replace(/S\d+|season-\d+/gi, '')?.trim()
    const hasSeason = matchKeys(media, 'Season', titleKeys, threshold)
    const seasonNumber = Number(parseObj?.anime_season)
    const isMultiSeason = parseObj?.anime_season && (seasonNumber > 1)

    // Build title variations to check
    const titleVariations = []

    // Variation 1: Title with season if applicable
    if (!isMultiSeason || !hasSeason) titleVariations.push(parseObj?.anime_title)
    else titleVariations.push(`${baseTitle} Season ${seasonNumber}`)

    // Variation 2: Title with season (if season exists)
    const seasonSuffix = (hasSeason && parseObj?.anime_season) ? ` Season ${seasonNumber}` : ''
    titleVariations.push(`${baseTitle}${seasonSuffix}`)

    // Variation 3: Title with inline season number (relaxed threshold)... if prequel doesn't exist but sequel does there is something seriously wrong.
    if (isMultiSeason) {
      if (matchKeys(media, parseObj?.anime_title?.replace(/S\d+|season-\d+/gi, `Season ${seasonNumber}`), titleKeys, 0.3)) return true
      else if (!this.findEdge(media, 'PREQUEL')?.node && this.findEdge(media, 'SEQUEL')?.node) return false
    }

    // Check that anime_title "semi-loosely" exists in the resolved media, including strict space/punctuation-collapsed
    // equality (e.g. "Tensei shita Daiseijo" vs AniList's "Tensei shita Dai Seijo") without substring matching sequels.
    return titleVariations.some(title => matchKeys(media, title, titleKeys, threshold) || titleMatchesMediaCompactExact(title, media))
  }

  // ~~TODO~~ (LIKELY DONE VIA OUR NEW ZERO EPISODE HANDLING): anidb aka true episodes need to be mapped to anilist episodes a bit better, shit like mushoku offsets caused by episode 0's in between seasons
  // TODO: attempt to map series missing from anilist by searching myanimelist, example; 69: Itsuwari no Bishou
  /**
   * Resolves anime metadata from a given file name.
   * @param {string | string[]} fileName
   * @returns {Promise<any[]>}
   */
  async resolveFileAnime(fileName) {
    if (!fileName) return [{}]
    const parseObjs = await this.findAndCacheTitle(this.cleanFileName(fileName))
    const fileAnimes = []
    for (let parseObj of parseObjs) {
      let failed = false
      let episode
      let media = this.animeNameCache[this.getCacheKeyForTitle(parseObj)]
      const threshold = parseObj?.anime_title?.length > 15 ? 0.2 : parseObj?.anime_title?.length > 9 ? 0.15 : 0.1 // play nice with small anime titles
      const titleKeys = ['title.userPreferred', 'title.english', 'title.romaji', 'title.native', 'synonyms']
      let needsVerification = !media || !this.isVerified(media, parseObj, titleKeys, threshold)
      // resolve episode, if movie, dont.
      let zeroEpisode = await hasZeroEpisode(media)
      let maxep = (media?.nextAiringEpisode?.episode || media?.episodes) - (zeroEpisode ? 1 : 0)
      debug(`Resolving ${parseObj?.anime_title} ${parseObj?.episode_number} ${maxep} ${media?.title?.userPreferred} ${media?.format} verified:${!needsVerification}`)
      if ((media?.format !== 'MOVIE' || maxep) && parseObj.episode_number) {
        if (Array.isArray(parseObj.episode_number)) {
          // is an episode range
          if (parseInt(parseObj.episode_number[0]) === 1) {
            debug('Range starts at 1')
            // if it starts with #1 and overflows then it includes more than 1 season in a batch, cant fix this cleanly, name is parsed per-file basis so this shouldn't be an issue
            episode = `${Number(parseObj.episode_number[0])} ~ ${Number(parseObj.episode_number[1])}`
            if (needsVerification) {
              const mediaSearch = (await this.manualMediaSearch(parseObj, maxep, media, titleKeys, threshold))
              media = mediaSearch.media
              episode = isValidNumber(mediaSearch.episode) ? Math.abs(mediaSearch.episode) : isValidNumber(episode) ? Math.abs(episode) : episode
              failed = mediaSearch.failed || (isValidNumber(mediaSearch.episode) && Number(mediaSearch.episode) < 0) || failed
            }
          } else {
            if (maxep && parseInt(parseObj.episode_number[1]) > maxep) {
              const result = await this.findResult(parseObj, maxep, 0, media, titleKeys, threshold)
              parseObj = result.parseObj
              media = result.media
              // A run counted on from the season before comes back as text ("1 ~ 2"), which is an answer too.
              episode = typeof result.episode === 'string' ? result.episode : isValidNumber(result.episode) ? Math.abs(result.episode) : isValidNumber(episode) ? Math.abs(episode) : episode
              failed = result.failed || (isValidNumber(result.episode) && Number(result.episode) < 0) || failed
            } else {
              // cant find ep count or range seems fine
              episode = `${Number(parseObj.episode_number[0])} ~ ${Number(parseObj.episode_number[1])}`
              if (needsVerification) {
                const mediaSearch = (await this.manualMediaSearch(parseObj, maxep, media, titleKeys, threshold))
                media = mediaSearch.media
                episode = isValidNumber(mediaSearch.episode) ? Math.abs(mediaSearch.episode) : isValidNumber(episode) ? Math.abs(episode) : episode
                failed = mediaSearch.failed || (isValidNumber(mediaSearch.episode) && Number(mediaSearch.episode) < 0) || failed
              }
            }
          }
        } else {
          let offset = 0
          // media is missing! Likely a horribly named title for a sequel... try fetching the root.
          if (needsVerification) {
            debug(`Media failed to resolve, attempting to fetch root media for ${parseObj.anime_title}`)
            const parseNew = await this.findAndCacheTitle(parseObj.anime_title.replace(/S\d+(E\d+)?/, ''))
            media = this.animeNameCache[this.getCacheKeyForTitle(parseNew[0])]
            zeroEpisode = await hasZeroEpisode(media)
            maxep = (media?.nextAiringEpisode?.episode || media?.episodes) - (zeroEpisode ? 1 : 0)
            offset = (-(media?.episodes || media?.nextAiringEpisode?.episode)) || 0
          }
          if ((maxep && parseInt(parseObj.episode_number) > maxep) || (offset !== 0 && maxep && parseInt(parseObj.episode_number) <= maxep)) {
            const result = await this.findResult(parseObj, maxep, offset, media, titleKeys, threshold)
            parseObj = result.parseObj
            media = result.media
            episode = isValidNumber(result.episode) ? Math.abs(result.episode) : isValidNumber(episode) ? Math.abs(episode) : episode
            failed = result.failed || (isValidNumber(result.episode) && Number(result.episode) < 0) || failed
          } else {
            // cant find ep count or episode seems fine
            episode = Number(parseObj.episode_number)
            if (needsVerification) {
              const mediaSearch = (await this.manualMediaSearch(parseObj, maxep, media, titleKeys, threshold))
              media = mediaSearch.media
              episode = isValidNumber(mediaSearch.episode) ? Math.abs(mediaSearch.episode) : isValidNumber(episode) ? Math.abs(episode) : episode
              failed = mediaSearch.failed || (isValidNumber(mediaSearch.episode) && Number(mediaSearch.episode) < 0) || failed
            }
          }
        }
      } else if (needsVerification) {
        const mediaSearch = (await this.manualMediaSearch(parseObj, maxep, media, titleKeys, threshold))
        media = mediaSearch.media
        episode = isValidNumber(mediaSearch.episode) ? Math.abs(mediaSearch.episode) : isValidNumber(episode) ? Math.abs(episode) : episode
        failed = mediaSearch.failed || (isValidNumber(mediaSearch.episode) && Number(mediaSearch.episode) < 0) || failed
      }
      debug(`${failed || !(media?.title?.userPreferred) ? `Failed to resolve` : `Resolved`} ${parseObj.anime_title} ${parseObj.episode_number} ${episode} ${media?.id}:${media?.title?.userPreferred}`)
      const guessedEpisode = isValidNumber(episode) ? episode : episode ? episode : isValidNumber(parseObj.episode_number) ? parseObj.episode_number : parseObj.episode_number ? parseObj.episode_number : media?.episodes === 1 ? 1 : media?.format === 'MOVIE' && (media?.episodes ?? 0) <= 1 ? 1 : null
      fileAnimes.push({
        episode: isValidNumber(guessedEpisode) ? Math.abs(guessedEpisode) === 0 && media?.episodes === 1 ? 1 : Math.abs(guessedEpisode) : guessedEpisode,
        ...(!media || media?.format !== 'MOVIE' || parseObj?.anime_season ? { season: parseObj?.anime_season ? Number(parseObj.anime_season) : 1 } : {}),
        parseObject: parseObj,
        media,
        failed: failed || !(media?.title?.userPreferred) || (isValidNumber(guessedEpisode) && Number(guessedEpisode) < 0)
      })
    }
    return fileAnimes
  }

  /**
   * Resolves and returns the appropriate media and episode details by checking for prequels and handling episode ranges.
   * Attempts to fetch the root media if necessary and verifies against the provided `parseObj` and `media`.
   *
   * @param {Object} parseObj - The parsed object containing details about the anime episode (e.g., title, episode number).
   * @param {number} maxep - The maximum episode number available for the media, used to validate episode range.
   * @param {number} offset - The offset to adjust for episode numbering discrepancies (e.g., for sequels or side stories).
   * @param {Object} media - The media object that contains data about the anime (e.g., title, episodes, format).
   * @param {string[]} titleKeys - The list of title keys to match against when verifying media (e.g., 'title.english', 'title.userPreferred').
   * @param {number} threshold - The threshold value to use when comparing titles for similarity (0 to 1 scale).
   *
   * @returns {Object} An object containing the resolved `parseObj`, `media`, `episode`, and a `failed` flag indicating resolution success or failure.
   */
  async findResult(parseObj, maxep, offset, media, titleKeys, threshold) {
    const prequel = await this.findPrequel(parseObj, offset, media, titleKeys, threshold)
    const defaults = { parseObj, media }
    if (prequel.result.failed) {
      const handleEp = await this.handleEpisode(parseObj, maxep, offset, media, prequel, titleKeys, threshold)
      defaults.parseObj = handleEp.parseObj
      defaults.media = handleEp.media
      defaults.episode = handleEp.episode
      prequel.result.ignore = !handleEp.failed
      prequel.result.failed = handleEp.failed
    }
    if (!prequel.result.ignore) {
      if (this.isVerified(prequel.result.rootMedia, parseObj, titleKeys, threshold)) {
        debug(`Found rootMedia for ${parseObj.anime_title}: ${prequel.result.rootMedia?.id}:${prequel.result.rootMedia?.title?.userPreferred} from ${media.id}:${media.title?.userPreferred}`)
        // A run over a season's end (13-14 of 13) is filed under the later season with only that season's episodes: 1, not "0 ~ 1".
        const last = Number(prequel.result.episode)
        const first = Math.max(1, Array.isArray(parseObj.episode_number) ? last - (parseObj.episode_number[1] - parseObj.episode_number[0]) : last)
        const episode = Array.isArray(parseObj.episode_number) ? (first < last ? `${first} ~ ${last}` : last) : (prequel.result.episode !== parseObj.episode_number && prequel.result.failed ? parseObj.episode_number : prequel.result.episode)
        const results = {
          parseObj,
          media: prequel.result.rootMedia,
          episode,
          failed: prequel.result.failed || false
        }
        if (results.failed) debug(`Failed to resolve ${parseObj.anime_title} ${parseObj.episode_number} ${media?.title?.userPreferred}`)
        return results
      } else return { parseObj, ...(await this.manualMediaSearch(parseObj, maxep, media, titleKeys, threshold)) }
    }
    return defaults
  }

  /**
   * Attempts to resolve the root media for an anime, starting at Season 1 (S1) instead of Season 2 or an OVA,
   * which may be caused by parsing errors or incorrect title usage.
   * This function checks for possible prequels or parent series to correctly identify the root media and adjust episode numbering accordingly.
   * If a season is already specified accurately, it avoids unnecessary prequel resolution.
   *
   * @param {Object} parseObj - The parsed object containing details about the anime episode (e.g., title, episode number).
   * @param {number} offset - The offset to adjust episode numbering (e.g., for sequels or side stories).
   * @param {Object} media - The media object that contains data about the anime (e.g., title, episodes, format).
   * @param {string[]} titleKeys - The list of title keys to match against when verifying media (e.g., 'title.english', 'title.userPreferred').
   * @param {number} threshold - The threshold value to use when comparing titles for similarity (0 to 1 scale).
   *
   * @returns {Object} An object containing the resolved media and episode details, along with an indication of whether a prequel was found.
   */
  async findPrequel(parseObj, offset, media, titleKeys, threshold) {
    const prequel = !parseObj.anime_season && (this.findEdge(media, 'PREQUEL')?.node || ((media.format === 'OVA' || media.format === 'ONA') && this.findEdge(media, 'PARENT')?.node))
    debug(`Prequel ${prequel?.id}:${prequel?.title?.userPreferred}`)
    const root = prequel && (await this.resolveSeason({ media: await this.getAnimeById(prequel.id), force: true, offset })).media
    debug(`Root ${root?.id}:${root?.title?.userPreferred}`)
    // check that anime_title is similar to the resolved media title, if it's not then we likely already are at the root level... resolves issues with niche series like MF GHOST.
    let isRoot = false
    if (!root || (root && !this.isVerified(root, parseObj, titleKeys, threshold))) {
      debug(`Detected incorrect Root for ${parseObj?.anime_title}, assuming the title is already root from ${media.id}:${media.title?.userPreferred}`)
      isRoot = true
    }
    // value bigger than episode count
    return { result: (await this.resolveSeason({ media: (!isRoot ? root : media) || media, episode: parseInt(Array.isArray(parseObj.episode_number) ? parseObj.episode_number[1] : parseObj.episode_number), increment: !parseObj.anime_season && !isRoot ? null : true, offset: !parseObj.anime_season && !isRoot ? 0 : offset })), isRoot, root }
  }

  /**
   * Handles the resolution of an episode, especially in cases where episode numbers are missing, invalid, or require adjustment.
   * Attempts to resolve the correct episode by checking if the episode number is out of range or if the media is part of a sequel.
   * Will fetch a new media or episode resolution if necessary, and uses manual search as a last resort.
   *
   * @param {Object} parseObj - The parsed object containing details about the anime episode (e.g., title, episode number).
   * @param {number} maxep - The maximum episode number available for the media, used to validate episode range.
   * @param {number} offset - The offset to adjust for episode numbering discrepancies (e.g., for sequels or side stories).
   * @param {Object} media - The media object that contains data about the anime (e.g., title, episodes, format).
   * @param {boolean} prequel - The prequel object contains isRoot indicating if the current media is the root (first season or main series), and the root media reference.
   * @param {string[]} titleKeys - The list of title keys to match against when verifying media (e.g., 'title.english', 'title.userPreferred').
   * @param {number} threshold - The threshold value to use when comparing titles for similarity (0 to 1 scale).
   *
   * @returns {Object} An object containing the resolved `media`, `parseObj`, `episode`, and a `failed` flag indicating resolution success or failure.
   */
  async handleEpisode(parseObj, maxep, offset, media, prequel, titleKeys, threshold) {
    debug(`Attempting last ditch effort for failed result ${parseObj.anime_title}: ${media?.id}:${media?.title?.userPreferred}.`)
    const episodeNumber = Array.isArray(parseObj.episode_number) ? parseObj.episode_number[1] : parseObj.episode_number
    if (parseObj.anime_season) {
      const result = await this.resolveSeason({ media: (!prequel.isRoot ? prequel.root : media) || media, episode: parseInt(episodeNumber), offset })
      if (!result.failed) return { ...result, parseObj }
    }
    if ((episodeNumber > maxep) || (episodeNumber < 0)) {
      debug(`Detected that the episode number ${episodeNumber} is ${(episodeNumber > maxep) ? `greater than the expect max ${maxep} episode(s)` : `is a negative number`} assuming the actual episode number is in the title for [${parseObj.anime_title}]...`)
      const parseNew = await this.findAndCacheTitle(parseObj.anime_title.replace(/S\d+(E\d+)?/, ''))
      const probeMedia = this.animeNameCache[this.getCacheKeyForTitle(parseNew[0])]
      if ((parseNew[0]?.episode_number < maxep) && probeMedia && this.isVerified(probeMedia, parseNew[0], titleKeys, threshold)) {
        debug(`Found media and proper episode for ${parseObj.anime_title}: ${probeMedia?.id}:${probeMedia?.title?.userPreferred}:E${parseNew[0]?.episode}, the episode title was likely being weird by starting with a numerical value.`)
        return { media: probeMedia, parseObj: parseNew[0], episode: Number(parseNew[0]?.episode_number) }
      }
    }
    return { ...(await this.manualMediaSearch(parseObj, maxep, media, titleKeys, threshold)), parseObj }
  }

  /**
   * Attempts to find alternate media titles through a manual search to resolve issues with episode numbers or media matching.
   * This is typically a last-ditch effort when automatic resolution fails, often resolving issues such as incorrect episode counts
   * or mismatched titles (e.g., for series like Misfit of a Demon King).
   *
   * @param {Object} parseObj - The parsed object containing details about the anime episode (e.g., title, episode number).
   * @param {number} maxep - The maximum episode number available for the media, used to validate episode range.
   * @param {Object} media - The media object that contains data about the anime (e.g., title, episodes, format).
   * @param {string[]} titleKeys - The list of title keys to match against when verifying media (e.g., 'title.english', 'title.userPreferred').
   * @param {number} threshold - The threshold value to use when comparing titles for similarity (0 to 1 scale).
   *
   * @returns {Object} An object containing the resolved `media` object, and a `failed` flag indicating whether the manual search was successful.
   */
  async manualMediaSearch(parseObj, maxep, media, titleKeys, threshold) {
    debug(`Attempting final attempt to manual search for failed result ${parseObj.anime_title}: ${media?.id}:${media?.title?.userPreferred}.`)
    const titles = new Set()
    const multiTitleMatch = parseObj.anime_title.match(/^(.+?)\s*\((.+?)\)$/)
    if (multiTitleMatch) {
      titles.add(multiTitleMatch[1].trim())
      titles.add(multiTitleMatch[2].trim())
    }
    titles.add(parseObj.anime_title)
    for (const title of titles) {
      const search = await anilistClient.search({ search: title, ...(media ? { id_not: media.id } : {}), ...(parseObj.anime_season ? { format_not: ['OVA', ...((Number(parseObj.anime_season) > 1) ? ['MOVIE'] : [])] } : { }) })
      // The app's own stand-in for an answer AniList did not give: a show missing from it may still exist (library/scan.js).
      if (!search?.data || search.fromFallback) this.lookupsUnanswered = (this.lookupsUnanswered || 0) + 1
      if (search?.data?.Page?.media) {
        for (const searchMedia of search.data.Page.media) {
          if (this.isVerified(searchMedia, {...parseObj, anime_title: title}, titleKeys, threshold)) {
            debug(`Found media from manual search for ${parseObj.anime_title}:${parseObj.anime_season}:${parseObj.episode_number}: ${searchMedia?.id}:${searchMedia?.title?.userPreferred} while ignoring the original compound ${media?.id}:${media?.title?.userPreferred}, this is likely correct...`)
            if (parseObj.anime_season > 1) return { media: await this.resolveBySeason(searchMedia, parseObj) }
            else if (searchMedia.status === 'FINISHED' && parseObj.episode_number > searchMedia.episodes) return (await this.findPrequel(parseObj, 0, searchMedia, titleKeys, threshold))?.result
            else return { media: searchMedia }
          }
        }
      }
    }
    const episodeNumber = Array.isArray(parseObj.episode_number) ? parseObj.episode_number[1] : parseObj.episode_number
    return { media, failed: !((episodeNumber > maxep) && (media?.status === 'RELEASING')) }
  }

  /**
   * @param {import('../providers/anilist/al.d.ts').Media} media
   * @param {string} type
   * @param {string[]} [formats]
   * @param {boolean} [skip]
   */
  findEdge (media, type, formats = ['TV', 'TV_SHORT'], skip) {
    let res = media.relations?.edges?.find(edge => {
      if (edge.relationType === type) {
        return formats.includes(edge.node.format)
      }
      return false
    })
    // this is hit-miss
    if (!res && !skip && type === 'SEQUEL') res = this.findEdge(media, type, formats = ['TV', 'TV_SHORT', 'ONA', 'OVA'], true)
    return res
  }

  // note: this doesn't cover anime which uses partially relative and partially absolute episode number, BUT IT COULD!
  /**
   * @param {{ media: import('../providers/anilist/al.d.ts').Media , episode?:number, force?:boolean, increment?:boolean, offset?: number, rootMedia?: import('./al.js').Media }} opts
   * @returns {Promise<{ media: import('../providers/anilist/al.d.ts').Media, episode: number, offset: number, increment: boolean, rootMedia: import('./al.js').Media, failed?: boolean }>}
   */
  async resolveSeason (opts) {
    // media, episode, increment, offset, force
    if (!opts.media || !(opts.episode || opts.force)) throw new Error('No episode or media for season resolve!')

    let { media, episode, increment, offset = 0, rootMedia = opts.media, force } = opts

    const zeroEpisode = await hasZeroEpisode(media)
    const rootHighest = (rootMedia.nextAiringEpisode?.episode || rootMedia.episodes) - (zeroEpisode ? 1 : 0)

    const prequel = !increment && this.findEdge(media, 'PREQUEL')?.node
    const sequel = !prequel && (increment || increment == null) && this.findEdge(media, 'SEQUEL')?.node
    const edge = prequel || sequel
    increment = increment ?? !prequel

    if (!edge) {
      const obj = { media, episode: episode - offset, offset, increment, rootMedia, failed: true }
      if (!force) debug(`Failed to resolve season ${media.id}:${media.title.userPreferred} ${episode} ${increment} ${offset} ${rootMedia.id}:${rootMedia.title.userPreferred}`)
      return obj
    }
    media = await this.getAnimeById(edge.id)

    const highest = media.nextAiringEpisode?.episode || media.episodes

    const diff = episode - (highest + offset)
    offset += increment ? rootHighest : highest
    if (increment) rootMedia = media

    // force marches till end of tree, no need for checks
    if (!force && diff <= rootHighest) {
      episode -= offset
      return { media, episode, offset, increment, rootMedia }
    }

    return this.resolveSeason({ media, episode, increment, offset, rootMedia, force })
  }

  /**
   * Attempts to get the ROOT of a series, then fetches the prequels until the desired anime season is reached.
   * This isn't great but there really isn't any other options to do this without eating up our limited queries, the manual search is a last resort so this shouldn't happen regularly.
   *
   * @param media - The current media that is being handled.
   * @param parseObj - The parsed object containing details about the anime episode (e.g., title, episode number).
   * @param sequelNumber - How far from root we are.
   * @param root - If we are calculating FROM root.
   * @returns {Promise<{media: import('../providers/anilist/al.d.ts').Media}>}
   */
  async resolveBySeason(media, parseObj, sequelNumber = 0, root = false) {
    if (!parseObj?.anime_season) return media
    if (root) {
      const sequel = this.findEdge(media, 'SEQUEL')?.node
      return sequel && (Number(parseObj.anime_season) !== sequelNumber) ? await this.resolveBySeason(await this.getAnimeById(sequel.id), parseObj, sequelNumber + 1, true) : media
    } else {
      const prequel = this.findEdge(media, 'PREQUEL')?.node
      return prequel ? await this.resolveBySeason(await this.getAnimeById(prequel.id), parseObj, 0, false) : await this.resolveBySeason(media, parseObj, 1, true)
    }
  }
}()