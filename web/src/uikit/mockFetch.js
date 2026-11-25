/**
 * Deterministic `window.fetch` interceptor for local UI Kit preview frames.
 * Only ever loaded by `web/src/uikit/main.js` in dev mode.
 */
import {
  FIXTURE_MEDIA,
  BROWSE_LIST,
  RICH_RANK_RESPONSE,
  RECENT_EVENTS,
  SCOREBOARD_DATA,
  MIRRORS_RESPONSES,
  makeServedRow
} from './fixtures.js'

const UIKIT_OPENAPI_MOCK = {
  openapi: '3.1.0',
  info: { title: 'Anime Release Index API', version: '1.0.0' },
  servers: [{ url: 'https://anime.anithing.moe' }],
  tags: [
    { name: 'Releases', description: 'Per-episode verified release files.' },
    { name: 'RSS & Torznab', description: 'RSS 2.0 feeds and Torznab 1.3 XML API.' }
  ],
  paths: {
    '/anime/anilist/{id}/{ep}.json': {
      get: {
        tags: ['Releases'],
        operationId: 'getAnilistEpisode',
        summary: 'Get verified releases for an AniList episode',
        description: 'Returns verified releases judged for (anilistId, episode).',
        parameters: [
          { name: 'id', in: 'path', required: true, description: 'AniList anime ID.', schema: { type: 'integer' }, example: 154587 },
          { name: 'ep', in: 'path', required: true, description: 'Episode number.', schema: { type: 'integer' }, example: 1 }
        ],
        responses: {
          200: {
            description: 'Verified episode release payload.',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { anilistId: { type: 'integer' }, episode: { type: 'string' }, count: { type: 'integer' }, releases: { type: 'array', items: { type: 'object', properties: { btih: { type: 'string' }, name: { type: 'string' }, size: { type: 'integer' }, seeders: { type: ['integer', 'null'] } } } } } },
                example: { anilistId: 154587, episode: '1', count: 1, releases: [{ btih: '0123456789abcdef0123456789abcdef01234567', name: '[SubsPlease] Sousou no Frieren - 01 (1080p).mkv', size: 1410234880, seeders: 342 }] }
              }
            }
          }
        }
      }
    },
    '/rss.xml': {
      get: {
        tags: ['RSS & Torznab'],
        operationId: 'getRssFeed',
        summary: 'RSS 2.0 feed of verified anime releases',
        description: 'Standard RSS 2.0 feed with Torznab attributes.',
        parameters: [{ name: 'q', in: 'query', required: false, description: 'Filter tokens.', schema: { type: 'string' }, example: '1080p' }],
        responses: {
          200: {
            description: 'RSS 2.0 XML document.',
            content: { 'application/rss+xml': { schema: { type: 'string' }, example: '<?xml version="1.0" encoding="utf-8"?>\n<rss version="2.0"><channel><title>Anime Release Index</title></channel></rss>' } }
          }
        }
      }
    }
  }
}

function jsonRes (body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })
}

function emptySections () {
  return {
    recommended: [],
    unmeasured: [],
    usenet: [],
    private: [],
    foreign: [],
    possible: [],
    dead: [],
    raw: []
  }
}

function rankForScene (sceneId, anilistId, ep) {
  if (sceneId === 'loading-skeleton') {
    return new Promise(() => {}) // stays in skeleton state forever
  }
  if (sceneId === 'still-looking') {
    return Promise.resolve(jsonRes({ lookingUp: true, retryAfterSeconds: 60 }, 503))
  }
  if (sceneId === 'index-outage') {
    return Promise.resolve(jsonRes({ error: 'publish guard' }, 503, { 'retry-after': '3600' }))
  }
  if (sceneId === 'upcoming-show') {
    return Promise.resolve(jsonRes({ sections: emptySections(), hiddenRevisions: 0 }))
  }
  if (sceneId === 'airing-default' || sceneId === 'unaired-episode' || sceneId === 'unaired-early') {
    if (anilistId === 999001 && ep === 9) {
      return Promise.resolve(jsonRes({ sections: emptySections(), hiddenRevisions: 0 }))
    }
    if (anilistId === 999001 && ep >= 10) {
      const earlyRow = makeServedRow({
        _n: 810,
        title: `[SubsPlease] Kyouran Reijou Nia Liston - ${String(ep).padStart(2, '0')} (1080p) [EARLY].mkv`,
        displayName: `Kyouran Reijou Nia Liston - ${String(ep).padStart(2, '0')}`,
        groupName: 'SubsPlease',
        cardType: 'best',
        trusted: true,
        trustedBy: 'group',
        size: 984_000_000,
        seeders: 1067,
        mirrorCount: 3,
        labels: [{ text: 'Best', cls: 'chip-good' }]
      })
      return Promise.resolve(jsonRes({
        sections: { ...emptySections(), recommended: [earlyRow], raw: [earlyRow] },
        hiddenRevisions: 0,
        resolution: { wanted: 1080, matched: 1, relaxed: false }
      }))
    }
    const airingRows = [
      makeServedRow({
        _n: 801,
        title: `[SubsPlease] Kyouran Reijou Nia Liston - ${String(ep).padStart(2, '0')} (1080p) [9A12F01C].mkv`,
        displayName: `Kyouran Reijou Nia Liston - ${String(ep).padStart(2, '0')}`,
        groupName: 'SubsPlease',
        cardType: 'best',
        trusted: true,
        trustedBy: 'group',
        size: 984_000_000,
        seeders: 1067,
        downloads: 18_420,
        mirrorCount: 3,
        labels: [{ text: 'Best', cls: 'chip-good' }]
      }),
      makeServedRow({
        _n: 802,
        title: `[Erai-raws] Kyouran Reijou Nia Liston - ${String(ep).padStart(2, '0')} [1080p CR WEB-DL][MultiSub].mkv`,
        displayName: `Kyouran Reijou Nia Liston - ${String(ep).padStart(2, '0')}`,
        groupName: 'Erai-raws',
        trusted: true,
        trustedBy: 'uploader',
        size: 1_120_000_000,
        seeders: 294,
        downloads: 6_110,
        mirrorCount: 0,
        labels: []
      })
    ]
    return Promise.resolve(jsonRes({
      sections: { ...emptySections(), recommended: airingRows, raw: airingRows },
      hiddenRevisions: 1,
      resolution: { wanted: 1080, matched: 2, relaxed: false }
    }))
  }
  if (sceneId === 'movie-single') {
    const movieRows = [
      makeServedRow({
        _n: 901,
        title: '[MTBB] Suzume no Tojimari [BD 1080p HEVC 10-bit FLAC][Dual Audio].mkv',
        displayName: 'Suzume no Tojimari',
        groupName: 'MTBB',
        cardType: 'best',
        seadex: true,
        seadexBest: true,
        size: 6_420_000_000,
        seeders: 189,
        downloads: 14_200,
        mirrorCount: 4,
        labels: [
          { text: 'Best', cls: 'chip-good' },
          { text: 'Curated Best', cls: 'seadex-badge seadex-badge-best' },
          { text: 'Blu-ray', cls: 'chip-neutral' }
        ],
        terms: [{ text: '1080p', cls: '' }, { text: 'HEVC', cls: '' }, { text: '10-bit', cls: '' }, { text: 'FLAC', cls: '' }, { text: 'Dual Audio', cls: '' }]
      }),
      makeServedRow({
        _n: 902,
        title: '[Judas] Suzume no Tojimari [BD 1080p HEVC][Dual Audio].mkv',
        displayName: 'Suzume no Tojimari',
        groupName: 'Judas',
        size: 2_310_000_000,
        seeders: 96,
        downloads: 19_450,
        mirrorCount: 1,
        labels: [{ text: 're-encode', cls: 'chip-warn' }],
        terms: [{ text: '1080p', cls: '' }, { text: 'HEVC', cls: '' }, { text: 'Dual Audio', cls: '' }]
      })
    ]
    return Promise.resolve(jsonRes({
      sections: { ...emptySections(), recommended: movieRows, raw: movieRows },
      hiddenRevisions: 0,
      resolution: { wanted: 1080, matched: 2, relaxed: false }
    }))
  }
  if (sceneId === 'relaxed-res') {
    const rows = [
      RICH_RANK_RESPONSE.sections.recommended[1],
      makeServedRow({
        _n: 112,
        title: '[SubsPlease] Sousou no Frieren - 02 (720p) [B71C8E10].mkv',
        displayName: 'Sousou no Frieren - 02',
        groupName: 'SubsPlease',
        trusted: true,
        size: 680_000_000,
        seeders: 112,
        mirrorCount: 2,
        terms: [{ text: '720p', cls: '' }, { text: 'AVC', cls: '' }, { text: 'AAC', cls: '' }]
      })
    ]
    return Promise.resolve(jsonRes({
      sections: { ...emptySections(), recommended: rows, raw: rows },
      hiddenRevisions: 0,
      resolution: { wanted: '1080', matched: 1, relaxed: true }
    }))
  }
  if (sceneId === 'auto-foreign') {
    return Promise.resolve(jsonRes({
      sections: {
        ...emptySections(),
        foreign: RICH_RANK_RESPONSE.sections.foreign,
        raw: RICH_RANK_RESPONSE.sections.foreign
      },
      hiddenRevisions: 0
    }))
  }
  if (sceneId === 'auto-possible') {
    return Promise.resolve(jsonRes({
      sections: {
        ...emptySections(),
        possible: RICH_RANK_RESPONSE.sections.possible,
        raw: RICH_RANK_RESPONSE.sections.possible
      },
      hiddenRevisions: 0
    }))
  }
  if (sceneId === 'empty-multi-tabs') {
    return Promise.resolve(jsonRes({
      sections: {
        ...emptySections(),
        usenet: RICH_RANK_RESPONSE.sections.usenet,
        private: RICH_RANK_RESPONSE.sections.private,
        possible: RICH_RANK_RESPONSE.sections.possible,
        raw: [...RICH_RANK_RESPONSE.sections.usenet, ...RICH_RANK_RESPONSE.sections.possible]
      },
      hiddenRevisions: 0
    }))
  }
  if (sceneId === 'no-releases') {
    return Promise.resolve(jsonRes({ sections: emptySections(), hiddenRevisions: 0 }))
  }
  return Promise.resolve(jsonRes(RICH_RANK_RESPONSE))
}

export function installUikitFetch (sceneId) {
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || ''

    // api.ani.zip mock for pasting MAL / AniDB / Kitsu / Anime-Planet / IMDb / TMDB links in UI Kit
    if (url.includes('api.ani.zip/mappings')) {
      if (/(?:mal_id=52991|anidb_id=17617|kitsu_id=46474|animeplanet_id=frieren|themoviedb_id=209867|imdb_id=tt22248376)/i.test(url)) {
        return jsonRes({ mappings: { anilist_id: 154587, mal_id: 52991, anidb_id: 17617, kitsu_id: 46474 } })
      }
      return jsonRes({}, 404)
    }

    // AniList GraphQL
    if (url.includes('graphql.anilist.co')) {
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      const query = String(body?.query || '')
      const vars = body?.variables || {}

      if (query.includes('Media(id:')) {
        const id = Number(vars.id)
        if (id === 404404 || sceneId === 'show-not-found') {
          return jsonRes({ errors: [{ status: 404, message: 'Not Found.' }] }, 404)
        }
        if (id === 500500 || sceneId === 'network-error') {
          throw new TypeError('Failed to fetch')
        }
        const media = FIXTURE_MEDIA[id] || FIXTURE_MEDIA[154587]
        return jsonRes({ data: { Media: media } })
      }

      if (query.includes('id_in:')) {
        const ids = Array.isArray(vars.ids) ? vars.ids : []
        const media = ids.map((id) => FIXTURE_MEDIA[Number(id)]).filter(Boolean)
        return jsonRes({ data: { Page: { media } } })
      }

      if (query.includes('search:')) {
        const q = String(vars.search || '').trim().toLowerCase()
        const media = BROWSE_LIST.filter((m) =>
          [m.title.romaji, m.title.english, m.title.native].some((t) => String(t || '').toLowerCase().includes(q))
        )
        return jsonRes({ data: { Page: { media } } })
      }

      // Browse shelves
      if (sceneId === 'landing-offline') {
        return jsonRes({ errors: [{ message: 'Offline' }] }, 503)
      }
      if (query.includes('status: RELEASING')) {
        return jsonRes({ data: { Page: { media: BROWSE_LIST.filter((m) => m.status === 'RELEASING' || m.id === 154587 || m.id === 999006) } } })
      }
      return jsonRes({ data: { Page: { media: BROWSE_LIST } } })
    }

    // OpenAPI spec, RSS 2.0, and Torznab mocks for interactive Try-it in UI Kit
    if (url.endsWith('/openapi.json')) {
      return jsonRes(UIKIT_OPENAPI_MOCK)
    }
    if (url.includes('/rss.xml') || url.includes('/torznab')) {
      const isCaps = url.includes('t=caps')
      const xml = isCaps
        ? '<?xml version="1.0" encoding="utf-8"?>\n<caps>\n  <server version="1.0" title="Anime Release Index" />\n  <limits max="200" default="50" />\n  <searching>\n    <search available="yes" supportedParams="q" />\n    <tv-search available="yes" supportedParams="q,ep,anilistid,malid,anidbid" />\n    <movie-search available="yes" supportedParams="q,anilistid,malid,anidbid" />\n  </searching>\n  <categories>\n    <category id="5000" name="TV"><subcat id="5070" name="TV/Anime" /></category>\n    <category id="2000" name="Movies" />\n  </categories>\n</caps>'
        : '<?xml version="1.0" encoding="utf-8"?>\n<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">\n  <channel>\n    <title>Anime Release Index</title>\n    <item>\n      <title>[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv</title>\n      <enclosure url="https://nyaa.si/download/1800102.torrent" length="1410000000" type="application/x-bittorrent" />\n      <torznab:attr name="category" value="5070" />\n      <torznab:attr name="seeders" value="342" />\n    </item>\n  </channel>\n</rss>'
      return new Response(xml, { status: 200, headers: { 'content-type': isCaps ? 'application/xml; charset=utf-8' : 'application/rss+xml; charset=utf-8' } })
    }

    // Episode JSON file (for OpenAPI Try-it on /anime/{anilist|mal|anidb}/{id}/{ep}.json)
    if (/\/anime\/(?:anilist|mal|anidb)\/\d+\/\d+\.json$/.test(url)) {
      return jsonRes({
        rowShape: 2,
        anilistId: 154587,
        episode: '1',
        count: 2,
        deletedOnNyaa: 0,
        releases: RICH_RANK_RESPONSE.sections.recommended.slice(0, 2).map((r) => ({
          btih: r.hash,
          name: r.title,
          size: r.size,
          nyaa: 1800102,
          nyaaTrusted: r.trusted,
          seeders: r.seeders,
          downloads: r.downloads,
          uploaded: r.uploaded,
          source: ['nyaa']
        }))
      })
    }

    // Release index static files
    if (url.endsWith('/latest.json')) {
      if (sceneId === 'landing-offline') return jsonRes({ error: 'offline' }, 503)
      return jsonRes(RECENT_EVENTS)
    }
    if (url.endsWith('/scoreboard.json')) {
      if (sceneId === 'landing-offline') return jsonRes({ error: 'offline' }, 503)
      return jsonRes(SCOREBOARD_DATA)
    }

    // Force client onto POST /rank for deterministic fixture responses
    if (/\/anime\/anilist\/\d+\/\d+\.(?:list|rank)\.json/.test(url)) {
      return jsonRes({ error: 'not found' }, 404)
    }

    // POST /requests (queue placement for still-looking)
    if (url.endsWith('/requests')) {
      return jsonRes({ ahead: 3, waitSeconds: 65 }, 202)
    }

    // Episode file peek (for prefetch/queuePlace)
    if (/\/anime\/anilist\/\d+\/\d+\.json/.test(url)) {
      return jsonRes({ error: 'not found' }, 404)
    }

    // POST /rank
    if (url.endsWith('/rank')) {
      const payload = init?.body ? JSON.parse(String(init.body)) : {}
      return rankForScene(sceneId, Number(payload.anilistId) || 154587, Number(payload.episode) || 1)
    }

    // GET /releases/:hash/mirrors
    if (/\/releases\/[0-9a-f]{40}\/mirrors$/i.test(url)) {
      const hash = url.split('/releases/')[1].split('/mirrors')[0].toLowerCase()
      if (hash.endsWith('00001')) return new Promise(() => {}) // loading demo
      if (hash.endsWith('00002')) return jsonRes(MIRRORS_RESPONSES.empty)
      if (hash.endsWith('00003')) return jsonRes({ error: 'deleted' }, 410)
      if (hash.endsWith('00004')) return jsonRes({ error: 'rate limit', retryAfterSeconds: 7200 }, 429)
      if (hash.endsWith('00005')) return jsonRes({ error: 'upstream' }, 502)
      return jsonRes(MIRRORS_RESPONSES.ok)
    }

    return jsonRes({ error: 'unhandled mock url', url }, 404)
  }
}
