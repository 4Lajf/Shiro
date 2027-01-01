import assert from 'node:assert/strict'
import { parseAnimeSiteLink, resolveAnimeSiteLink } from './animeLink.js'

// Bare numbers & normal titles must NOT be treated as links
for (const plain of ['', '86', '91 Days', 'Frieren', 'Steins;Gate 0', 'Mob Psycho 100']) {
  assert.equal(parseAnimeSiteLink(plain), null, `plain text must not match: ${plain}`)
}

// Direct AniList & shorthands
assert.deepEqual(parseAnimeSiteLink('https://anilist.co/anime/154587/Sousou-no-Frieren/'), {
  site: 'anilist', label: 'AniList', id: '154587', anizipParam: 'anilist_id', anilistId: 154587, episode: null
})
assert.equal(parseAnimeSiteLink('#154587')?.anilistId, 154587)
assert.equal(parseAnimeSiteLink('anilist:154587/8')?.episode, 8)
assert.equal(parseAnimeSiteLink('http://localhost/#/154587/4')?.episode, 4)

// MyAnimeList (with and without episode)
const mal = parseAnimeSiteLink('https://myanimelist.net/anime/52991/Sousou_no_Frieren/episode/8')
assert.equal(mal?.site, 'mal')
assert.equal(mal?.id, '52991')
assert.equal(mal?.anizipParam, 'mal_id')
assert.equal(mal?.episode, 8)
assert.equal(parseAnimeSiteLink('mal:52991')?.id, '52991')

// AniDB (all 3 URL shapes)
assert.equal(parseAnimeSiteLink('https://anidb.net/anime/17617')?.anizipParam, 'anidb_id')
assert.equal(parseAnimeSiteLink('https://anidb.net/a17617')?.id, '17617')
assert.equal(parseAnimeSiteLink('https://anidb.net/perl-bin/animedb.pl?show=anime&aid=17617')?.id, '17617')
assert.equal(parseAnimeSiteLink('anidb:17617')?.id, '17617')

// Kitsu (numeric + slug)
const kitsuNum = parseAnimeSiteLink('https://kitsu.app/anime/46474')
assert.equal(kitsuNum?.anizipParam, 'kitsu_id')
assert.equal(kitsuNum?.id, '46474')
const kitsuSlug = parseAnimeSiteLink('https://kitsu.io/anime/sousou-no-frieren/episodes/3')
assert.equal(kitsuSlug?.slug, 'sousou-no-frieren')
assert.equal(kitsuSlug?.fallbackQuery, 'sousou no frieren')
assert.equal(kitsuSlug?.episode, 3)

// A "%" that starts no code is part of the address, not an error
for (const link of ['https://kitsu.app/anime/100%', 'https://www.anime-planet.com/anime/100%', 'https://thetvdb.com/series/100%', 'https://notify.moe/anime/100%']) assert.equal(parseAnimeSiteLink(link)?.id, '100%', link)
assert.equal(parseAnimeSiteLink('https://kitsu.app/anime/a%20b')?.slug, 'a b')

// Anime-Planet, LiveChart, AniSearch, TVDB, TMDB, IMDb, Notify.moe
assert.equal(parseAnimeSiteLink('https://www.anime-planet.com/anime/frieren-beyond-journeys-end')?.anizipParam, 'animeplanet_id')
assert.equal(parseAnimeSiteLink('https://www.livechart.me/anime/11428')?.id, '11428')
assert.equal(parseAnimeSiteLink('https://www.anisearch.com/anime/17700,frieren')?.id, '17700')
assert.equal(parseAnimeSiteLink('https://thetvdb.com/series/424536')?.id, '424536')
assert.equal(parseAnimeSiteLink('https://thetvdb.com/?tab=series&id=424536')?.id, '424536')
assert.equal(parseAnimeSiteLink('https://thetvdb.com/?tab=episode&seriesid=424536&id=77')?.id, '424536', 'an episode\'s number is no show\'s')
assert.equal(parseAnimeSiteLink('https://myanimelist.net/anime.php?id=52991')?.id, '52991')
assert.equal(parseAnimeSiteLink('https://myanimelist.net/manga.php?id=2'), null, 'a manga\'s number is no anime\'s')
const tvdbSlug = parseAnimeSiteLink('https://thetvdb.com/series/frieren-beyond-journeys-end')
assert.equal(tvdbSlug?.site, 'tvdb')
assert.equal(tvdbSlug?.slug, 'frieren-beyond-journeys-end')
assert.equal(tvdbSlug?.fallbackQuery, 'frieren beyond journeys end')
assert.equal(parseAnimeSiteLink('https://thetvdb.com/movies/suzume')?.fallbackQuery, 'suzume')
assert.equal(parseAnimeSiteLink('https://www.themoviedb.org/tv/209867-frieren')?.id, '209867')
assert.equal(parseAnimeSiteLink('https://www.imdb.com/title/tt22248376/')?.id, 'tt22248376')
assert.equal(parseAnimeSiteLink('https://notify.moe/anime/abcXYZ')?.id, 'abcXYZ')

// Resolution via mocked ani.zip + fallbacks
const mockFetch = async (url) => {
  if (url.includes('mal_id=52991')) return new Response(JSON.stringify({ mappings: { anilist_id: 154587, mal_id: 52991 } }), { status: 200 })
  if (url.includes('anidb_id=17617')) return new Response(JSON.stringify({ mappings: { anilist_id: 154587 } }), { status: 200 })
  if (url.includes('filter[slug]=sousou-no-frieren')) return new Response(JSON.stringify({ data: [{ id: '46474' }] }), { status: 200 })
  if (url.includes('kitsu_id=46474')) return new Response(JSON.stringify({ mappings: { anilist_id: 154587, kitsu_id: 46474 } }), { status: 200 })
  return new Response('{}', { status: 404 })
}

const rMal = await resolveAnimeSiteLink('https://myanimelist.net/anime/52991/Sousou_no_Frieren/episode/8', { fetchImpl: mockFetch })
assert.equal(rMal?.anilistId, 154587)
assert.equal(rMal?.episode, 8)
assert.equal(rMal?.matched, true)

const rAnidb = await resolveAnimeSiteLink('https://anidb.net/a17617', { fetchImpl: mockFetch })
assert.equal(rAnidb?.anilistId, 154587)

const rKitsu = await resolveAnimeSiteLink('https://kitsu.app/anime/sousou-no-frieren', { fetchImpl: mockFetch })
assert.equal(rKitsu?.anilistId, 154587)

// MAL GraphQL fallback when ani.zip 404s
const rMalFallback = await resolveAnimeSiteLink('https://myanimelist.net/anime/999999', {
  fetchImpl: mockFetch,
  resolveMalToAnilist: async (id) => (id === 999999 ? 200001 : null)
})
assert.equal(rMalFallback?.anilistId, 200001)

// Kitsu & TVDB slug title fallback
const rKitsuFallback = await resolveAnimeSiteLink('https://kitsu.app/anime/some-brand-new-show', {
  fetchImpl: async () => { throw new Error('CORS') },
  searchByTitle: async (q) => (q === 'some brand new show' ? 200002 : null)
})
assert.equal(rKitsuFallback?.anilistId, 200002)

const rTvdbSlug = await resolveAnimeSiteLink('https://thetvdb.com/series/frieren-beyond-journeys-end', {
  fetchImpl: mockFetch,
  searchByTitle: async (q) => (q === 'frieren beyond journeys end' ? 154587 : null)
})
assert.equal(rTvdbSlug?.anilistId, 154587)

// A site that never answers ends, and the same link is then asked for anew
const silent = () => new Promise(() => {})
assert.equal((await resolveAnimeSiteLink('https://anidb.net/a555', { fetchImpl: silent, timeoutMs: 20 }))?.anilistId, null)
assert.equal((await resolveAnimeSiteLink('https://anidb.net/a555', { fetchImpl: async () => new Response(JSON.stringify({ mappings: { anilist_id: 555 } })) }))?.anilistId, 555)

// A picture's search says why it brought nothing: only trace.moe's own "no match" blames the picture
const { searchByImage, imageSearchFailed, NO_MATCH } = await import('./imageSearch.js')
const wordsFor = (fetchImpl) => searchByImage('https://example.com/a.png', { fetchImpl, limitMs: 20 }).then(() => 'found', imageSearchFailed)
assert.equal(await wordsFor(async () => new Response(JSON.stringify({ result: [{ anilist: 1 }] }))), 'found')
assert.equal(await wordsFor(async () => new Response(JSON.stringify({ result: [] }))), NO_MATCH)
assert.equal(await wordsFor(async () => new Response('{}', { status: 400 })), NO_MATCH)
const busy = await wordsFor(async () => new Response('{"error":"Too many requests"}', { status: 429 }))
assert.match(busy, /busy/)
const unreached = await wordsFor(silent)
assert.match(unreached, /could not be reached/)
assert.equal(await wordsFor(async () => ({ message: 'failed to fetch: client is offline' })), unreached)
assert.equal(await wordsFor(async () => { throw new TypeError('Failed to fetch') }), unreached)

console.log('animeLink selftest: ok')
