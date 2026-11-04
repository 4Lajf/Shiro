/**
 * Checks that the backup metadata sources normalise into the AniList `Media` shape the app
 * expects, using trimmed real responses.
 *   node common/modules/providers/fallback/normalize.selftest.mjs
 */
import assert from 'node:assert/strict'
import { fromKitsu, fromJikan, applyAniZip, mergeMedia, FALLBACK_SOURCE_KEY } from './normalize.js'

// --- Kitsu (trimmed https://kitsu.app/api/edge/anime?filter[text]=frieren&include=mappings,categories) ---

const kitsuNode = {
  id: '46474',
  attributes: {
    titles: { en: 'Frieren: Beyond Journey’s End', en_jp: 'Sousou no Frieren', ja_jp: '葬送のフリーレン', it_it: 'Frieren: Oltre la Fine del Viaggio' },
    canonicalTitle: 'Sousou no Frieren',
    abbreviatedTitles: ['Frieren at the Funeral'],
    synopsis: 'After the party of heroes defeated the Demon King, they restored peace to the land.',
    averageRating: '88.8',
    ratingFrequencies: { 2: '196', 20: '5284', 18: '1501' },
    userCount: 20758,
    startDate: '2023-09-29',
    endDate: '2024-03-22',
    ageRating: 'PG',
    subtype: 'TV',
    status: 'finished',
    posterImage: { original: 'https://media.kitsu.app/poster.jpg', small: 'https://media.kitsu.app/poster-small.jpeg' },
    coverImage: { original: 'https://media.kitsu.app/cover.jpg' },
    episodeCount: 28,
    episodeLength: 24,
    youtubeVideoId: 'qgQunxD0qCk'
  }
}

const kitsu = fromKitsu(kitsuNode, { anilistId: 154587, malId: 52991, categories: ['Fantasy', 'Elf', 'Adventure'] })

assert.equal(kitsu.id, 154587, 'app id space stays AniList')
assert.equal(kitsu.idMal, 52991)
assert.equal(kitsu.title.romaji, 'Sousou no Frieren')
assert.equal(kitsu.title.english, 'Frieren: Beyond Journey’s End')
assert.equal(kitsu.title.native, '葬送のフリーレン')
assert.equal(kitsu.title.userPreferred, 'Sousou no Frieren')
assert.deepEqual(kitsu.startDate, { year: 2023, month: 9, day: 29 })
assert.deepEqual(kitsu.endDate, { year: 2024, month: 3, day: 22 })
assert.equal(kitsu.season, 'FALL', 'a late-September premiere is a fall show, as AniList labels it')
assert.equal(kitsu.seasonYear, 2023)
assert.equal(kitsu.format, 'TV')
assert.equal(kitsu.status, 'FINISHED')
assert.equal(kitsu.episodes, 28)
assert.equal(kitsu.duration, 24)
assert.equal(kitsu.averageScore, 89, 'Kitsu is already on AniList\'s 0-100 scale')
assert.equal(kitsu.popularity, 20758)
assert.equal(kitsu.isAdult, false)
assert.deepEqual(kitsu.genres, ['Fantasy', 'Adventure'], 'known AniList genres only')
assert.deepEqual(kitsu.tags.map(tag => tag.name), ['Elf'], 'everything else becomes a tag')
assert.equal(kitsu.coverImage.extraLarge, 'https://media.kitsu.app/poster.jpg')
assert.equal(kitsu.bannerImage, 'https://media.kitsu.app/cover.jpg')
assert.deepEqual(kitsu.trailer, { id: 'qgQunxD0qCk', site: 'youtube' })
assert.ok(kitsu.synonyms.includes('Frieren at the Funeral'))
assert.ok(!kitsu.synonyms.includes('Sousou no Frieren'), 'primary titles are not repeated as synonyms')
assert.equal(kitsu[FALLBACK_SOURCE_KEY], 'kitsu')
// Every field the UI dereferences must exist, even when a source has nothing to say.
assert.deepEqual(kitsu.relations, { edges: [] })
assert.deepEqual(kitsu.airingSchedule, { nodes: [] })
assert.equal(kitsu.type, 'ANIME')
assert.equal(kitsu.countryOfOrigin, 'JP')
assert.ok(kitsu.stats.scoreDistribution.every(({ score }) => score >= 10 && score <= 100 && score % 10 === 0), 'half-star buckets fold onto AniList\'s 10-point histogram')

assert.equal(fromKitsu(kitsuNode, {}), null, 'no AniList id means the record is unusable')

// Season boundaries: mid-quarter dates stay put, the last week rolls into the next season.
const seasonOfDate = (startDate) => { const media = fromKitsu({ ...kitsuNode, attributes: { ...kitsuNode.attributes, startDate } }, { anilistId: 1 }); return `${media.season} ${media.seasonYear}` }
assert.equal(seasonOfDate('2023-01-08'), 'WINTER 2023')
assert.equal(seasonOfDate('2023-04-05'), 'SPRING 2023')
assert.equal(seasonOfDate('2023-07-01'), 'SUMMER 2023')
assert.equal(seasonOfDate('2023-09-10'), 'SUMMER 2023', 'early September is still summer')
assert.equal(seasonOfDate('2023-10-06'), 'FALL 2023')
assert.equal(seasonOfDate('2023-12-28'), 'WINTER 2024', 'a late-December premiere rolls into the next year')

// TV under 20 minutes is TV_SHORT on AniList.
assert.equal(fromKitsu({ ...kitsuNode, attributes: { ...kitsuNode.attributes, episodeLength: 12 } }, { anilistId: 1 }).format, 'TV_SHORT')
assert.equal(fromKitsu({ ...kitsuNode, attributes: { ...kitsuNode.attributes, subtype: 'movie' } }, { anilistId: 1 }).format, 'MOVIE')
assert.equal(fromKitsu({ ...kitsuNode, attributes: { ...kitsuNode.attributes, status: 'current' } }, { anilistId: 1 }).status, 'RELEASING')
assert.equal(fromKitsu({ ...kitsuNode, attributes: { ...kitsuNode.attributes, status: 'upcoming' } }, { anilistId: 1 }).status, 'NOT_YET_RELEASED')
assert.equal(fromKitsu({ ...kitsuNode, attributes: { ...kitsuNode.attributes, ageRating: 'R18' } }, { anilistId: 1 }).isAdult, true)

// --- Jikan (trimmed https://api.jikan.moe/v4/anime/52991/full) ---

const jikan = fromJikan({
  mal_id: 52991,
  title: 'Sousou no Frieren',
  title_english: 'Frieren: Beyond Journey\'s End',
  title_japanese: '葬送のフリーレン',
  title_synonyms: ['Frieren at the Funeral'],
  type: 'TV',
  source: 'Manga',
  episodes: 28,
  status: 'Finished Airing',
  aired: { from: '2023-09-29T00:00:00+00:00', to: '2024-03-22T00:00:00+00:00' },
  duration: '24 min per ep',
  rating: 'PG-13 - Teens 13 or older',
  score: 9.26,
  scored_by: 912130,
  members: 1479110,
  season: 'fall',
  year: 2023,
  synopsis: 'During their decade-long quest to defeat the Demon King...',
  images: { jpg: { large_image_url: 'https://cdn.myanimelist.net/l.jpg', image_url: 'https://cdn.myanimelist.net/m.jpg' } },
  trailer: { youtube_id: 'ZEkwCGJ3o7M' },
  studios: [{ name: 'Madhouse' }],
  genres: [{ name: 'Adventure' }, { name: 'Drama' }, { name: 'Fantasy' }],
  themes: [{ name: 'Adult Cast' }],
  demographics: [{ name: 'Shounen' }]
}, { anilistId: 154587 })

assert.equal(jikan.id, 154587)
assert.equal(jikan.idMal, 52991)
assert.equal(jikan.format, 'TV')
assert.equal(jikan.status, 'FINISHED')
assert.equal(jikan.duration, 24, 'minutes parsed out of "24 min per ep"')
assert.equal(jikan.averageScore, 93, 'MAL\'s 0-10 scaled to AniList\'s 0-100')
assert.equal(jikan.popularity, 1479110)
assert.equal(jikan.source, 'MANGA')
assert.equal(jikan.season, 'FALL', 'MAL states the season itself')
assert.equal(jikan.seasonYear, 2023)
assert.equal(jikan.isAdult, false)
assert.deepEqual(jikan.genres, ['Adventure', 'Drama', 'Fantasy'])
assert.deepEqual(jikan.tags.map(tag => tag.name), ['Adult Cast', 'Shounen'])
assert.deepEqual(jikan.studios.nodes, [{ name: 'Madhouse' }])
assert.equal(jikan[FALLBACK_SOURCE_KEY], 'jikan')
assert.equal(fromJikan({ mal_id: 1 }, {}), null)
assert.equal(fromJikan({ mal_id: 1, type: 'TV', duration: '4 min per ep' }, { anilistId: 1 }).format, 'TV_SHORT')
assert.equal(fromJikan({ mal_id: 1, rating: 'Rx - Hentai' }, { anilistId: 1 }).isAdult, true)
assert.equal(fromJikan({ mal_id: 1, status: 'Currently Airing' }, { anilistId: 1 }).status, 'RELEASING')

// --- ani.zip enrichment ---

const hour = 60 * 60 * 1_000
const airing = applyAniZip(fromKitsu({ ...kitsuNode, attributes: { ...kitsuNode.attributes, status: 'current', coverImage: null } }, { anilistId: 1 }), {
  mappings: { mal_id: 52991 },
  images: [{ coverType: 'Fanart', url: 'https://artworks.thetvdb.com/fanart.jpg' }, { coverType: 'Banner', url: 'https://artworks.thetvdb.com/banner.jpg' }],
  episodes: {
    1: { episodeNumber: 1, airDate: new Date(Date.now() - 2 * hour).toISOString(), title: { en: 'The Journey\'s End' }, image: 'https://artworks.thetvdb.com/ep1.jpg' },
    2: { episodeNumber: 2, airDate: new Date(Date.now() + 2 * hour).toISOString() }
  }
})

assert.equal(airing.bannerImage, 'https://artworks.thetvdb.com/fanart.jpg', 'ani.zip fills artwork the primary source lacked')
assert.equal(airing.idMal, 52991)
assert.deepEqual(airing.airingSchedule.nodes.map(node => node.episode), [1, 2])
assert.equal(airing.nextAiringEpisode.episode, 2, 'next unaired episode drives the countdown')
assert.ok(airing.nextAiringEpisode.timeUntilAiring > 0)
// The thumbnail is kept; ani.zip's title is never shown nor passed off as AniList's (coordinator ruling 2026-11-04).
assert.deepEqual(airing.streamingEpisodes, [{ title: 'Episode 1 - ', thumbnail: 'https://artworks.thetvdb.com/ep1.jpg' }])
{
  const { streamingEpisodeTitle } = await import('../../anime/episodeTitle.js')
  assert.equal(streamingEpisodeTitle(airing, 1), null, 'no title reaches the episode title')
  assert.ok(/Episode (\d+) - (.*)/.test(airing.streamingEpisodes[0].title), 'EpisodeList still finds the thumbnail')
  // What a surface renders for any episode of the outage media never ends in a dangling separator (coordinator 2026-11-04).
  const { episodeTitle, usableEpisodeTitle } = await import('../../anime/episodeTitle.js')
  for (const episode of [0, 1, 2, 3]) {
    const shown = episodeTitle({ media: airing, episode })
    assert.ok(shown === null || !/\s[-–:|]\s*$/.test(shown), `episode ${episode}: ${shown}`)
  }
  assert.equal(usableEpisodeTitle('Episode 3 - '), null)
  assert.equal(usableEpisodeTitle('The Journey - '), 'The Journey')
  assert.equal(usableEpisodeTitle(' - '), null)
  assert.equal(usableEpisodeTitle('Re:Zero'), 'Re:Zero', 'a separator inside a title stays')
}

// A finished show must never claim a next episode, or getMediaMaxEp over-counts.
const finished = applyAniZip(fromKitsu(kitsuNode, { anilistId: 1 }), { episodes: { 1: { episodeNumber: 1, airDate: new Date(Date.now() + hour).toISOString() } } })
assert.equal(finished.status, 'FINISHED')
assert.equal(finished.nextAiringEpisode, undefined)

// --- merging with what's already cached ---

const cachedFromAnilist = {
  id: 154587,
  idMal: 52991,
  title: { romaji: 'Sousou no Frieren', english: null, native: null, userPreferred: 'Sousou no Frieren' },
  description: 'The real AniList description.',
  bannerImage: null,
  genres: ['Adventure'],
  relations: { edges: [{ relationType: 'SEQUEL', node: { id: 182255 } }] },
  mediaListEntry: { id: 9, progress: 12, status: 'CURRENT' },
  isFavourite: true,
  coverImage: { extraLarge: 'https://anilist.co/cover.jpg', medium: null, color: '#e4a15d' }
}

const merged = mergeMedia(cachedFromAnilist, kitsu)
assert.deepEqual(merged.mediaListEntry, cachedFromAnilist.mediaListEntry, 'watch progress survives the outage untouched')
assert.equal(merged.isFavourite, true)
assert.equal(merged.description, 'The real AniList description.', 'AniList data outranks the backup')
assert.deepEqual(merged.genres, ['Adventure'])
assert.deepEqual(merged.relations.edges.length, 1, 'relation edges are kept — no backup source has them')
assert.equal(merged.bannerImage, kitsu.bannerImage, 'gaps in the cached entry get filled')
assert.equal(merged.title.english, kitsu.title.english, 'per-field, not all-or-nothing')
assert.equal(merged.coverImage.color, '#e4a15d', 'AniList-only fields survive')
assert.equal(merged.coverImage.extraLarge, 'https://anilist.co/cover.jpg')
assert.equal(merged[FALLBACK_SOURCE_KEY], undefined, 'a real AniList entry is never relabelled as backup data')

// A cached entry that is itself backup data must not outrank a fresh fetch.
const refreshed = mergeMedia({ ...kitsu, episodes: 12, mediaListEntry: { progress: 3 } }, { ...kitsu, episodes: 28 })
assert.equal(refreshed.episodes, 28, 'fresh backup data replaces stale backup data')
assert.deepEqual(refreshed.mediaListEntry, { progress: 3 }, 'user state still comes from the cache')
assert.equal(refreshed[FALLBACK_SOURCE_KEY], 'kitsu')

assert.equal(mergeMedia(undefined, kitsu), kitsu)
assert.equal(mergeMedia(cachedFromAnilist, undefined), cachedFromAnilist)

// Normalised media carry no `undefined` keys — mediaCache persists on a deep-equal miss, and
// `{ mediaListEntry: undefined }` vs `{}` would rewrite the same record on every refetch.
const hasUndefinedKey = (value) => Array.isArray(value)
  ? value.some(hasUndefinedKey)
  : !!value && typeof value === 'object' && Object.values(value).some(entry => entry === undefined || hasUndefinedKey(entry))
for (const [label, media] of [['kitsu', kitsu], ['jikan', jikan], ['merged', merged], ['refreshed', refreshed]]) {
  assert.equal(hasUndefinedKey(media), false, `${label} media carries an undefined key`)
}
assert.equal(kitsu.nextAiringEpisode, undefined, 'a pruned key still reads as undefined')

console.log('normalize.selftest.mjs: all assertions passed')
