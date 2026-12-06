/**
 * Unit test for the first-party TMDB artwork Worker (`artwork-worker/src/index.js`):
 * verifies parameter parsing, Bearer/v3 auth formatting, Fribb lookup + 404 tv/movie retry,
 * seasonal title search fallback, edge caching, and /health.
 *
 * Run: node --experimental-default-type=module artwork-worker/artwork.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  parseLookupParams,
  parseFribbTmdbRef,
  buildTmdbRequest,
  formatTmdbImages,
  pickSearchMatch,
  handleRequest
} from './src/index.js'

// 0. Fribb themoviedb_id parsing (tv object, movie array, legacy bare number)
{
  assert.deepEqual(parseFribbTmdbRef({ type: 'TV', themoviedb_id: { tv: 209867 } }), { id: 209867, mediaType: 'tv' })
  assert.deepEqual(parseFribbTmdbRef({ type: 'MOVIE', themoviedb_id: { movie: [372058, 999] } }), { id: 372058, mediaType: 'movie' })
  assert.deepEqual(parseFribbTmdbRef({ type: 'MOVIE', themoviedb_id: 372058 }), { id: 372058, mediaType: 'movie' })
  assert.equal(parseFribbTmdbRef({ type: 'TV' }), null)
}

// 1. Parameter parsing
{
  const p1 = parseLookupParams(new URL('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=154587&title=Frieren&year=2023&format=TV'))
  assert.deepEqual(p1, { anilistId: 154587, title: 'Frieren', year: 2023, preferMovie: false })

  const p2 = parseLookupParams(new URL('https://artwork.anithing.moe/artwork/21519?format=MOVIE'))
  assert.deepEqual(p2, { anilistId: 21519, title: '', year: null, preferMovie: true })

  const bad = parseLookupParams(new URL('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=abc'))
  assert.equal(bad.anilistId, null)
}

// 2. Bearer JWT vs v3 API key support
{
  const jwt = buildTmdbRequest('/tv/209867/images', { include_image_language: 'en,ja,null' }, 'eyJhbGciOiJIUzI1NiJ9.payload.sig')
  assert.equal(jwt.url, 'https://api.themoviedb.org/3/tv/209867/images?include_image_language=en%2Cja%2Cnull')
  assert.equal(jwt.headers.Authorization, 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig')

  const v3 = buildTmdbRequest('/tv/209867/images', { include_image_language: 'en,ja,null' }, 'abcdef1234567890abcdef1234567890')
  assert.ok(v3.url.includes('api_key=abcdef1234567890abcdef1234567890'))
  assert.equal(v3.headers.Authorization, undefined)
}

// 3. Search match prefers Japanese anime and matching year
{
  const match = pickSearchMatch([
    { id: 1, genre_ids: [18], original_language: 'en', first_air_date: '2026-01-01' },
    { id: 2, genre_ids: [16, 10759], original_language: 'ja', origin_country: ['JP'], first_air_date: '2020-04-01' },
    { id: 3, genre_ids: [16, 18], original_language: 'ja', origin_country: ['JP'], first_air_date: '2026-04-05' }
  ], { year: 2026, mediaType: 'tv' })
  assert.equal(match?.id, 3)
}

// 4. Image formatting prefixes TMDB image base
{
  const out = formatTmdbImages(
    {
      logos: [{ file_path: '/logo.png', iso_639_1: 'en', aspect_ratio: 2.3 }],
      backdrops: [{ file_path: '/bg.jpg', iso_639_1: null, width: 1920 }],
      posters: []
    },
    { id: 209867, mediaType: 'tv', source: 'fribb' }
  )
  assert.equal(out.logos[0].file_path, 'https://image.tmdb.org/t/p/original/logo.png')
  assert.equal(out.backdrops[0].file_path, 'https://image.tmdb.org/t/p/original/bg.jpg')
}

// 5. End-to-end handleRequest: health, Fribb hit + cache hit, and title search fallback
{
  const health = await handleRequest(new Request('https://artwork.anithing.moe/health'), { TMDB_READ_TOKEN: 'a.b.c' }, null, { cache: null })
  assert.equal(health.status, 200)
  assert.deepEqual(await health.json(), { ok: true, service: 'anithing-artwork' })

  const store = new Map()
  const mockCache = {
    async match (req) { return store.get(req.url)?.clone() || undefined },
    async put (req, res) { store.set(req.url, res) }
  }
  let calls = 0
  const mockFetch = async (url) => {
    calls++
    if (String(url).includes('/tv/209867/images')) {
      return new Response(JSON.stringify({
        logos: [{ file_path: '/frieren-en.png', iso_639_1: 'en', aspect_ratio: 2.4 }],
        backdrops: [{ file_path: '/frieren-bg.jpg', iso_639_1: null, width: 1920 }],
        posters: []
      }), { status: 200 })
    }
    if (String(url).includes('/search/tv')) {
      return new Response(JSON.stringify({
        results: [{ id: 999001, genre_ids: [16], original_language: 'ja', origin_country: ['JP'], first_air_date: '2026-10-02' }]
      }), { status: 200 })
    }
    if (String(url).includes('/tv/999001/images')) {
      return new Response(JSON.stringify({
        logos: [{ file_path: '/seasonal.png', iso_639_1: 'ja', aspect_ratio: 1.9 }],
        backdrops: [],
        posters: []
      }), { status: 200 })
    }
    return new Response('not found', { status: 404 })
  }

  const lookupRef = async (id) => (id === 154587 ? { id: 209867, mediaType: 'tv' } : null)
  const r1 = await handleRequest(
    new Request('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=154587'),
    { TMDB_READ_TOKEN: 'eyJ.token.sig' },
    null,
    { fetchImpl: mockFetch, cache: mockCache, lookupRef }
  )
  assert.equal(r1.status, 200)
  const j1 = await r1.json()
  assert.equal(j1.source, 'fribb')
  assert.equal(j1.logos[0].file_path, 'https://image.tmdb.org/t/p/original/frieren-en.png')
  assert.equal(calls, 1)

  // Second request served from cache without calling TMDB again.
  const r2 = await handleRequest(
    new Request('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=154587'),
    { TMDB_READ_TOKEN: 'eyJ.token.sig' },
    null,
    { fetchImpl: mockFetch, cache: mockCache, lookupRef }
  )
  assert.equal((await r2.json()).id, 209867)
  assert.equal(calls, 1)

  // Unmapped seasonal anime resolves via title + year TMDB search fallback.
  const r3 = await handleRequest(
    new Request('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=999999&title=New%20Seasonal&year=2026&format=TV'),
    { TMDB_READ_TOKEN: 'eyJ.token.sig' },
    null,
    { fetchImpl: mockFetch, cache: mockCache, lookupRef }
  )
  const j3 = await r3.json()
  assert.equal(j3.source, 'search')
  assert.equal(j3.id, 999001)
  assert.equal(j3.logos[0].file_path, 'https://image.tmdb.org/t/p/original/seasonal.png')

  // 6. Cache poisoning prevention (C57):
  // (a) A title-less miss on an unmapped ID must NOT cache an empty response that blocks later titled lookups.
  const rNoTitle = await handleRequest(
    new Request('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=888888'),
    { TMDB_READ_TOKEN: 'eyJ.token.sig' },
    null,
    { fetchImpl: mockFetch, cache: mockCache, lookupRef }
  )
  assert.equal((await rNoTitle.json()).id, null)
  assert.equal(rNoTitle.headers.get('cache-control'), 'no-store')
  const rWithTitle = await handleRequest(
    new Request('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=888888&title=New%20Seasonal&year=2026&format=TV'),
    { TMDB_READ_TOKEN: 'eyJ.token.sig' },
    null,
    { fetchImpl: mockFetch, cache: mockCache, lookupRef }
  )
  assert.equal((await rWithTitle.json()).id, 999001)

  // (b) Search fallback is cached per (anilist_id, title, year, format), not bare anilist_id.
  const rDifferentTitle = await handleRequest(
    new Request('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=888888&title=Other%20Title&year=2025&format=MOVIE'),
    { TMDB_READ_TOKEN: 'eyJ.token.sig' },
    null,
    { fetchImpl: async () => new Response(JSON.stringify({ results: [] }), { status: 200 }), cache: mockCache, lookupRef }
  )
  assert.equal((await rDifferentTitle.json()).id, null)

  // 7. Upstream network failures return clean JSON 502 with CORS headers instead of uncaught 500.
  const rFail = await handleRequest(
    new Request('https://artwork.anithing.moe/v2/images/tmdb?anilist_id=154587'),
    { TMDB_READ_TOKEN: 'eyJ.token.sig' },
    null,
    {
      fetchImpl: async () => { throw new Error('network down') },
      cache: { match: async () => null, put: async () => {} },
      lookupRef
    }
  )
  assert.equal(rFail.status, 502)
  assert.equal(rFail.headers.get('access-control-allow-origin'), '*')
  assert.equal((await rFail.json()).error, 'tmdb 502')
}

console.log('artwork-worker selftest: PASS')
