import assert from 'node:assert/strict'
import { ANISONGDB_MAL_URL, enrichThemesWithAnisongDb, fetchAnimeThemesGraphQL, parseAnimeThemes, pickBestVideo, videoUrlOf } from './animeThemes.js'
import { showVideoSources } from './showVideos.js'

// Video URL resolution + scoring prefers NC 1080p BD over subbed 720p WEB.
assert.equal(videoUrlOf({ link: 'https://v.animethemes.moe/Test-OP1.webm' }), 'https://v.animethemes.moe/Test-OP1.webm')
assert.equal(videoUrlOf({ basename: 'Test-OP1.webm' }), 'https://v.animethemes.moe/Test-OP1.webm')
assert.equal(videoUrlOf({ link: 'javascript:alert(1)' }), null)

const best = pickBestVideo([
  { link: 'https://v.animethemes.moe/Show-OP1-720.webm', resolution: 720, nc: false, subbed: true, source: 'WEB' },
  { link: 'https://v.animethemes.moe/Show-OP1-NCBD1080.webm', resolution: 1080, nc: true, subbed: false, source: 'BD' }
])
assert.equal(best?.url, 'https://v.animethemes.moe/Show-OP1-NCBD1080.webm')
assert.equal(best?.nc, true)
assert.equal(best?.resolution, 1080)

// Full response parsing: interleaves OP 1, ED 1, OP 2, ED 2; skips spoiler entry when clean v1 exists; builds artist credits.
const payload = {
  anime: [
    {
      id: 42,
      slug: 'sousou_no_frieren',
      animethemes: [
        {
          type: 'OP',
          sequence: 2,
          slug: 'OP2',
          song: { title: 'Haru', artists: [{ name: 'Yorushika' }] },
          animethemeentries: [
            { version: 1, episodes: '17-28', spoiler: false, nsfw: false, videos: [{ link: 'https://v.animethemes.moe/Frieren-OP2.webm', resolution: 1080, nc: true }] }
          ]
        },
        {
          type: 'OP',
          sequence: 1,
          slug: 'OP1',
          song: { title: 'Yuusha', artists: [{ name: 'YOASOBI' }] },
          animethemeentries: [
            { version: 2, episodes: '10-16', spoiler: true, nsfw: false, videos: [{ link: 'https://v.animethemes.moe/Frieren-OP1v2.webm', resolution: 1080, nc: true }] },
            { version: 1, episodes: '1-16', spoiler: false, nsfw: false, videos: [{ link: 'https://v.animethemes.moe/Frieren-OP1.webm', resolution: 1080, nc: true }] }
          ]
        },
        {
          type: 'ED',
          sequence: 1,
          slug: 'ED1',
          song: { title: 'Anytime Anywhere', artists: [{ name: 'milet' }] },
          animethemeentries: [
            { version: 1, episodes: '1-16', spoiler: false, nsfw: false, videos: [{ basename: 'Frieren-ED1.webm', resolution: 1080, nc: true }] }
          ]
        },
        {
          type: 'ED',
          sequence: 2,
          slug: 'ED2',
          song: { title: 'bliss', artists: [{ name: 'milet' }] },
          animethemeentries: [
            { version: 1, episodes: '1', spoiler: false, nsfw: false, videos: [{ link: 'https://v.animethemes.moe/Frieren-ED2.webm', resolution: 720, nc: false }] }
          ]
        },
        {
          type: 'OP',
          sequence: 3,
          slug: 'OP3',
          song: { title: 'Unuploaded', artists: [] },
          animethemeentries: [{ version: 1, videos: [] }]
        }
      ]
    }
  ]
}

const themes = parseAnimeThemes(payload)
assert.deepEqual(themes.map((t) => [t.tag, t.songTitle, t.artistText, t.videoUrl]), [
  ['OP 1', 'Yuusha', 'YOASOBI', 'https://v.animethemes.moe/Frieren-OP1.webm'],
  ['ED 1', 'Anytime Anywhere', 'milet', 'https://v.animethemes.moe/Frieren-ED1.webm'],
  ['OP 2', 'Haru', 'Yorushika', 'https://v.animethemes.moe/Frieren-OP2.webm'],
  ['ED 2', 'bliss', 'milet', 'https://v.animethemes.moe/Frieren-ED2.webm']
], 'interleaves OP/ED by cour so the first 2 credits show OP 1 and ED 1, skips entries without videos, picks non-spoiler v1')

// Integrates cleanly with showVideoSources alongside trailers and streams.
const sources = showVideoSources(
  { trailer: { id: 'ZEkwCGJ3o7M', site: 'youtube' }, externalLinks: [] },
  [{ id: 'aEOyEtArBI8', title: 'PV 1' }],
  {},
  themes
)
assert.deepEqual(sources.map((s) => [s.source, s.label, s.youtubeId || s.videoUrl]), [
  ['anilist', 'Trailer', 'ZEkwCGJ3o7M'],
  ['mal', 'PV 1', 'aEOyEtArBI8'],
  ['animethemes', 'OP 1', 'https://v.animethemes.moe/Frieren-OP1.webm'],
  ['animethemes', 'ED 1', 'https://v.animethemes.moe/Frieren-ED1.webm'],
  ['animethemes', 'OP 2', 'https://v.animethemes.moe/Frieren-OP2.webm'],
  ['animethemes', 'ED 2', 'https://v.animethemes.moe/Frieren-ED2.webm']
])

assert.deepEqual(parseAnimeThemes(null), [])
assert.deepEqual(parseAnimeThemes({ anime: [] }), [])

// GraphQL response shape (real Daiseijo structure: sequence null, song.title.romaji, performances, videos.nodes).
const graphqlPayload = {
  data: {
    findAnimeByExternalSite: [
      {
        id: 4983,
        slug: 'tensei_shita_dai_seijo_wa_seijo_de_aru_koto_wo_hita_kakusu',
        animethemes: [
          {
            type: 'OP',
            sequence: null,
            slug: 'OP1',
            song: {
              title: { romaji: 'Flare of Soul', native: 'Flare of Soul' },
              performances: [{ as: null, alias: null, artist: { name: { main: 'Kaya', native: null } } }]
            },
            animethemeentries: [
              {
                version: 1,
                episodes: '1-',
                spoiler: false,
                nsfw: false,
                videos: { nodes: [{ basename: 'Daiseijo-OP1.webm', link: 'https://v.animethemes.moe/Daiseijo-OP1.webm', resolution: 720, nc: false, subbed: false, lyrics: false, source: 'WEB', overlap: 'NONE' }] }
              }
            ]
          },
          {
            type: 'ED',
            sequence: null,
            slug: 'ED1',
            song: {
              title: { romaji: 'STELLAR', native: 'STELLAR' },
              performances: [{ as: null, alias: null, artist: { name: { main: 'Utahime Dream All Stars', native: 'ウタヒメドリーム オールスターズ' } } }]
            },
            animethemeentries: [
              {
                version: 1,
                episodes: '1-',
                spoiler: false,
                nsfw: false,
                videos: { nodes: [{ basename: 'Daiseijo-ED1.webm', link: 'https://v.animethemes.moe/Daiseijo-ED1.webm', resolution: 720, nc: false, subbed: false, lyrics: false, source: 'WEB', overlap: 'NONE' }] }
              }
            ]
          }
        ]
      }
    ]
  }
}

const gqlThemes = parseAnimeThemes(graphqlPayload)
assert.deepEqual(gqlThemes.map((t) => [t.tag, t.songTitle, t.artistText, t.videoUrl]), [
  ['OP 1', 'Flare of Soul', 'Kaya', 'https://v.animethemes.moe/Daiseijo-OP1.webm'],
  ['ED 1', 'STELLAR', 'Utahime Dream All Stars', 'https://v.animethemes.moe/Daiseijo-ED1.webm']
], 'parses real AnimeThemes GraphQL findAnimeByExternalSite payload')

// Preserves AnimeThemes spoiler flag & notes when a theme only has a spoiler entry.
const spoilerThemes = parseAnimeThemes({
  data: {
    findAnimeByExternalSite: [{
      id: 99,
      slug: 'spoiler_show',
      animethemes: [{
        type: 'ED',
        sequence: 2,
        slug: 'ED2',
        song: { title: { romaji: 'Secret Finale' }, performances: [{ artist: { name: { main: 'Composer' } } }] },
        animethemeentries: [{
          version: 1,
          episodes: '12',
          notes: 'Final episode reveal',
          spoiler: true,
          nsfw: true,
          videos: { nodes: [{ basename: 'Spoiler-ED2.webm', link: 'https://v.animethemes.moe/Spoiler-ED2.webm', resolution: 1080, nc: true }] }
        }]
      }]
    }]
  }
})
assert.equal(spoilerThemes[0].spoiler, true)
assert.equal(spoilerThemes[0].nsfw, true)
assert.equal(spoilerThemes[0].notes, 'Final episode reveal')
const spoilerSources = showVideoSources({}, [], {}, spoilerThemes)
assert.equal(spoilerSources[0].spoiler, true)
assert.equal(spoilerSources[0].nsfw, true)
assert.equal(spoilerSources[0].notes, 'Final episode reveal')

// fetchAnimeThemesGraphQL falls back to MAL when AniList returns empty.
const calls = []
const fetched = await fetchAnimeThemesGraphQL(187402, 61153, {
  fetchImpl: async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body.variables)
    return {
      ok: true,
      json: async () => body.variables.site === 'MAL' ? graphqlPayload : { data: { findAnimeByExternalSite: [] } }
    }
  }
})
assert.deepEqual(calls, [{ site: 'ANILIST', id: [187402] }, { site: 'MAL', id: [61153] }])
assert.equal(fetched.length, 2)

// HTTP 200 GraphQL error ({ errors, data: null }) is treated as failure (not cached as clean []) and returns null when nullOnFailure: true.
{
  const savedFetch = globalThis.fetch
  let gqlErrCalls = 0
  try {
    globalThis.fetch = async () => {
      gqlErrCalls++
      return new Response(JSON.stringify({ errors: [{ message: 'Transient GraphQL error' }], data: null }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const r1 = await fetchAnimeThemesGraphQL(991001, 0, { nullOnFailure: true })
    assert.equal(r1, null, 'HTTP 200 GraphQL error returns null with nullOnFailure: true')
    const r2 = await fetchAnimeThemesGraphQL(991001, 0, { nullOnFailure: true })
    assert.equal(r2, null)
    assert.equal(gqlErrCalls, 2, 'HTTP 200 GraphQL error was not cached as empty []')

    // Rejected network/CORS fetch sets a 5-min backoff so immediate reactive retries make 0 fetches.
    let netErrCalls = 0
    globalThis.fetch = async () => {
      netErrCalls++
      throw new TypeError('Failed to fetch')
    }
    const rNet1 = await fetchAnimeThemesGraphQL(991002, 0, { nullOnFailure: true })
    assert.equal(rNet1, null)
    assert.equal(netErrCalls, 1)
    const rNet2 = await fetchAnimeThemesGraphQL(991002, 0, { nullOnFailure: true })
    assert.equal(rNet2, null)
    assert.equal(netErrCalls, 1, 'network/CORS rejection paused immediate direct retries')
  } finally {
    globalThis.fetch = savedFetch
  }
}

// AnisongDB fallback fills missing artists without touching themes that already have AnimeThemes artist credits.
{
  const missingArtistPayload = {
    data: {
      findAnimeByExternalSite: [{
        id: 8407,
        slug: 'sora_no_otoshimono_forte',
        animethemes: [
          {
            type: 'OP',
            sequence: 1,
            slug: 'OP1',
            song: { title: { romaji: 'Ring My Bell' }, performances: [] },
            animethemeentries: [{ version: 1, episodes: '1', spoiler: false, nsfw: true, videos: { nodes: [{ basename: 'Forte-OP1.webm', resolution: 1080, nc: true }] } }]
          },
          {
            type: 'OP',
            sequence: 2,
            slug: 'OP2',
            song: { title: { romaji: 'Heart no Kakuritsu (Main Vocal Hitomi)' }, performances: [{ artist: { name: { main: 'Saori Hayami' } } }] },
            animethemeentries: [{ version: 1, episodes: '2-10', spoiler: false, nsfw: false, videos: { nodes: [{ basename: 'Forte-OP2.webm', resolution: 1080, nc: true }] } }]
          },
          {
            type: 'ED',
            sequence: 4,
            slug: 'ED4',
            song: { title: { romaji: 'Miracle Guy' }, performances: [] },
            animethemeentries: [{ version: 1, episodes: '4', spoiler: false, nsfw: true, videos: { nodes: [{ basename: 'Forte-ED4.webm', resolution: 1080, nc: true }] } }]
          }
        ]
      }]
    }
  }
  const anisongRows = [
    { songType: 'Opening 1', songName: 'Ring My Bell', songArtist: 'Dub Singer', isDub: true },
    { songType: 'Opening 1', songName: 'Ring My Bell', songArtist: 'Soichiro Hoshi', isDub: false },
    { songType: 'Opening 2', songName: 'Heart no Kakuritsu', songArtist: 'blue drops', isDub: false },
    { songType: 'Ending 4', songName: 'Miracle Guy', songArtist: 'Kaori Fukuhara', isDub: false }
  ]
  const parsed = parseAnimeThemes(missingArtistPayload)
  const enriched = enrichThemesWithAnisongDb(parsed, anisongRows)
  assert.deepEqual(enriched.map((t) => [t.tag, t.artistText, t.fullLabel]), [
    ['OP 1', 'Soichiro Hoshi', 'OP 1 · Ring My Bell · by Soichiro Hoshi'],
    ['ED 4', 'Kaori Fukuhara', 'ED 4 · Miracle Guy · by Kaori Fukuhara'],
    ['OP 2', 'Saori Hayami', 'OP 2 · Heart no Kakuritsu (Main Vocal Hitomi) · by Saori Hayami']
  ], 'fills missing artists from AnisongDB, prefers non-dub, preserves existing AnimeThemes artists')

  let anisongFetched = 0
  const fetchedEnriched = await fetchAnimeThemesGraphQL(8407, 8407, {
    fetchImpl: async (url) => {
      if (url === ANISONGDB_MAL_URL) {
        anisongFetched++
        return { ok: true, status: 200, json: async () => anisongRows }
      }
      return { ok: true, status: 200, json: async () => missingArtistPayload }
    }
  })
  assert.equal(anisongFetched, 1, 'calls AnisongDB once when any AnimeThemes entry lacks artistText')
  assert.equal(fetchedEnriched.find((t) => t.tag === 'OP 1')?.artistText, 'Soichiro Hoshi')
}

console.log('animeThemes selftest: ok')
