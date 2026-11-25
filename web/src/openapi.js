/**
 * OpenAPI 3.1.0 loader, parser, and fallback spec for the public Anime Release Index API & RSS page.
 * Documents ONLY safe, read-only public GET routes; internal app/server routes (`POST /rank`,
 * `POST /requests`, `/releases/{btih}/{seeders,existence,mirrors}`, `.list.json`, `/healthz`,
 * `/status`, `/syoboi.json`, `/schedule/delays.json`) stay hidden.
 */

const EPISODE_EXAMPLE = {
  rowShape: 2,
  build: '20261124-45bdce4a',
  anilistId: 154587,
  episode: '1',
  count: 2,
  deletedOnNyaa: 0,
  releases: [
    {
      btih: '0123456789abcdef0123456789abcdef01234567',
      name: '[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv',
      size: 1410234880,
      nyaa: 1723841,
      sukebei: null,
      atId: 1723841,
      nyaaTrusted: true,
      seeders: 342,
      downloads: 44120,
      uploaded: '2023-09-29T15:02:11.000Z',
      file: '[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv',
      source: ['nyaa', 'animetosho'],
      existence: { status: 'present', checkedAt: '2026-11-24T04:00:00.000Z' }
    }
  ],
  possiblyInaccurate: []
}

const ERROR_404_EXAMPLE = {
  error: 'no judged answer for anilist 154587 episode 99',
  reason: 'unknown-id'
}

const LATEST_EXAMPLE = {
  lastId: 48291,
  updatedAt: '2026-11-25T14:00:00.000Z',
  events: [
    {
      id: 48291,
      at: '2026-11-25T14:00:00.000Z',
      anilistId: 154587,
      episode: 1,
      release: {
        btih: '0123456789abcdef0123456789abcdef01234567',
        name: '[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv',
        size: 1410234880,
        nyaa: 1723841,
        atId: 1723841,
        nyaaTrusted: true,
        uploaded: '2026-11-25T13:58:10.000Z',
        file: '[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv'
      }
    }
  ]
}

const RSS_EXAMPLE = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/" xmlns:torznab="http://torznab.com/schemas/2015/feed">
  <channel>
    <title>Anime Release Index — Latest Verified Releases</title>
    <link>https://anime.anithing.moe/</link>
    <ttl>15</ttl>
    <newznab:response offset="0" total="1" />
    <item>
      <title>[SubsPlease] Sousou no Frieren - 01 (1080p) [D0EE360D].mkv</title>
      <guid isPermaLink="false">ari:154587:1:0123456789abcdef0123456789abcdef01234567</guid>
      <link>https://nyaa.si/download/1723841.torrent</link>
      <pubDate>Fri, 29 Sep 2023 15:02:11 +0000</pubDate>
      <category>5070</category>
      <enclosure url="https://nyaa.si/download/1723841.torrent" length="1410234880" type="application/x-bittorrent" />
      <torznab:attr name="category" value="5070" />
      <torznab:attr name="infohash" value="0123456789abcdef0123456789abcdef01234567" />
      <torznab:attr name="size" value="1410234880" />
      <torznab:attr name="seeders" value="342" />
      <torznab:attr name="anilistid" value="154587" />
      <torznab:attr name="episode" value="1" />
    </item>
  </channel>
</rss>`

const TORZNAB_CAPS_EXAMPLE = `<?xml version="1.0" encoding="utf-8"?>
<caps>
  <server version="1.0" title="Anime Release Index" strapline="Verified anime releases" url="https://anime.anithing.moe/" />
  <limits max="200" default="50" />
  <registration available="no" open="no" />
  <searching>
    <search available="yes" supportedParams="q" />
    <tv-search available="yes" supportedParams="q,ep,anilistid,malid,anidbid" />
    <movie-search available="yes" supportedParams="q,anilistid,malid,anidbid" />
  </searching>
  <categories>
    <category id="5000" name="TV">
      <subcat id="5070" name="TV/Anime" />
    </category>
    <category id="2000" name="Movies" />
  </categories>
</caps>`

const SCOREBOARD_EXAMPLE = {
  updatedAt: '2026-11-25T03:15:00.000Z',
  totals: {
    shows: 14820,
    corrected: { good: 184210, poor: 5240 }
  },
  malTop: {
    byRank: {
      'ranks 1-1,000': { deliveredShare: 0.974 }
    }
  }
}

const HEALTH_EXAMPLE = {
  build: '20261124-45bdce4a',
  commit: '23b35e19',
  files: 192410,
  updatedAt: '2026-11-25T14:00:00.000Z'
}

export function buildBundledOpenApiSpec (origin = 'https://anime.anithing.moe') {
  const base = String(origin || 'https://anime.anithing.moe').replace(/\/+$/, '')
  return {
    openapi: '3.1.0',
    info: {
      title: 'Anime Release Index API',
      version: '1.0.0',
      summary: 'Read-only JSON API, RSS 2.0 feed, and Torznab 1.3 indexer for verified anime episode releases.',
      description: 'Open, no-auth read-only HTTP API serving verified anime releases keyed by AniList, MyAnimeList, or AniDB ID. All routes return Access-Control-Allow-Origin: * and never store or log caller IPs.'
    },
    servers: [{ url: base, description: 'Anime Release Index' }],
    tags: [
      { name: 'Releases', description: 'Per-episode verified release files keyed by AniList, MyAnimeList, or AniDB ID.' },
      { name: 'RSS & Torznab', description: 'RSS 2.0 feeds and Torznab 1.3 XML API for Sonarr, Radarr, Prowlarr, and torrent clients.' },
      { name: 'Feeds & Meta', description: 'Recent verified arrivals, index coverage stats, and build metadata.' }
    ],
    paths: {
      '/anime/anilist/{id}/{ep}.json': {
        get: {
          tags: ['Releases'],
          operationId: 'getAnilistEpisode',
          summary: 'Get verified releases for an AniList episode',
          description: 'Returns the verified releases judged for (anilistId, episode). Cached public, max-age=60, stale-while-revalidate=300.',
          parameters: [
            { name: 'id', in: 'path', required: true, description: 'AniList anime ID.', schema: { type: 'integer', minimum: 1 }, example: 154587 },
            { name: 'ep', in: 'path', required: true, description: 'Episode number (1-based).', schema: { type: 'integer', minimum: 1 }, example: 1 }
          ],
          responses: {
            200: {
              description: 'Verified episode release payload.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/EpisodeAnswer' },
                  example: EPISODE_EXAMPLE
                }
              }
            },
            404: {
              description: 'Episode has not been indexed yet.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                  example: ERROR_404_EXAMPLE
                }
              }
            },
            429: { description: 'Per-client read rate limit exceeded.' }
          }
        }
      },
      '/anime/mal/{malId}/{ep}.json': {
        get: {
          tags: ['Releases'],
          operationId: 'getMalEpisode',
          summary: 'Get verified releases by MyAnimeList ID',
          description: 'Translates a MyAnimeList ID to its AniList entry via AniList idMal / Fribb crosswalk and returns the identical episode payload, with x-anilist-id, x-anilist-episode, and x-crosswalk-via response headers.',
          parameters: [
            { name: 'malId', in: 'path', required: true, description: 'MyAnimeList anime ID.', schema: { type: 'integer', minimum: 1 }, example: 52991 },
            { name: 'ep', in: 'path', required: true, description: 'Episode number.', schema: { type: 'integer', minimum: 1 }, example: 1 }
          ],
          responses: {
            200: {
              description: 'Verified episode payload with crosswalk headers.',
              headers: {
                'x-anilist-id': { description: 'Resolved AniList ID.', schema: { type: 'integer' } },
                'x-anilist-episode': { description: 'Resolved AniList episode number.', schema: { type: 'integer' } },
                'x-crosswalk-via': { description: 'Mapping source (anilist-idMal or fribb).', schema: { type: 'string' } }
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/EpisodeAnswer' },
                  example: EPISODE_EXAMPLE
                }
              }
            },
            404: {
              description: 'Unknown, ambiguous, or conflicting MAL ID, or episode not indexed.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                  example: ERROR_404_EXAMPLE
                }
              }
            }
          }
        }
      },
      '/anime/anidb/{aid}/{ep}.json': {
        get: {
          tags: ['Releases'],
          operationId: 'getAnidbEpisode',
          summary: 'Get verified releases by AniDB ID',
          description: 'Maps an AniDB anime ID and regular episode number through catalog numbering (including split cours and offset continuations) to the corresponding AniList entry and episode.',
          parameters: [
            { name: 'aid', in: 'path', required: true, description: 'AniDB anime ID.', schema: { type: 'integer', minimum: 1 }, example: 17617 },
            { name: 'ep', in: 'path', required: true, description: 'AniDB regular episode number.', schema: { type: 'integer', minimum: 1 }, example: 1 }
          ],
          responses: {
            200: {
              description: 'Verified episode payload with crosswalk headers.',
              headers: {
                'x-anilist-id': { description: 'Resolved AniList ID.', schema: { type: 'integer' } },
                'x-anilist-episode': { description: 'Resolved AniList episode number.', schema: { type: 'integer' } },
                'x-crosswalk-via': { description: 'Mapping source (catalog-numbering).', schema: { type: 'string' } }
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/EpisodeAnswer' },
                  example: EPISODE_EXAMPLE
                }
              }
            },
            404: {
              description: 'AniDB ID or episode outside mapped AniList entries.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                  example: ERROR_404_EXAMPLE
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
          description: 'Standard RSS 2.0 feed (with Torznab attributes and .torrent / magnet: enclosures) of the newest verified arrivals, or of a specific episode when anilistId/malId/anidbId + episode are supplied. Compatible with qBittorrent RSS, FlexGet, Transmission, and generic feed readers.',
          parameters: [
            { name: 'anilistId', in: 'query', required: false, description: 'Filter to a single AniList show ID.', schema: { type: 'integer', minimum: 1 }, example: 154587 },
            { name: 'malId', in: 'query', required: false, description: 'Filter by MyAnimeList ID (crosswalked to AniList).', schema: { type: 'integer', minimum: 1 } },
            { name: 'anidbId', in: 'query', required: false, description: 'Filter by AniDB ID (crosswalked to AniList).', schema: { type: 'integer', minimum: 1 } },
            { name: 'episode', in: 'query', required: false, description: 'Episode number (with a show ID, returns all verified releases for that episode).', schema: { type: 'integer', minimum: 1 }, example: 1 },
            { name: 'q', in: 'query', required: false, description: 'Space-separated case-insensitive filter tokens matched against release title (e.g. SubsPlease 1080p).', schema: { type: 'string' }, example: '1080p' },
            { name: 'trusted', in: 'query', required: false, description: 'Set to 1 to include only trusted uploader/group releases.', schema: { type: 'string', enum: ['0', '1'] } },
            { name: 'limit', in: 'query', required: false, description: 'Maximum items returned (1–200, default 50).', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 }, example: 50 }
          ],
          responses: {
            200: {
              description: 'RSS 2.0 XML document.',
              content: {
                'application/rss+xml': {
                  schema: { type: 'string' },
                  example: RSS_EXAMPLE
                }
              }
            },
            404: { description: 'Requested show ID could not be crosswalked.' }
          }
        }
      },
      '/torznab': {
        get: {
          tags: ['RSS & Torznab'],
          operationId: 'torznabApi',
          summary: 'Torznab 1.3 XML indexer for Sonarr, Radarr & Prowlarr',
          description: 'Standard Torznab 1.3 endpoint (?t=caps, ?t=tvsearch, ?t=movie, ?t=search). No API key required (any apikey parameter is accepted and ignored). Calling t=tvsearch or t=search without a query serves RSS Sync from the newest verified releases.',
          parameters: [
            { name: 't', in: 'query', required: true, description: 'Torznab function (caps, search, tvsearch, movie).', schema: { type: 'string', enum: ['caps', 'search', 'tvsearch', 'movie'] }, example: 'caps' },
            { name: 'q', in: 'query', required: false, description: 'Search tokens matched against release names.', schema: { type: 'string' } },
            { name: 'anilistid', in: 'query', required: false, description: 'AniList anime ID for exact episode lookup.', schema: { type: 'integer', minimum: 1 }, example: 154587 },
            { name: 'malid', in: 'query', required: false, description: 'MyAnimeList ID (crosswalked to AniList).', schema: { type: 'integer', minimum: 1 } },
            { name: 'anidbid', in: 'query', required: false, description: 'AniDB anime ID (crosswalked to AniList).', schema: { type: 'integer', minimum: 1 } },
            { name: 'ep', in: 'query', required: false, description: 'Episode number (used with an ID parameter).', schema: { type: 'integer', minimum: 1 }, example: 1 },
            { name: 'cat', in: 'query', required: false, description: 'Comma-separated Torznab category IDs (5070 TV/Anime, 2000 Movies).', schema: { type: 'string' }, example: '5070' },
            { name: 'trusted', in: 'query', required: false, description: 'Set to 1 for trusted releases only.', schema: { type: 'string', enum: ['0', '1'] } },
            { name: 'offset', in: 'query', required: false, description: 'Result offset for pagination.', schema: { type: 'integer', minimum: 0, default: 0 } },
            { name: 'limit', in: 'query', required: false, description: 'Maximum items returned (1–200, default 50).', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } }
          ],
          responses: {
            200: {
              description: 'Torznab XML (<caps> for t=caps, <rss> for searches, or <error>).',
              content: {
                'application/xml': {
                  schema: { type: 'string' },
                  example: TORZNAB_CAPS_EXAMPLE
                }
              }
            }
          }
        }
      },
      '/latest.json': {
        get: {
          tags: ['Feeds & Meta'],
          operationId: 'getLatestEvents',
          summary: 'Newest 200 verified release events (JSON feed)',
          description: 'Returns the newest 200 instant verified arrivals plus recent answer-changed and release-removed notices. Cached public, max-age=60.',
          responses: {
            200: {
              description: 'Event list with rising id and updatedAt.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/LatestFeed' },
                  example: LATEST_EXAMPLE
                }
              }
            }
          }
        }
      },
      '/scoreboard.json': {
        get: {
          tags: ['Feeds & Meta'],
          operationId: 'getScoreboard',
          summary: 'Coverage scoreboard across indexed shows',
          description: 'Nightly aggregate coverage counts (totals.shows, totals.corrected, and top-1,000 delivery share). Cached public, max-age=300.',
          responses: {
            200: {
              description: 'Aggregate coverage metrics.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Scoreboard' },
                  example: SCOREBOARD_EXAMPLE
                }
              }
            },
            404: { description: 'Scoreboard not generated yet.' }
          }
        }
      },
      '/health.json': {
        get: {
          tags: ['Feeds & Meta'],
          operationId: 'getHealthFile',
          summary: 'Published index build metadata',
          description: 'Static metadata describing the currently served index build and episode file count. Cached public, max-age=60.',
          responses: {
            200: {
              description: 'Static build metadata.',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/HealthInfo' },
                  example: HEALTH_EXAMPLE
                }
              }
            }
          }
        }
      },
      '/openapi.json': {
        get: {
          tags: ['Feeds & Meta'],
          operationId: 'getOpenApiSpec',
          summary: 'OpenAPI 3.1.0 machine-readable specification',
          description: 'Returns this OpenAPI 3.1.0 document as JSON for SDK generation, Postman/Insomnia import, and automated tooling.',
          responses: {
            200: {
              description: 'OpenAPI 3.1.0 JSON specification.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      openapi: { type: 'string', example: '3.1.0' },
                      info: { type: 'object' },
                      servers: { type: 'array', items: { type: 'object' } },
                      paths: { type: 'object' },
                      components: { type: 'object' }
                    }
                  },
                  example: { openapi: '3.1.0', info: { title: 'Anime Release Index API', version: '1.0.0' }, servers: [{ url: base }], paths: { '/anime/anilist/{id}/{ep}.json': { get: { summary: '…' } } } }
                }
              }
            }
          }
        }
      }
    },
    components: {
      schemas: {
        ReleaseItem: {
          type: 'object',
          properties: {
            btih: { type: 'string', description: '40-char lowercase BitTorrent infohash.' },
            name: { type: 'string', description: 'Exact release filename.' },
            size: { type: 'integer', description: 'Total size in bytes.' },
            nyaa: { type: ['integer', 'null'], description: 'Nyaa.si view ID when listed on Nyaa.' },
            sukebei: { type: ['integer', 'null'], description: 'Sukebei view ID when listed on Sukebei.' },
            atId: { type: ['integer', 'null'], description: 'Anime Tosho release ID.' },
            nyaaTrusted: { type: ['boolean', 'null'], description: 'Trusted flag (true, false, or null if unknown).' },
            seeders: { type: ['integer', 'null'], description: 'Highest measured seeder count across trackers.' },
            downloads: { type: ['integer', 'null'], description: 'Highest measured completed download count.' },
            uploaded: { type: 'string', format: 'date-time', description: 'Upload timestamp.' },
            file: { type: 'string', description: 'Matched video filename inside the release.' },
            source: { type: 'array', items: { type: 'string' }, description: 'Sites where the release was seen.' },
            existence: {
              type: ['object', 'null'],
              properties: {
                status: { type: ['string', 'null'], enum: ['present', 'deleted', null] },
                checkedAt: { type: 'string', format: 'date-time' }
              }
            }
          }
        },
        EpisodeAnswer: {
          type: 'object',
          properties: {
            rowShape: { type: 'integer', example: 2, description: 'Payload schema version.' },
            build: { type: 'string', description: 'Index build identifier.' },
            anilistId: { type: 'integer', example: 154587, description: 'AniList anime ID.' },
            episode: { type: 'string', example: '1', description: 'Episode key.' },
            count: { type: 'integer', example: 2, description: 'Number of verified releases.' },
            deletedOnNyaa: { type: 'integer', example: 0, description: 'Count of removed listings excluded.' },
            releases: { type: 'array', items: { $ref: '#/components/schemas/ReleaseItem' }, description: 'Verified releases for this episode.' },
            possiblyInaccurate: { type: 'array', items: { type: 'object' }, description: 'Unconfirmed candidates set aside for manual review.' }
          }
        },
        LatestEvent: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Monotonically rising event ID.' },
            at: { type: 'string', format: 'date-time', description: 'Event timestamp.' },
            anilistId: { type: 'integer' },
            episode: { type: 'integer' },
            release: {
              type: 'object',
              properties: {
                btih: { type: 'string' },
                name: { type: 'string' },
                size: { type: 'integer' },
                nyaa: { type: ['integer', 'null'] },
                atId: { type: ['integer', 'null'] },
                nyaaTrusted: { type: ['boolean', 'null'] },
                uploaded: { type: 'string', format: 'date-time' },
                file: { type: 'string' }
              }
            }
          }
        },
        LatestFeed: {
          type: 'object',
          properties: {
            lastId: { type: 'integer', description: 'Latest event cursor.' },
            updatedAt: { type: 'string', format: 'date-time', description: 'Newest event timestamp.' },
            events: { type: 'array', items: { $ref: '#/components/schemas/LatestEvent' }, description: 'Up to 200 newest verified events.' }
          }
        },
        Scoreboard: {
          type: 'object',
          properties: {
            updatedAt: { type: 'string', format: 'date-time' },
            totals: {
              type: 'object',
              properties: {
                shows: { type: 'integer' },
                corrected: {
                  type: 'object',
                  properties: {
                    good: { type: 'integer' },
                    poor: { type: 'integer' }
                  }
                }
              }
            },
            malTop: { type: 'object' }
          }
        },
        HealthInfo: {
          type: 'object',
          properties: {
            build: { type: 'string' },
            commit: { type: 'string' },
            files: { type: 'integer' },
            updatedAt: { type: 'string', format: 'date-time' }
          }
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string', description: 'Human-readable error description.' },
            reason: { type: 'string', description: 'Machine-readable reason code (e.g. unknown-id, ambiguous, conflict).' },
            retryAfterSeconds: { type: 'integer', description: 'Suggested wait before retrying.' }
          }
        }
      }
    }
  }
}

/**
 * Fetch live `/openapi.json` from the index server, falling back to the built-in spec when unavailable.
 * @param {string} baseUrl
 */
export async function loadOpenApiSpec (baseUrl) {
  const base = String(baseUrl || 'https://anime.anithing.moe').replace(/\/+$/, '')
  try {
    const res = await fetch(`${base}/openapi.json`, { headers: { accept: 'application/json' } })
    if (res.ok) {
      const body = await res.json()
      if (body && typeof body === 'object' && body.paths && typeof body.paths === 'object') {
        return { spec: body, source: 'live' }
      }
    }
  } catch {}
  return { spec: buildBundledOpenApiSpec(base), source: 'bundled' }
}

/** Resolve an internal JSON Pointer `$ref` (`#/components/schemas/...`) safely. */
export function resolveSchema (spec, schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 8) return schema || null
  if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/')) {
    const parts = schema.$ref.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
    let cur = spec
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in cur) cur = cur[p]
      else return schema
    }
    return resolveSchema(spec, cur, depth + 1)
  }
  return schema
}

/** Format a JSON Schema type cleanly (`integer`, `string | null`, `array<object>`, enum values). */
export function schemaTypeLabel (spec, rawSchema) {
  const s = resolveSchema(spec, rawSchema)
  if (!s) return 'any'
  if (Array.isArray(s.enum) && s.enum.length) return s.enum.map((v) => JSON.stringify(v)).join(' | ')
  const t = Array.isArray(s.type) ? s.type.join(' | ') : (s.type || 'object')
  if (t === 'array' && s.items) {
    const itemType = schemaTypeLabel(spec, s.items)
    return `array<${itemType}>`
  }
  return s.format ? `${t} (${s.format})` : t
}

/**
 * Render a JSON Schema object as a readable, indented TypeScript/JSON-like object schema block
 * (resolving all nested `$ref`s recursively).
 */
export function formatSchemaObject (spec, rawSchema, indent = 0, depth = 0) {
  const s = resolveSchema(spec, rawSchema)
  if (!s || typeof s !== 'object') return 'any'
  if (depth > 5) return schemaTypeLabel(spec, s)
  const pad = '  '.repeat(indent)
  const inner = '  '.repeat(indent + 1)

  if (s.type === 'array' && s.items) {
    const item = resolveSchema(spec, s.items)
    if (item?.properties) {
      return `[\n${inner}${formatSchemaObject(spec, item, indent + 1, depth + 1)}\n${pad}]`
    }
    return `${schemaTypeLabel(spec, item)}[]`
  }

  if (s.properties && typeof s.properties === 'object') {
    const req = new Set(Array.isArray(s.required) ? s.required : [])
    const entries = Object.entries(s.properties)
    if (!entries.length) return '{}'
    const lines = entries.map(([key, prop]) => {
      const resolved = resolveSchema(spec, prop)
      const opt = req.size && !req.has(key) ? '?' : ''
      const val = (resolved?.properties || (resolved?.type === 'array' && resolveSchema(spec, resolved.items)?.properties))
        ? formatSchemaObject(spec, resolved, indent + 1, depth + 1)
        : schemaTypeLabel(spec, resolved)
      const note = resolved?.description && !val.includes('\n') ? `  // ${resolved.description}` : ''
      return `${inner}${key}${opt}: ${val}${note}`
    })
    return `{\n${lines.join('\n')}\n${pad}}`
  }

  return schemaTypeLabel(spec, s)
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete']

/**
 * Parse an OpenAPI 3.x document into flat, UI-ready tags and endpoint descriptors.
 * @param {any} spec
 * @param {string} fallbackBase
 */
export function parseOpenApiSpec (spec, fallbackBase = 'https://anime.anithing.moe') {
  const baseUrl = String(spec?.servers?.[0]?.url || fallbackBase).replace(/\/+$/, '')
  const endpoints = []
  const tagOrder = new Map()
  const tags = Array.isArray(spec?.tags) ? spec.tags.map((t, i) => { tagOrder.set(t.name, i); return { name: t.name, description: t.description || '' } }) : []

  for (const [pathStr, pathItem] of Object.entries(spec?.paths || {})) {
    if (!pathItem || typeof pathItem !== 'object') continue
    const sharedParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : []
    for (const method of HTTP_METHODS) {
      const op = pathItem[method]
      if (!op || typeof op !== 'object') continue
      const params = [...sharedParams, ...(Array.isArray(op.parameters) ? op.parameters : [])].map((p) => {
        const resolved = resolveSchema(spec, p)
        const schema = resolveSchema(spec, resolved?.schema)
        const example = resolved?.example ?? schema?.example ?? schema?.default ?? (Array.isArray(schema?.enum) ? schema.enum[0] : undefined)
        return {
          name: String(resolved?.name || ''),
          in: String(resolved?.in || 'query'),
          required: !!resolved?.required,
          description: String(resolved?.description || ''),
          type: schemaTypeLabel(spec, schema),
          example: example != null ? String(example) : ''
        }
      })

      const responses = Object.entries(op.responses || {}).map(([code, r]) => {
        const contentEntries = Object.entries(r?.content || {})
        const primary = contentEntries[0] || null
        const contentType = primary ? primary[0] : ''
        const mediaObj = primary ? primary[1] : null
        const schemaText = mediaObj?.schema ? formatSchemaObject(spec, mediaObj.schema) : ''
        let exampleText = ''
        if (mediaObj?.example !== undefined) {
          exampleText = typeof mediaObj.example === 'string'
            ? mediaObj.example
            : JSON.stringify(mediaObj.example, null, 2)
        }
        const headers = Object.entries(r?.headers || {}).map(([hName, hVal]) => ({
          name: hName,
          description: String(hVal?.description || ''),
          type: schemaTypeLabel(spec, hVal?.schema)
        }))
        return {
          code,
          description: String(r?.description || ''),
          contentType,
          headers,
          schemaText,
          exampleText
        }
      })

      const opTags = Array.isArray(op.tags) && op.tags.length ? op.tags : ['General']
      for (const tn of opTags) {
        if (!tagOrder.has(tn)) {
          tagOrder.set(tn, tags.length)
          tags.push({ name: tn, description: '' })
        }
      }

      endpoints.push({
        id: `${method}:${pathStr}`,
        method: method.toUpperCase(),
        path: pathStr,
        operationId: op.operationId || `${method}_${pathStr}`,
        summary: String(op.summary || pathStr),
        description: String(op.description || ''),
        tags: opTags,
        parameters: params,
        responses
      })
    }
  }

  return {
    title: String(spec?.info?.title || 'Anime Release Index API'),
    version: String(spec?.info?.version || '1.0.0'),
    openapiVersion: String(spec?.openapi || '3.1.0'),
    summary: String(spec?.info?.summary || ''),
    description: String(spec?.info?.description || ''),
    baseUrl,
    tags,
    endpoints
  }
}

/** Materialize a concrete URL from an endpoint template + parameter values map. */
export function buildEndpointUrl (baseUrl, endpoint, values = {}) {
  const base = String(baseUrl || '').replace(/\/+$/, '')
  let pathStr = endpoint.path
  const query = new URLSearchParams()
  for (const p of endpoint.parameters || []) {
    const raw = values[p.name] !== undefined ? String(values[p.name]).trim() : (p.required ? p.example : '')
    if (p.in === 'path') {
      pathStr = pathStr.replace(`{${p.name}}`, encodeURIComponent(raw || p.example || `{${p.name}}`))
    } else if (p.in === 'query' && raw) {
      query.set(p.name, raw)
    }
  }
  const qs = query.toString()
  return `${base}${pathStr}${qs ? `?${qs}` : ''}`
}

/** Generate clean `curl` and `fetch()` snippets for an endpoint. */
export function endpointSnippets (baseUrl, endpoint, values = {}) {
  const url = buildEndpointUrl(baseUrl, endpoint, values)
  const isXml = endpoint.path.endsWith('.xml') || endpoint.path.startsWith('/torznab')
  return {
    curl: `curl -s "${url}"`,
    js: `const res = await fetch(${JSON.stringify(url)})\nconst data = await res.${isXml ? 'text()' : 'json()'}`
  }
}
