import { codes, DOMPARSER, getRandomInt, countdown, sleep, isValidNumber } from '@/modules/util.js'
import { storableAnswer, agedAnswers } from '@/modules/notFinal.js'
import { nextAiring, lastAired, nextEpisodeLabel, airingLabel } from './airingEpisode.js'
import { humanDay, humanTime, humanWeekday } from '@/modules/humanDate.js'
import { printError } from '@/modules/networking.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { anitomyscript as parseAnitomy } from '@/modules/anime/anitomyParse.js'
import { toast } from 'svelte-sonner'
import SectionsManager, { search, key } from '@/modules/sections.js'
import { page, modal } from '@/modules/navigation.js'
import clipboard from '@/modules/lib/clipboard.js'
import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
import { animeSchedule, feedOrNull } from '@/modules/anime/animeschedule.js'
import AnimeResolver from '@/modules/anime/animeresolver.js'
import { aniListEpisodeRows, episodeTitle } from '@/modules/anime/episodeTitle.js'
import { loadTvmazeEpisodeTitles } from '@/modules/anime/tvmazeTitles.js'
import { withTvmazeTitles } from '@/modules/anime/tvmazeEpisodes.js'
import { settings } from '@/modules/settings.js'
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { COMMON, ELECTRON } from '@/modules/bridge.js'
import { status } from '@/modules/networking.js'
import Helper from '@/modules/providers/helper.js'
import Bottleneck from 'bottleneck'
import { Drama, BookHeart, MountainSnow, Laugh, Adult, Droplets, FlaskConical, Ghost, Skull, HeartPulse, Volleyball, Car, Brain, Footprints, Guitar, Bot, Sparkles, WandSparkles, Activity } from 'lucide-svelte'
import Debug from 'debug'
const debug = Debug('ui:anime')

const imageRx = /\.(jpeg|jpg|gif|png|webp)/i

COMMON.onRequestPlay((opts) => {
  ELECTRON.showAndFocus()
  handlePlay(opts.id, opts.episode, opts.torrentOnly)
})

clipboard.addEventListener('files', ({ detail }) => {
  for (const file of detail) {
    if (file.type.startsWith('image')) {
      toast.promise(traceAnime(file), {
        description: 'You can also paste an URL to an image.',
        loading: 'Looking up anime for image...',
        success: 'Found anime for image!',
        error: 'Couldn\'t find anime for specified image! Try to remove black bars, or use a more detailed image.'
      })
    }
  }
})

clipboard.addEventListener('text', ({ detail }) => {
  for (const { type, text } of detail) {
    let src = null
    if (type === 'text/html') {
      src = DOMPARSER(text, 'text/html').querySelectorAll('img')[0]?.src
    } else if (imageRx.exec(text)) {
      src = text
    }
    if (src) {
      toast.promise(traceAnime(src), {
        description: 'You can also paste an URL to an image.',
        loading: 'Looking up anime for image...',
        success: 'Found anime for image!',
        error: 'Couldn\'t find anime for specified image! Try to remove black bars, or use a more detailed image.'
      })
    }
  }
})

export function play (media, episode, force = false) {
  if (!media) return
  if (isValidNumber(episode)) return playAnime(media, episode, force)
  if (media.status === 'NOT_YET_RELEASED') return
  playMedia(media)
}

export function handlePlay (id, episode, torrentOnly) {
  const cachedMedia = mediaCache.value[id]
  if (!cachedMedia) return handleAnime({ id })
  const cachedEpisode = isValidNumber(episode) ? episode : cachedMedia?.mediaListEntry?.progress
  const desiredEpisode = (isValidNumber(episode) ? episode : cachedEpisode && cachedEpisode !== 0 ? cachedEpisode + 1 : cachedEpisode)
  if (torrentOnly) {
    if (desiredEpisode) return playAnime(cachedMedia, desiredEpisode)
    if (cachedMedia?.status === 'NOT_YET_RELEASED') return
    playMedia(cachedMedia)
  } else play(cachedMedia, desiredEpisode)
}

export async function handleAnime (detail) {
  const foundMedia = await cache.requestMedia(detail.id, detail.isMal)
  if (foundMedia) {
    ELECTRON.showAndFocus()
    modal.open(modal.ANIME_DETAILS, foundMedia)
  }
}

export async function traceAnime (image) { // WAIT lookup logic
  let options
  let url = `https://api.trace.moe/search?cutBorders&url=${encodeURIComponent(image)}`
  if (image instanceof Blob) {
    options = {
      method: 'POST',
      body: image,
      headers: { 'Content-type': image.type }
    }
    url = 'https://api.trace.moe/search'
  }
  const res = await fetch(url, options)
  const { result } = await res.json()

  if (result?.length) {
    const ids = result.map(({ anilist }) => anilist).filter(Boolean)
    search.value = {
      clearNow: true,
      clearNext: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = anilistClient.searchIDS({ page, perPage, id: ids, ...SectionsManager.sanitiseObject(variables) }).then(async res => {
          for (const index in res.data?.Page?.media) {
            const media = res.data.Page.media[index]
            const counterpart = result.find(({ anilist }) => anilist === media.id)
            const metadata = (await getEpisodeMetadataForMedia(media))?.[counterpart.episode] || {}
            res.data.Page.media[index] = {
              media,
              episode: counterpart.episode,
              similarity: counterpart.similarity,
              episodeData: {
                ...metadata,
                ...(counterpart.image && { image: counterpart.image }),
                ...(counterpart.video && { video: counterpart.video })
              }
            }
          }
          res.data?.Page?.media?.sort((a, b) => b.similarity - a.similarity)
          return res
        })
        return SectionsManager.wrapResponse(res, result.length, 'episode')
      }
    }
    key.value = {}
    page.navigateTo(page.SEARCH)
  } else {
    throw new Error('Search Failed \n Couldn\'t find anime for specified image! Try to remove black bars, or use a more detailed image.')
  }
}

function constructChapters (results, duration) {
  const chapters = results.map(result => {
    const diff = duration - result.episodeLength
    return {
      start: (result.interval.startTime + diff) * 1000,
      end: (result.interval.endTime + diff) * 1000,
      text: result.skipType.toUpperCase()
    }
  })
  const ed = chapters.find(({ text }) => text === 'ED')
  const recap = chapters.find(({ text }) => text === 'RECAP')
  if (recap) recap.text = 'Recap'

  chapters.sort((a, b) => a.start - b.start)
  if ((chapters[0].start | 0) !== 0) {
    chapters.unshift({ start: 0, end: chapters[0].start, text: chapters[0].text === 'OP' ? 'Intro' : 'Episode' })
  }
  if (ed) {
    if ((ed.end | 0) + 5000 - duration * 1000 < 0) {
      chapters.push({ start: ed.end, end: duration * 1000, text: 'Preview' })
    }
  } else if ((chapters[chapters.length - 1].end | 0) + 5000 - duration * 1000 < 0) {
    chapters.push({
      start: chapters[chapters.length - 1].end,
      end: duration * 1000,
      text: 'Episode'
    })
  }

  for (let i = 0, len = chapters.length - 2; i <= len; ++i) {
    const current = chapters[i]
    const next = chapters[i + 1]
    if ((current.end | 0) < (next.start | 0)) {
      chapters.push({
        start: current.end,
        end: next.start,
        text: 'Episode'
      })
    }
  }

  chapters.sort((a, b) => a.start - b.start)

  return chapters
}

export async function getChaptersAniSkip (file, duration) {
  const idMal = Number(file?.media?.media?.idMal)
  const episode = Number(file?.media?.episode)
  if (!Number.isSafeInteger(idMal) || idMal <= 0 || !Number.isFinite(episode) || episode <= 0) return []
  const resAccurate = await fetch(`https://api.aniskip.com/v2/skip-times/${idMal}/${episode}/?episodeLength=${duration}&types=op&types=ed&types=recap`)
  if (!resAccurate?.ok) return []
  const jsonAccurate = await resAccurate.json()
  if (!jsonAccurate?.ok) return []

  const resRough = await fetch(`https://api.aniskip.com/v2/skip-times/${idMal}/${episode}/?episodeLength=0&types=op&types=ed&types=recap`)
  const jsonRough = resRough?.ok ? await resRough.json() : null

  const map = {}
  if (jsonAccurate?.statusCode === 500 || jsonRough?.statusCode === 500) return []
  for (const result of [...(jsonAccurate?.results || []), ...(jsonRough?.results || [])]) {
    map[result.skipType] ||= result
  }

  const results = Object.values(map)
  if (!results.length) return []
  return constructChapters(results, duration)
}

export function getMediaMaxEp (media, playable) {
  if (!media) return 0
  else if (playable) return (media.nextAiringEpisode?.episode - 1) || Math.max(lastAired(media.airingSchedule?.nodes)?.episode || 0, media.status === 'FINISHED' ? (media.episodes || 0) : 0) || (media.status === 'NOT_YET_RELEASED' ? 0 : media.episodes) || (media.status === 'RELEASING' ? (media.mediaListEntry?.progress ?? 1) : 0)
  else return Math.max(media.airingSchedule?.nodes?.[media.airingSchedule?.nodes?.length - 1]?.episode || 0, media.airingSchedule?.nodes?.length || 0, (!media.streamingEpisodes || (media.status === 'FINISHED' && media.episodes) ? 0 : media.streamingEpisodes?.filter((ep) => { const match = (/Episode (\d+(\.\d+)?) - /).exec(ep.title); return match ? Number.isInteger(parseFloat(match[1])) : false}).length), media.episodes || 0, media.nextAiringEpisode?.episode || 0) || (media.status === 'RELEASING' ? (media.mediaListEntry?.progress ?? 1) : 0)
}

/**
 * Returns the mapped episode count for a media entry, taking into account the known episode count and any additional information from the mappings.
 * @param media
 * @param mappings
 * @returns {number}
 */
export function getMappedEpisodeCount (media, mappings) {
  const count = mappings?.episodeCount
  const knownCount = media?.episodes
  if (media?.status !== 'FINISHED' || !knownCount || !(count > knownCount)) return count

  if (media.airingSchedule?.nodes?.some(node => node.episode > knownCount) ||
    media.streamingEpisodes?.some(episode => Number(/^Episode (\d+) - /.exec(episode.title)?.[1]) > knownCount)) return count

  const regularEpisodes = Object.entries(mappings.episodes || {}).filter(([key]) => Number.isInteger(Number(key)) && Number(key) > 0)
  // A movie split into streaming parts can legitimately have a much larger episode count.
  const runtimes = regularEpisodes.map(([, episode]) => Number(episode.length || episode.runtime))
  const totalRuntime = runtimes.reduce((sum, runtime) => sum + runtime, 0)
  const splitMovie = media.duration > 0 && regularEpisodes.length === count && runtimes.every(runtime => runtime > 0) &&
    totalRuntime >= media.duration * 0.75 && totalRuntime <= media.duration * 1.25
  if (knownCount === 1 && splitMovie) return count

  // A completed one-episode release mapped to an entire season is suspicious even without dates.
  if (knownCount === 1 && count >= 6) return knownCount

  const end = media.endDate
  if (!end?.year || !end.month || !end.day) return count
  const endTime = Date.UTC(end.year, end.month - 1, end.day)
  const tolerance = 30 * 24 * 60 * 60 * 1_000 // 30 days
  const episodeDate = episode => Date.parse(episode?.airDateUtc || episode?.airdate || episode?.airDate)
  const lastDate = episodeDate(mappings.episodes?.[knownCount])
  const extras = regularEpisodes.filter(([key]) => Number(key) > knownCount)
  // Require a matching final episode and complete evidence that the extras aired after this entry ended.
  if (Math.abs(lastDate - endTime) <= tolerance && extras.length === count - knownCount &&
    extras.every(([, episode]) => episodeDate(episode) > endTime + tolerance)) return knownCount
  return count
}

// utility method for correcting anitomyscript woes for what's needed
export async function anitomyscript (...args) {
  const parseObjs = await parseAnitomy(...args)
  debug('AnitoMyScript corrected titles:', JSON.stringify(parseObjs))
  return parseObjs
}

/**
 * Checks if a series has a zero episode.
 * AniList: 146065, 20657, 21180, 195153.
 * @param media
 * @param existingMappings
 * @returns {Promise<[unknown]|[{title: (string|string|*), thumbnail, length, summary, airingAt: *}]|null>}
 */
export async function hasZeroEpisode(media, existingMappings) { // really wish they could make fetching zero episodes less painful.
  if (!media) return null
  const mappings = existingMappings || (await getAniMappings(media)) || {}
  const hasZeroEpisode = media.streamingEpisodes?.filter((ep) => { const match = (/Episode (\d+(\.\d+)?) - /).exec(ep.title); return match ? Number.isInteger(parseFloat(match[1])) && Number(parseFloat(match[1])) === 0 : false})
  const zeroAsFirstEpisode = /episode\s*0/i.test(mappings?.episodes?.[1]?.title?.en || mappings?.episodes?.[1]?.title?.['x-jat']) // The first episode is titled as Episode 0 so this is likely a Prologue, fixes issues with series like `Fate/stay night: Unlimited Blade Works`
  // no clue what fixed Mushoku but this initial part seems to allow 'Episode 0 : Guardian Fits' to properly be mapped to season 2 part 1, ensure when making changes this doesn't appear on season 1 part 1.
  if (hasZeroEpisode?.length > 0 && ((media.episodes >= media.streamingEpisodes?.length) || zeroAsFirstEpisode)) { // TODO: This assumption is risky and needs more testing.
    const title = hasZeroEpisode[0]?.title?.replace('Episode 0 - ', '')
    const prequel = title?.length > 4 && await AnimeResolver.getAnimeById(AnimeResolver.findEdge(media, 'PREQUEL', ['SPECIAL'])?.node?.id)
    if (!prequel || !Object.values(prequel.title).filter(Boolean).some(_title => _title.toLowerCase().includes(title.toLowerCase()))) {
      return [{...hasZeroEpisode[0], title}]
    }
  }
  if (!(media.episodes && media.episodes === mappings?.episodeCount && media.status === 'FINISHED')) {
    const special = (mappings?.episodes?.S0 || mappings?.episodes?.s0 || mappings?.episodes?.S1 || mappings?.episodes?.s1)
    const firstEpisode = mappings?.episodes?.[1]
    const firstSeason = firstEpisode?.seasonNumber
    const specialDate = Date.parse(special?.airDateUtc || special?.airdate || special?.airDate)
    const firstDate = Date.parse(firstEpisode?.airDateUtc || firstEpisode?.airdate || firstEpisode?.airDate)
    // A special must precede episode 1 of this season; season 0 alone also includes mid-season specials.
    if (mappings?.specialCount > 0 && firstSeason > 0 &&
      special?.airedBeforeEpisodeNumber === 1 && special?.airedBeforeSeasonNumber === firstSeason &&
      !(special?.airedAfterSeasonNumber >= firstSeason) &&
      !(special?.airedAfterEpisodeNumber > 0 && !special?.airedAfterSeasonNumber) &&
      !(specialDate > firstDate)) {
      return [{title: special.title?.en, thumbnail: special.image, length: special.length, summary: special.summary, airingAt: special.airDateUtc}]
    }
  }
  return null
}

export const durationMap = { // guesstimate durations based off format type.
  TV: 25,
  TV_SHORT: 5,
  MOVIE: 90,
  SPECIAL: 45,
  OVA: 25,
  ONA: 25,
  MUSIC: 5,
  undefined: 5,
  null: 5,
}

export const formatMap = {
  TV: 'TV Series',
  TV_SHORT: 'TV Short',
  MOVIE: 'Movie',
  SPECIAL: 'Special',
  OVA: 'OVA',
  ONA: 'ONA',
  MUSIC: 'Music',
  undefined: 'N/A',
  null: 'N/A'
}

/** The format in as few letters as it takes, for a phone's narrow cards ("2026  TV"). */
export const formatMapShort = {
  TV: 'TV',
  TV_SHORT: 'Short',
  MOVIE: 'Movie',
  SPECIAL: 'Special',
  OVA: 'OVA',
  ONA: 'ONA',
  MUSIC: 'Music',
  undefined: 'N/A',
  null: 'N/A'
}

export const statusColorMap = {
  CURRENT: 'var(--current-color)',
  PLANNING: 'var(--planning-color)',
  COMPLETED: 'var(--completed-color)',
  PAUSED: 'var(--paused-color)',
  REPEATING: 'var(--repeating-color)',
  DROPPED: 'var(--dropped-color)'
}

export const genreIcons = {
  'Action': Activity,
  'Adventure': MountainSnow,
  'Comedy': Laugh,
  'Drama': Drama,
  'Ecchi': Droplets,
  'Fantasy': WandSparkles,
  'Hentai': Adult,
  'Horror': Skull,
  'Mahou Shoujo': Sparkles,
  'Mecha': Bot,
  'Music': Guitar,
  'Mystery': Footprints,
  'Psychological': Brain,
  'Romance': BookHeart,
  'Sci-Fi': FlaskConical,
  'Slice of Life': Car,
  'Sports': Volleyball,
  'Supernatural': Ghost,
  'Thriller': HeartPulse
}

export const genreList = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  ...(settings.value.adult === 'hentai' ? ['Hentai'] : []),
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller'
]

export const tagList = [
  'Chuunibyou',
  'Demons',
  'Food',
  'Heterosexual',
  'Isekai',
  'Iyashikei',
  'Josei',
  'Magic',
  'Yuri',
  'Love Triangle',
  'Female Harem',
  'Male Harem',
  'Mixed Gender Harem',
  'Arranged Marriage',
  'Marriage',
  'Martial Arts',
  'Military',
  'Nudity',
  'Parody',
  'Reincarnation',
  'Satire',
  'School',
  'Seinen',
  'Shoujo',
  'Shounen',
  'Slavery',
  'Space',
  'Super Power',
  'Superhero',
  'Teens\' Love',
  'Unrequited Love',
  'Vampire',
  'Kids',
  'Gender Bending',
  'Body Swapping',
  'Boys\' Love',
  'Cute Boys Doing Cute Things',
  'Cute Girls Doing Cute Things',
  '4-koma',
  'Achromatic',
  'Achronological Order',
  'Acrobatics',
  'Acting',
  'Adoption',
  'Advertisement',
  'Afterlife',
  'Age Gap',
  'Age Regression',
  'Agriculture',
  'Agender',
  'Airsoft',
  'Alchemy',
  'Aliens',
  'Alternate Universe',
  'American Football',
  'Amnesia',
  'Amputation',
  'Ancient China',
  'Animals',
  'Angels',
  'Anthropomorphism',
  'Anthology',
  'Anti-Hero',
  'Anachronism',
  'Archery',
  'Artificial Intelligence',
  'Aromantic',
  'Assassins',
  'Astronomy',
  'Asexual',
  'Athletics',
  'Augmented Reality',
  'Autobiographical',
  'Aviation',
  'Badminton',
  'Band',
  'Bar',
  'Baseball',
  'Basketball',
  'Battle Royale',
  'Biographical',
  'Bisexual',
  'Blackmail',
  'Board Game',
  'Boarding School',
  'Body Horror',
  'Body Image',
  'Bowling',
  'Boxing',
  'Bullying',
  'Butler',
  'Calligraphy',
  'Cars',
  'Cannibalism',
  'Chibi',
  'Cosmic Horror',
  'Creature Taming',
  'Crossover',
  'CGI',
  'Centaur',
  'Cheerleading',
  'Chimera',
  'Class Struggle',
  'Classic Literature',
  'Classical Music',
  'Cohabitation',
  'College',
  'Coming of Age',
  'Conspiracy',
  'Cosplay',
  'Cowboys',
  'Crime',
  'Criminal Organization',
  'Crossdressing',
  'Cult',
  'Cultivation',
  'Curses',
  'Cyberpunk',
  'Cyborg',
  'Cycling',
  'Dancing',
  'Death Game',
  'Delinquents',
  'Denpa',
  'Desert',
  'Detective',
  'Disability',
  'Dinosaurs',
  'Drawing',
  'Dragons',
  'Drugs',
  'Dullahan',
  'Dungeon',
  'Dystopian',
  'E-Sports',
  'Eco-Horror',
  'Economics',
  'Educational',
  'Elderly Protagonist',
  'Elf',
  'Ensemble Cast',
  'Environmental',
  'Episodic',
  'Ero Guro',
  'Estranged Family',
  'Espionage',
  'Exhibitionism',
  'Exorcism',
  'Fairy',
  'Fairy Tale',
  'Fake Relationship',
  'Family Life',
  'Fashion',
  'Femboy',
  'Female Protagonist',
  'Fencing',
  'Filmmaking',
  'Firefighters',
  'Fishing',
  'Fitness',
  'Flash',
  'Football',
  'Foreign',
  'Found Family',
  'Full CGI',
  'Full Color',
  'Fugitive',
  'Gambling',
  'Gangs',
  'Ghost',
  'Gods',
  'Goblin',
  'Golf',
  'Gore',
  'Guns',
  'Gyaru',
  'Handball',
  'Henshin',
  'Hikikomori',
  'Hip-hop Music',
  'Historical',
  'Homeless',
  'Horticulture',
  'Human Pet',
  'Ice Skating',
  'Idol',
  'Incest',
  'Indigenous Cultures',
  'Inn',
  'Jazz Music',
  'Judo',
  'Kaiju',
  'Kemonomimi',
  'Kingdom Management',
  'Konbini',
  'Kuudere',
  'Language Barrier',
  'Lacrosse',
  'LGBTQ+ Themes',
  'Long Strip',
  'Lost Civilization',
  'Maids',
  'Makeup',
  'Male Protagonist',
  'Mafia',
  'Matriarchy',
  'Matchmaking',
  'Medicine',
  'Medieval',
  'Memory Manipulation',
  'Mermaid',
  'Meta',
  'Metal Music',
  'Mixed Media',
  'Mopeds',
  'Monster Boy',
  'Monster Girl',
  'Motorcycles',
  'Mountaineering',
  'Musical Theater',
  'Mythology',
  'Natural Disaster',
  'Necromancy',
  'Nekomimi',
  'Ninja',
  'No Dialogue',
  'Noir',
  'Non-fiction',
  'Nun',
  'Office',
  'Office Lady',
  'Oiran',
  'Ojou-sama',
  'Omegaverse',
  'Orphan',
  'Otaku Culture',
  'Outdoor Activities',
  'Pandemic',
  'Parkour',
  'Parenthood',
  'Photography',
  'Pirates',
  'Philosophy',
  'Police',
  'Politics',
  'Polyamorous',
  'POV',
  'Post-Apocalyptic',
  'Primarily Adult Cast',
  'Primarily Animal Cast',
  'Primarily Child Cast',
  'Primarily Female Cast',
  'Primarily Male Cast',
  'Primarily Teen Cast',
  'Pregnancy',
  'Prison',
  'Proxy Battle',
  'Psychosexual',
  'Puppetry',
  'Rakugo',
  'Rape',
  'Real Robot',
  'Rehabilitation',
  'Religion',
  'Rescue',
  'Restaurant',
  'Revenge',
  'Robots',
  'Rock Music',
  'Rotoscoping',
  'Royal Affairs',
  'Rural',
  'Rugby',
  'Sadism',
  'Samurai',
  'School Club',
  'Scuba Diving',
  'Shapeshifting',
  'Ships',
  'Shrine Maiden',
  'Skateboarding',
  'Skeleton',
  'Slapstick',
  'Software Development',
  'Snowscape',
  'Space Opera',
  'Spearplay',
  'Stop Motion',
  'Steampunk',
  'Succubus',
  'Suicide',
  'Sumo',
  'Surfing',
  'Super Robot',
  'Surreal Comedy',
  'Survival',
  'Sweat',
  'Swordplay',
  'Swimming',
  'Table Tennis',
  'Tanks',
  'Tanned Skin',
  'Teacher',
  'Tennis',
  'Terrorism',
  'Time Loop',
  'Time Manipulation',
  'Time Skip',
  'Tokusatsu',
  'Tomboy',
  'Torture',
  'Tragedy',
  'Trains',
  'Transgender',
  'Travel',
  'Triads',
  'Tsundere',
  'Twins',
  'Urban',
  'Urban Fantasy',
  'Veterinarian',
  'Video Games',
  'Vikings',
  'Villainess',
  'Virtual World',
  'Vocal Synth',
  'Volleyball',
  'VTuber',
  'War',
  'Watersports',
  'Werewolf',
  'Witch',
  'Wilderness',
  'Work',
  'Wrestling',
  'Writing',
  'Wuxia',
  'Yakuza',
  'Yandere',
  'Youkai',
  'Zombie',
  'Vertical Video',
  ...(settings.value.adult === 'hentai' ? [
  'Ahegao',
  'Anal Sex',
  'Armpits',
  'Ashikoki',
  'Asphyxiation',
  'Bondage',
  'Boobjob',
  'Cervix Penetration',
  'Cheating',
  'Cumflation',
  'Cunnilingus',
  'Deepthroat',
  'Defloration',
  'DILF',
  'Double Penetration',
  'Erotic Piercings',
  'Facial',
  'Feet',
  'Fellatio',
  'Femdom',
  'Fisting',
  'Flat Chest',
  'Futanari',
  'Group Sex',
  'Hair Pulling',
  'Handjob',
  'Hypersexuality',
  'Inseki',
  'Irrumatio',
  'Lactation',
  'Large Breasts',
  'Male Pregnancy',
  'Masochism',
  'Masturbation',
  'Mating Press',
  'MILF',
  'Nakadashi',
  'Netorare',
  'Netorase',
  'Netori',
  'Pet Play',
  'Prostitution',
  'Public Sex',
  'Rimjob',
  'Scat',
  'Scissoring',
  'Sex Toys',
  'Shimaidon',
  'Squirting',
  'Sumata',
  'Tentacles',
  'Threesome',
  'Virginity',
  'Vore',
  'Voyeur',
  'Zoophilia'
  ] : [])
]

const HENTAI_TAGS = [
  'Ahegao',
  'Anal Sex',
  'Armpits',
  'Ashikoki',
  'Asphyxiation',
  'Bondage',
  'Boobjob',
  'Cervix Penetration',
  'Cheating',
  'Cumflation',
  'Cunnilingus',
  'Deepthroat',
  'Defloration',
  'DILF',
  'Double Penetration',
  'Erotic Piercings',
  'Facial',
  'Feet',
  'Fellatio',
  'Femdom',
  'Fisting',
  'Flat Chest',
  'Futanari',
  'Group Sex',
  'Hair Pulling',
  'Handjob',
  'Hypersexuality',
  'Inseki',
  'Irrumatio',
  'Lactation',
  'Large Breasts',
  'Male Pregnancy',
  'Masochism',
  'Masturbation',
  'Mating Press',
  'MILF',
  'Nakadashi',
  'Netorare',
  'Netorase',
  'Netori',
  'Pet Play',
  'Prostitution',
  'Public Sex',
  'Rimjob',
  'Scat',
  'Scissoring',
  'Sex Toys',
  'Shimaidon',
  'Squirting',
  'Sumata',
  'Tentacles',
  'Threesome',
  'Virginity',
  'Vore',
  'Voyeur',
  'Zoophilia'
]

const BASE_GENRE_LIST = genreList.filter((g) => g !== 'Hentai')
const BASE_TAG_LIST = tagList.filter((t) => !HENTAI_TAGS.includes(t))

settings.subscribe((val) => {
  const showHentai = val?.adult === 'hentai'
  const nextGenres = showHentai ? [...BASE_GENRE_LIST.slice(0, 6), 'Hentai', ...BASE_GENRE_LIST.slice(6)] : BASE_GENRE_LIST
  genreList.splice(0, genreList.length, ...nextGenres)
  const nextTags = showHentai ? [...BASE_TAG_LIST, ...HENTAI_TAGS] : BASE_TAG_LIST
  tagList.splice(0, tagList.length, ...nextTags)
})

export async function playMedia (media) {
  const zeroEpisode = await hasZeroEpisode(media)
  let ep = zeroEpisode ? 0 : 1
  if (media.mediaListEntry) {
    const { status, progress } = media.mediaListEntry
    if (progress) {
      if (status === 'COMPLETED') {
        await setStatus('REPEATING', { episode: 0 }, media)
      } else {
        ep = Math.min(getMediaMaxEp(media, true) || (progress + (zeroEpisode ? 0 : 1)), progress + (zeroEpisode ? 0 : 1))
      }
    }
  }
  playAnime(media, ep)
  media = null
}

export function setStatus (status, other = {}, media) {
  const fuzzyDate = Helper.getFuzzyDate(media, status)
  const variables = {
    id: media.id,
    idMal: media.idMal,
    status,
    score: media.mediaListEntry?.score ? Helper.isAniAuth() ? (media.mediaListEntry?.score * 10) : media.mediaListEntry?.score : 0, // AniList score scale is out of 100, others use a scale of 10,
    repeat: media.mediaListEntry?.repeat || 0,
    ...fuzzyDate,
    ...other
  }
  return Helper.entry(media, variables)
}

// TODO: If data exists from ani.zip but we are lacking some important info, pull from kitsu and merge.
// A lookup that gave nothing is not kept, and a good one for half an hour: both stood for the whole session, so one failed
// lookup left a show without episode titles, pictures and air dates until restart, and a new episode's row never arrived
// (notFinal.js). getAniMappings below keeps its own stored answer, so asking again costs no request while that is fresh.
const episodeMetadataMap = agedAnswers({ maxAgeMs: 30 * 60_000 })
export async function getEpisodeMetadataForMedia (media) {
  return episodeMetadataMap.get(`${media?.id}`, async () => {
    //const aniMappings = (await getAniMappings(media?.id) || {})?.episodes
    //if (!aniMappings || !Object.keys(aniMappings).length) return kitsuToAniEpisodes(await episodesList.getKitsuEpisodes(media?.id))
    //else return aniMappings
    return (await getAniMappings(media?.id) || {})?.episodes
  })
}

// function kitsuToAniEpisodes(data) {
//   if (!data?.data) return {}
//   const episodes = {}
//   data.data.forEach((episode) => {
//     const attributes = episode.attributes
//     const episodeNumber = attributes.number
//     if (!episodeNumber) return
//     episodes[episodeNumber] = {
//       episode: episodeNumber.toString(),
//       seasonNumber: attributes.seasonNumber || 1,
//       episodeNumber: episodeNumber,
//       absoluteEpisodeNumber: episodeNumber,
//       title: {
//         en: attributes.canonicalTitle || attributes.titles?.en || null,
//         ja: attributes.titles?.ja || null,
//         "x-jat": attributes.titles?.["x-jat"] || attributes.titles?.ja_jp || null
//       },
//       airDate: attributes.airdate || null,
//       airdate: attributes.airdate || null,
//       length: attributes.length || null,
//       runtime: attributes.length || null,
//       overview: attributes.synopsis || attributes.description || null,
//       summary: attributes.description || attributes.synopsis || null,
//       image: attributes.thumbnail?.original || attributes.thumbnail?.large || null,
//       kitsuId: episode.id
//     }
//   })
//   return episodes
// }

/**
 * The episode's MyAnimeList row where the cache already holds its page (no request), or null.
 * @param {number} idMal
 * @param {number | string} episode
 */
export function cachedMalEpisode (idMal, episode) {
  const ep = Number(episode)
  if (!idMal || !Number.isInteger(ep) || ep < 1) return null
  try {
    return cache.peekEntry(caches.QUERY_EPISODES, `${idMal}:${Math.ceil(ep / 100)}:undefined`)?.data?.find?.((row) => row?.mal_id === ep) || null
  } catch {
    return null
  }
}

/**
 * The episode's display title (`episodeTitle`): ani.zip's row as AniList numbers the entry (TVmaze's title on it), AniList's
 * streaming episodes, then MyAnimeList's row where it is cached. Null when none names it.
 * @param {any} media
 * @param {number | string} episode
 * @returns {Promise<string | null>}
 */
export async function getEpisodeTitle (media, episode) {
  if (!media?.id || episode == null) return null
  let rows = null
  try {
    const mappings = await getAniMappings(media.id)
    const tvmaze = mappings ? await loadTvmazeEpisodeTitles(media.id, mappings) : null
    rows = aniListEpisodeRows(media, withTvmazeTitles(await getEpisodeMetadataForMedia(media), tvmaze))
  } catch {}
  return episodeTitle({ row: rows?.[episode], media, episode, mal: cachedMalEpisode(media.idMal, episode) })
}

/**
 * The date a dub episode with no new date was due: the delay's start, else its listed date (AnimeSchedule's empty date is 0001-01-01).
 * @param {any} entry the dub schedule's row @returns {Date | null}
 */
export function dueDateOf (entry) {
  for (const x of [entry?.delayedFrom, entry?.episodeDate]) {
    const t = x && !String(x).startsWith('0001-01-01') ? Date.parse(x) : NaN
    if (Number.isFinite(t)) return new Date(t)
  }
  return null
}

export function getAiringInfo(airingAt) {
  if (!airingAt) return null
  // No new date: the date it was due ("Episode 5 due Fri, Oct 30"), never a status such as "Suspended" (owner: dates, never a status).
  if (airingAt.delayedIndefinitely) return { time: airingAt.dueAt instanceof Date ? humanDay(airingAt.dueAt, { weekday: false }) : '', episode: airingAt.episode }
  const airingIn = (airingAt.time.getTime() - Date.now()) / 1000
  // "Episode 5 airs in 3d 5h 30m" (airingEpisode.js `airingLabel`), the day as the hover text (`date`).
  return { time: airingIn <= 0 ? `${countdown(airingIn)} ago` : countdown(airingIn), episode: airingLabel(airingAt.episode, airingIn), ...(airingIn > 0 ? { date: humanDay(airingAt.time, { relative: false, capital: true }) } : {}) }
}

/**
 * Round AniList air times to the nearest 5 minutes (:00, :05, :10, …).
 * @param {Date} date
 * @returns {Date | null}
 */
export function roundAiringDate (date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null
  const rounded = new Date(date.getTime())
  const minutes = rounded.getMinutes()
  const seconds = rounded.getSeconds()
  const ms = rounded.getMilliseconds()
  // Round to nearest 5 min; :02/:03 → :00/:05, etc.
  let nearest = Math.round((minutes + seconds / 60 + ms / 60000) / 5) * 5
  rounded.setSeconds(0, 0)
  if (nearest === 60) {
    rounded.setMinutes(0)
    rounded.setHours(rounded.getHours() + 1)
  } else {
    rounded.setMinutes(nearest)
  }
  return rounded
}

/** Short weekday for next air (e.g. "Fri"), local timezone. */
export function formatAiringWeekday (date) {
  const rounded = roundAiringDate(date)
  if (!rounded) return null
  return humanWeekday(rounded)
}

/** Local clock time for next air in 24h, minutes snapped to :00/:05 (e.g. "22:30"). */
export function formatAiringClock (date) {
  const rounded = roundAiringDate(date)
  if (!rounded) return null
  // The viewer's own clock (humanDate.js; owner 2026-11-13: the clock follows the Windows setting).
  return humanTime(rounded)
}

export function episode(media, variables) {
  const entry = variables?.hideSubs && animeSchedule.dubAiring.value?.find(entry => entry.media?.media?.id === media.id)
  const nodes = variables?.hideSubs ? entry?.media?.media?.airingSchedule?.nodes : media?.airingSchedule?.nodes

  if (!nodes || nodes.length === 0) return `Episode 1 {suffix}`
  if (entry?.delayedIndefinitely && nodes[0]) return dueDateOf(entry) ? `Episode ${nodes[0].episode} due` : `Episode ${nodes[0].episode}`
  if (nodes.length === 1) return `Episode ${nodes[0].episode} {suffix}`

  return nextEpisodeLabel({ nodes, nextAiringEpisode: media?.nextAiringEpisode, hideSubs: !!variables?.hideSubs })
}

export function airingAt(media, variables) {
  if (variables?.hideSubs) {
    const entry = animeSchedule.dubAiring.value.find((entry) => entry.media?.media?.id === media.id)
    // No airing time to count down to (time null; lists sort it last); `dueAt` is the date it was due, which the line shows.
    if (entry?.delayedIndefinitely) return { delayedIndefinitely: true, time: null, dueAt: dueDateOf(entry), episode: episode(media, variables) }
    const airingAt = nextAiring(entry?.media?.media?.airingSchedule?.nodes, variables)?.airingAt
    return airingAt ? { time: new Date(airingAt), episode: episode(media, variables) } : null
  }
  // AniList lists a show's air times oldest first and stops at 50, so a long runner has no future one among them: its next episode's own time is read then.
  const airingAt = nextAiring(media.airingSchedule?.nodes, variables)?.airingAt ?? nextAiring([media.nextAiringEpisode].filter(Boolean), variables)?.airingAt
  if (!airingAt) return null
  const raw = new Date(airingAt * 1000)
  return { time: roundAiringDate(raw) || raw, episode: episode(media, variables) }
}

export { nextAiring, lastAired }

export async function isSubbedProgress(media) {
  if (!media) return true
  if (media.status === 'NOT_YET_RELEASED') return false
  await Helper.getClient().userLists.value
  const progress = media.mediaListEntry?.progress ?? media.my_list_status?.num_episodes_watched ?? 0
  if (progress === 0) return false
  const dubbedEntry = (await feedOrNull(animeSchedule.dubAiringLists))?.find(entry => entry?.media?.media?.id === media.id || entry?.media?.media?.idMal === media.idMal)
  const dubbedEpisodes = dubbedEntry?.media?.media?.airingSchedule?.nodes
  if (!dubbedEpisodes?.length) {
    const airedEntries = (await feedOrNull(animeSchedule.dubAiredLists))?.filter(entry => entry.id === media.id || entry.idMal === media.idMal)
    if (!airedEntries?.length) return true
    const airedNumbers = airedEntries.map(entry => entry.episode?.aired ?? 0)
    const hasZeroEpisode = airedNumbers.includes(0)
    const maxAired = Math.max(...airedNumbers)
    return progress > (hasZeroEpisode ? maxAired + 1 : maxAired)
  }
  const last = dubbedEpisodes[dubbedEpisodes.length > 1 ? dubbedEpisodes.length - 1 : 0]
  return (progress - (dubbedEntry?.media?.media?.zeroEpisode ? 1 : 0)) > (last?.episode - ((new Date(last?.airingAt) <= new Date()) ? 0 : 1))
}

const concurrentRequests = new Map()
export async function getKitsuMappings(anilistID) {
  if (!anilistID) return
  const cachedEntry = cache.cachedEntry(caches.QUERY_MAPPINGS, `kitsu-${anilistID}`, status.value === 'offline')
  if (cachedEntry) return cachedEntry
  else if (status.value === 'offline') return
  if (concurrentRequests.has(`kitsu-${anilistID}`)) return concurrentRequests.get(`kitsu-${anilistID}`)
  const requestPromise = (async () => {
    try {
      let res = {}
      try {
        res = await fetch(`https://kitsu.app/api/edge/mappings?filter[externalSite]=anilist/anime&filter[externalId]=${anilistID}&include=item`)
      } catch (e) {
        if (!res || res.status !== 404) throw e
      }
      if (!res.ok && (res.status === 429 || (res.status >= 500 && res.status <= 504))) {
        throw res
      }
      let json = null
      try {
        json = await res.json()
      } catch (error) {
        if (res.ok) checkError(error, 'kitsu')
      }
      if (!res.ok) {
        if (json) {
          for (const error of json?.errors || []) {
            checkError(error, 'kitsu')
          }
        } else {
          checkError(res, 'kitsu')
        }
      }
      // An answer that is not the site's page (nor its own "not known") is not stored as the show's data (notFinal.js).
      if (!storableAnswer(res, json)) return cache.cachedEntry(caches.QUERY_MAPPINGS, `kitsu-${anilistID}`, true) || json
      const date = new Date()
      const media = cache.getMedia(anilistID)
      const cacheDuration = media?.status === 'FINISHED' && media?.endDate && (date.getFullYear() - media.endDate.year) * 12 + (date.getMonth() + 1 - media.endDate.month) > 12 ? getRandomInt(24, 48) * 60 * 60 * 1_000 : getRandomInt(30, 60) * 60 * 1_000
      return cache.cacheEntry(caches.QUERY_MAPPINGS, `kitsu-${anilistID}`, {}, json, date.getTime() + cacheDuration) // caches currently airing series for 30 to 60 minutes, or 24 to 48 hours for series that finished at least a year ago (its highly unlikely the mappings will change drastically at that point).
    } catch (e) {
      const cachedEntry = cache.cachedEntry(caches.QUERY_MAPPINGS, `kitsu-${anilistID}`, true)
      if (cachedEntry) {
        debug(`Failed to request Kitsu Mappings for ${anilistID}, this is likely due to an outage... falling back to cached data.`)
        return cachedEntry
      }
      else throw e
    }
  })().finally(() => {
    concurrentRequests.delete(`kitsu-${anilistID}`)
  })
  concurrentRequests.set(`kitsu-${anilistID}`, requestPromise)
  return requestPromise
}

let aniRateLimitPromise = null
/** @type {Map<string|number, number>} cooldown until timestamp after hard failures (TLS / fetch) */
const aniFailUntil = new Map()
const ANI_FAIL_COOLDOWN_MS = 5 * 60 * 1000
const ANI_FAIL_MAX = 500
const aniLimiter = new Bottleneck({
  reservoir: 200,
  reservoirRefreshAmount: 200,
  reservoirRefreshInterval: 30_000,
  maxConcurrent: 20,
  minTime: 10
})
aniLimiter.on('failed', async (error, jobInfo) => {
  if (status.value === 'offline') throw new Error('Failed making request to api.ani.zip, network is offline... not retrying')
  // Certificate / ECH failures will never heal by hammering — stop retrying
  const msg = String(error?.message || error?.statusText || error || '')
  if (/ERR_CERT|ERR_SSL|ERR_ECH|certificate|CERT_AUTHORITY_INVALID|CERT_COMMON_NAME_INVALID/i.test(msg)) {
    throw new Error(`api.ani.zip TLS error: ${msg}`)
  }
  const hasStored = Boolean(jobInfo?.args?.[0]?.hasStored)
  // Always record global 429 hold even when a caller has a stored copy to fall back to immediately.
  if (error?.status === 429) {
    const after = Number(error?.headers?.get?.('retry-after'))
    const time = ((Number.isFinite(after) && after > 0 ? Math.min(after, 300) : 10) + 1) * 1_000
    if (!aniRateLimitPromise) aniRateLimitPromise = sleep(time).then(() => { aniRateLimitPromise = null })
    if (hasStored) throw error
    const retryCount = jobInfo?.retryCount ?? 0
    if (retryCount >= 3) throw error
    return time
  }
  // If a stored copy exists, return immediately so callers never stall on retry backoffs.
  if (hasStored) throw error
  // Cap transient network retries so we don't spam generate_204 + mappings forever
  const retryCount = jobInfo?.retryCount ?? 0
  if (retryCount >= 3) throw error
  if (error?.status >= 500 && error?.status <= 504) return 1_000 * (retryCount + 1)
  return 2_000 * (retryCount + 1)
})

const stripNotFound = (val) => (val?._notFound ? null : val)

export async function getAniMappings(rawOpts) {
  const normalized = (typeof rawOpts === 'number' || typeof rawOpts === 'string') ? { id: rawOpts } : rawOpts
  const corrections = correctAniMappings(normalized)
  const opts = corrections.options
  if (!opts?.id && !opts?.idMal) return
  const cacheKey = opts.id ? `ani-${opts.id}` : `mal-${opts.idMal}`
  const cachedEntry = cache.cachedEntry(caches.QUERY_MAPPINGS, cacheKey, status.value === 'offline')
  if (cachedEntry) {
    return corrections.apply(stripNotFound(await cachedEntry))
  }
  else if (status.value === 'offline') return
  const hasStored = !!cache.peekEntry(caches.QUERY_MAPPINGS, cacheKey)
  const failUntil = aniFailUntil.get(cacheKey) || 0
  if (failUntil > Date.now() || (aniRateLimitPromise && hasStored)) {
    debug(`Skipping api.ani.zip for ${cacheKey} — ${failUntil > Date.now() ? 'in failure cooldown' : 'holding back with stored copy'}`)
    const stale = await cache.cachedEntry(caches.QUERY_MAPPINGS, cacheKey, true)
    return corrections.apply(stripNotFound(stale))
  }
  if (concurrentRequests.has(cacheKey)) {
    return corrections.apply(stripNotFound(await concurrentRequests.get(cacheKey)))
  }
  const requestPromise = aniLimiter.wrap(async (_meta) => {
    if (aniRateLimitPromise && _meta?.hasStored) throw Object.assign(new Error('api.ani.zip is holding back; using stored answer'), { held: true })
    await aniRateLimitPromise
    const fallbackMalId = opts.idMal || (opts.id ? cache.getMedia(opts.id)?.idMal : null)
    let res = await fetch(`https://api.ani.zip/v1/episodes?${opts.id ? `anilist_id=${opts.id}` : `mal_id=${opts.idMal}`}`, { signal: AbortSignal.timeout(10_000) })
    if (res?.status === 404 && opts.id && fallbackMalId) {
      res = await fetch(`https://api.ani.zip/v1/episodes?mal_id=${fallbackMalId}`, { signal: AbortSignal.timeout(10_000) })
    }
    if (!res.ok && (res.status === 429 || (res.status >= 500 && res.status <= 504))) {
      throw res
    }
    let json = null
    try {
      json = await res.json()
    } catch (error) {
      if (res.ok) checkError(error, 'ani')
    }
    if (!res.ok) {
      if (json) {
        for (const error of json?.errors || []) {
          checkError(error, 'ani')
        }
      } else {
        checkError(res, 'ani')
      }
    }
    // An answer that is not the site's page (nor its own "not known") is not stored as the show's data (notFinal.js).
    if (!storableAnswer(res, json)) {
      const stale = await cache.cachedEntry(caches.QUERY_MAPPINGS, cacheKey, true)
      return stripNotFound(stale) || (typeof json === 'object' ? json : null)
    }
    aniFailUntil.delete(cacheKey)
    const date = new Date()
    const media = opts.id && cache.getMedia(opts.id)
    const isNotFound = res?.status === 404 || !json || typeof json !== 'object'
    const cacheDuration = isNotFound
      ? getRandomInt(2, 6) * 60 * 60 * 1_000
      : (media?.status === 'FINISHED' && media?.endDate && (date.getFullYear() - media.endDate.year) * 12 + (date.getMonth() + 1 - media.endDate.month) >= 12 ? getRandomInt(24, 72) * 60 * 60 * 1_000 : getRandomInt(2, 6) * 60 * 60 * 1_000)
    // api.ani.zip returns HTTP 404 with JSON string `"Not Found"`, so normalize 404/non-object bodies to `_notFound`.
    const toCache = isNotFound ? { _notFound: true } : json
    return cache.cacheEntry(caches.QUERY_MAPPINGS, cacheKey, { mappings: true }, toCache, date.getTime() + cacheDuration).then(stripNotFound) // caches currently airing series (and 404 misses) for 2 to 6 hours, or 24 to 72 hours for series that finished at least a year ago.
  })({ hasStored }).catch(async (e) => {
    const msg = String(e?.message || e?.statusText || e || '')
    if (!e?.held && e?.status !== 429 && (!e?.status || e?.status >= 500 || /failed to fetch|ERR_CERT|ERR_SSL|ERR_ECH|certificate/i.test(msg))) {
      aniFailUntil.delete(cacheKey)
      aniFailUntil.set(cacheKey, Date.now() + ANI_FAIL_COOLDOWN_MS)
      if (aniFailUntil.size > ANI_FAIL_MAX) aniFailUntil.delete(aniFailUntil.keys().next().value)
    }
    const cachedEntry = cache.cachedEntry(caches.QUERY_MAPPINGS, cacheKey, true)
    if (cachedEntry) {
      debug(`Failed to request Ani mappings for ${opts.id || opts.idMal}, this is likely due to an outage... falling back to cached data.`)
      return stripNotFound(await cachedEntry)
    }
    debug(`Failed to request Ani mappings for ${opts.id || opts.idMal}: ${msg}`)
    return undefined
  })
  concurrentRequests.set(cacheKey, requestPromise)
  requestPromise.finally(() => {
    if (concurrentRequests.get(cacheKey) === requestPromise) concurrentRequests.delete(cacheKey)
  }).catch(() => {})
  return corrections.apply(stripNotFound(await requestPromise))
}

function correctAniMappings (opts) {
  const id = Number(opts?.id)
  return {
    options: id === 210482 ? { ...opts, id: 190327 } : opts,
    apply (mappings) {
      const steelBallRun = id === 190327 || id === 210482
      if (!steelBallRun || !mappings?.episodes) return mappings

      // AniList splits Steel Ball Run after episode 1
      const episodes = Object.fromEntries(Object.entries(mappings.episodes)
        .filter(([key]) => id === 190327 ? key === '1' : Number.isInteger(Number(key)) && Number(key) > 1)
        .map(([key, episode]) => {
          const number = id === 190327 ? key : String(Number(key) - 1)
          return [number, { ...episode, episode: number }]
        }))
      return { ...mappings, episodes, episodeCount: Object.keys(episodes).length, specialCount: 0 }
    }
  }
}

function checkError(error, type) {
  if (!error || error.status === 404 || error.status === 521) { // api is likely down, we don't need to spam the user with toasts.
    debug(`Error (API Down): ${error.status || 429} - ${error.message || codes[error.status || 429]}`)
    return
  }
  printError('Search Failed', `Failed to fetch the ${type} anime mappings!`, error)
}