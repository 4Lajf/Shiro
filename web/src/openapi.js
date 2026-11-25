/**
 * OpenAPI 3.1.0 loader, parser, and fallback spec for the standalone Anime Release Index API & RSS page.
 * Fetches live `${baseUrl}/openapi.json` first and falls back to the synced OpenAPI 3.1.0 spec when unavailable.
 */

export function buildBundledOpenApiSpec (origin = 'https://anime.anithing.moe') {
  const base = String(origin || 'https://anime.anithing.moe').replace(/\/+$/, '')
  return {
    openapi: '3.1.0',
    info: {
      title: 'Anime Release Index API',
      version: '1.0.0',
      summary: 'Verified anime episode releases, client-side ranking lists, website mirrors, RSS 2.0, and Torznab 1.3.',
      description: 'Open, no-auth HTTP API serving verified anime torrent and Usenet releases keyed by AniList, MyAnimeList, or AniDB ID. All GET routes return Access-Control-Allow-Origin: * and never store or log caller IPs.'
    },
    servers: [{ url: base, description: 'Anime Release Index' }],
    tags: [
      { name: 'Releases', description: 'Per-episode verified release files and complete client-ranking lists.' },
      { name: 'Ranking', description: 'On-demand ranking and episode judgement queue endpoints.' },
      { name: 'Mirrors & Swarm', description: 'Direct-download website mirrors, listing existence checks, and seeder counts.' },
      { name: 'RSS & Torznab', description: 'RSS 2.0 feeds and Torznab 1.3 XML API for Sonarr, Radarr, Prowlarr, and torrent clients.' },
      { name: 'Feeds & Health', description: 'Recent verified arrivals, broadcast schedules, coverage scoreboard, and health.' }
    ],
    paths: {
      '/anime/anilist/{id}/{ep}.json': {
        get: {
          tags: ['Releases'],
          operationId: 'getAnilistEpisode',
          summary: 'Get verified releases for an AniList episode',
          description: 'Returns the verified releases judged for (anilistId, episode). Episodes not judged yet are judged on demand or return 404 naming POST /requests. Cached public, max-age=60, stale-while-revalidate=300.',
          parameters: [
            { name: 'id', in: 'path', required: true, description: 'AniList anime ID.', schema: { type: 'integer', minimum: 1 }, example: 154587 },
            { name: 'ep', in: 'path', required: true, description: 'Episode number (1-based).', schema: { type: 'integer', minimum: 1 }, example: 1 }
          ],
          responses: {
            200: { description: 'Verified episode release payload.', content: { 'application/json': { schema: { $ref: '#/components/schemas/EpisodeAnswer' } } } },
            404: { description: 'Episode not judged yet (or currently being written).', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
            429: { description: 'Per-client read or judgement rate limit exceeded.' }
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
              content: { 'application/json': { schema: { $ref: '#/components/schemas/EpisodeAnswer' } } }
            },
            404: { description: 'Unknown, ambiguous, or conflicting MAL ID, or episode unjudged.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } }
          }
        }
      },
      '/anime/anidb/{aid}/{ep}.json': {
        get: {
          tags: ['Releases'],
          operationId: 'getAnidbEpisode',
          summary: 'Get verified releases by AniDB ID',
          description: 'Maps an AniDB anime ID and regular episode number through the catalog numbering (including split cours and offset continuations) to the corresponding AniList entry and episode.',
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
              content: { 'application/json': { schema: { $ref: '#/components/schemas/EpisodeAnswer' } } }
            },
            404: { description: 'AniDB ID or episode outside mapped AniList entries.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } }
          }
        }
      },
      '/anime/anilist/{id}/{ep}.list.json': {
        get: {
          tags: ['Releases'],
          operationId: 'getEpisodeListFile',
          summary: 'Get complete episode release list for client-side ranking',
          description: 'Static gzip-compressed complete release list containing all discovered candidates, server proofs, default ordering, and swarm facts so clients can re-rank locally with zero extra server requests.',
          parameters: [
            { name: 'id', in: 'path', required: true, description: 'AniList anime ID.', schema: { type: 'integer', minimum: 1 }, example: 154587 },
            { name: 'ep', in: 'path', required: true, description: 'Episode number.', schema: { type: 'integer', minimum: 1 }, example: 1 }
          ],
          responses: {
            200: { description: 'Complete episode list file (always served gzip-compressed).', content: { 'application/json': { schema: { type: 'object' } } } },
            404: { description: 'No complete list file written for this episode yet.' }
          }
        }
      },
      '/rank': {
        post: {
          tags: ['Ranking'],
          operationId: 'rankEpisode',
          summary: 'Rank an episode with custom preferences',
          description: 'Computes the sectioned release list (recommended, unmeasured, usenet, private, foreign, possible, dead, raw) and top pick using optional resolution, size, group, and language preferences. Accepts anilistId, malId, or anidbId.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/RankRequest' },
                example: { anilistId: 154587, episode: 1, prefs: { resolution: '1080', size: 'standard' } }
              }
            }
          },
          responses: {
            200: { description: 'Ranked release sections and top pick.', content: { 'application/json': { schema: { $ref: '#/components/schemas/RankResponse' } } } },
            400: { description: 'Invalid preferences or body.' },
            404: { description: 'No grab target or crosswalk mismatch.' },
            429: { description: 'Too many concurrent rank requests.' },
            503: { description: 'Episode still being looked up (lookingUp: true) or publish guard active.' }
          }
        }
      },
      '/requests': {
        post: {
          tags: ['Ranking'],
          operationId: 'requestEpisode',
          summary: 'Queue an episode for on-demand judgement',
          description: 'Returns 200 immediately if the episode is already judged, or 202 with queue position, estimated wait, and the static episode file URL to poll.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['episode'],
                  properties: {
                    anilistId: { type: 'integer', minimum: 1, description: 'AniList anime ID.' },
                    malId: { type: 'integer', minimum: 1, description: 'MyAnimeList anime ID.' },
                    anidbId: { type: 'integer', minimum: 1, description: 'AniDB anime ID.' },
                    episode: { type: 'integer', minimum: 1, description: '1-based episode number.' }
                  }
                },
                example: { anilistId: 154587, episode: 1 }
              }
            }
          },
          responses: {
            200: { description: 'Episode already judged.' },
            202: { description: 'Queued for judgement; includes queue, retryAfterSeconds, and poll URL.' },
            429: { description: 'Per-client request limit (20/min, burst 40) or queue full.' }
          }
        }
      },
      '/releases/{btih}/mirrors': {
        get: {
          tags: ['Mirrors & Swarm'],
          operationId: 'getReleaseMirrors',
          summary: 'Get direct-download website mirrors for a release',
          description: 'Looks up direct-download host mirrors (Gofile, KrakenFiles, Pixeldrain, etc.) via Anime Tosho for a 40-char torrent infohash, cached for 7 days. Refuses with 410 if Nyaa deleted the upload.',
          parameters: [
            { name: 'btih', in: 'path', required: true, description: 'Lowercase 40-character hex BitTorrent infohash.', schema: { type: 'string', pattern: '^[a-f0-9]{40}$' }, example: '0123456789abcdef0123456789abcdef01234567' }
          ],
          responses: {
            200: { description: 'Mirror links and optional Anime Tosho view page.', content: { 'application/json': { schema: { $ref: '#/components/schemas/MirrorsResponse' } } } },
            202: { description: 'Uncached lookup still running; retry after Retry-After seconds.' },
            404: { description: 'Release not served by the index.' },
            410: { description: 'Listing was removed on Nyaa; no mirrors returned.' },
            429: { description: 'Daily or burst lookup cap reached.' },
            502: { description: 'Anime Tosho upstream unavailable.' }
          }
        }
      },
      '/releases/{btih}/existence': {
        get: {
          tags: ['Mirrors & Swarm'],
          operationId: 'getReleaseExistence',
          summary: 'Check whether a release listing still exists on Nyaa',
          description: 'Returns the latest Nyaa listing check (present, deleted, or null if not on Nyaa), rechecking automatically if older than maxAge seconds.',
          parameters: [
            { name: 'btih', in: 'path', required: true, description: '40-char hex infohash.', schema: { type: 'string', pattern: '^[a-f0-9]{40}$' } },
            { name: 'maxAge', in: 'query', required: false, description: 'Maximum cache age in seconds (default 600).', schema: { type: 'integer', minimum: 0, maximum: 2592000, default: 600 }, example: 600 }
          ],
          responses: {
            200: { description: 'Listing existence check result.' },
            404: { description: 'Release not served by the index.' }
          }
        }
      },
      '/releases/{btih}/seeders': {
        get: {
          tags: ['Mirrors & Swarm'],
          operationId: 'getReleaseSeeders',
          summary: 'Get latest client-shared seeder count',
          parameters: [
            { name: 'btih', in: 'path', required: true, description: '40-char hex infohash.', schema: { type: 'string', pattern: '^[a-f0-9]{40}$' } }
          ],
          responses: {
            200: { description: 'Latest shared seeder observation.' },
            404: { description: 'No shared count recorded.' }
          }
        },
        post: {
          tags: ['Mirrors & Swarm'],
          operationId: 'postReleaseSeeders',
          summary: 'Submit a freshly measured seeder count',
          description: 'Records an app-measured seeder count for a served release (triggers an earlier server re-scrape; never overwrites verified tracker scrapes). Limited to 120/min per client.',
          parameters: [
            { name: 'btih', in: 'path', required: true, description: '40-char hex infohash.', schema: { type: 'string', pattern: '^[a-f0-9]{40}$' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['seeders'],
                  properties: {
                    seeders: { type: 'integer', minimum: 0, description: 'Measured seeder count.' },
                    leechers: { type: ['integer', 'null'], minimum: 0, description: 'Optional leecher count.' },
                    downloads: { type: ['integer', 'null'], minimum: 0, description: 'Optional completed downloads.' },
                    checkedAt: { type: 'string', format: 'date-time', description: 'ISO-8601 observation time.' }
                  }
                },
                example: { seeders: 142, downloads: 1840 }
              }
            }
          },
          responses: {
            200: { description: 'Seeder observation accepted.' },
            404: { description: 'Release not served.' },
            429: { description: 'Rate limit exceeded.' }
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
            200: { description: 'RSS 2.0 XML document.', content: { 'application/rss+xml': { schema: { type: 'string' } } } },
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
            200: { description: 'Torznab XML (<caps>, <rss>, or <error>).', content: { 'application/rss+xml': { schema: { type: 'string' } }, 'application/xml': { schema: { type: 'string' } } } }
          }
        }
      },
      '/latest.json': {
        get: {
          tags: ['Feeds & Health'],
          operationId: 'getLatestEvents',
          summary: 'Newest 200 verified release events (JSON feed)',
          description: 'Returns the newest 200 instant verified arrivals plus recent answer-changed and release-removed notices. Cached public, max-age=60.',
          responses: {
            200: { description: 'Event list with rising id and updatedAt.', content: { 'application/json': { schema: { $ref: '#/components/schemas/LatestFeed' } } } }
          }
        }
      },
      '/scoreboard.json': {
        get: {
          tags: ['Feeds & Health'],
          operationId: 'getScoreboard',
          summary: 'Coverage scoreboard across indexed shows',
          description: 'Nightly aggregate coverage counts (totals.shows, totals.corrected, and top-1,000 delivery share). Cached public, max-age=300.',
          responses: {
            200: { description: 'Coverage metrics JSON.' },
            404: { description: 'Scoreboard not generated yet.' }
          }
        }
      },
      '/syoboi.json': {
        get: {
          tags: ['Feeds & Health'],
          operationId: 'getSyoboiSchedule',
          summary: 'Japanese TV broadcast listings for airing shows',
          description: 'Syoboi Calendar broadcast programmes keyed by AniList ID (21 days back to 16 days ahead), refreshed every 3 hours. Cached public, max-age=600.',
          responses: {
            200: { description: 'Programmes keyed by AniList ID.' },
            404: { description: 'Not populated yet.' }
          }
        }
      },
      '/schedule/delays.json': {
        get: {
          tags: ['Feeds & Health'],
          operationId: 'getScheduleDelays',
          summary: 'Current anime broadcast and subtitle delays',
          description: 'Current episode delays sourced hourly from AnimeSchedule.net, keyed by AniList ID. Cached public, max-age=600.',
          responses: {
            200: { description: 'Active episode delays.' },
            404: { description: 'Delay feed not configured.' }
          }
        }
      },
      '/health.json': {
        get: {
          tags: ['Feeds & Health'],
          operationId: 'getHealthFile',
          summary: 'Published index build metadata',
          responses: {
            200: { description: 'Static build metadata (build ID, commit, file count).' }
          }
        }
      },
      '/healthz': {
        get: {
          tags: ['Feeds & Health'],
          operationId: 'getHealthz',
          summary: 'Live server health probe',
          responses: {
            200: { description: 'Index process and poll loop healthy.' },
            503: { description: 'Starting or reporting degraded checks.' }
          }
        }
      },
      '/openapi.json': {
        get: {
          tags: ['Feeds & Health'],
          operationId: 'getOpenApiSpec',
          summary: 'OpenAPI 3.1.0 machine-readable specification',
          description: 'Returns this OpenAPI 3.1.0 document as JSON for SDK generation, Postman/Insomnia import, and automated tooling.',
          responses: {
            200: { description: 'OpenAPI 3.1.0 JSON specification.', content: { 'application/json': { schema: { type: 'object' } } } }
          }
        }
      }
    },
    components: {
      schemas: {
        EpisodeAnswer: {
          type: 'object',
          properties: {
            rowShape: { type: 'integer', example: 2, description: 'Payload schema revision.' },
            anilistId: { type: 'integer', example: 154587, description: 'AniList anime ID.' },
            episode: { type: 'string', example: '1', description: 'Episode key.' },
            count: { type: 'integer', example: 12, description: 'Count of verified releases.' },
            deletedOnNyaa: { type: 'integer', example: 0, description: 'Removed listings excluded from releases.' },
            releases: { type: 'array', description: 'Verified releases with btih, name, size, nyaa/sukebei/atId, nyaaTrusted, seeders, downloads, uploaded, source.', items: { type: 'object' } },
            possiblyInaccurate: { type: 'array', description: 'Unconfirmed candidates set aside for manual review.', items: { type: 'object' } }
          }
        },
        RankRequest: {
          type: 'object',
          required: ['episode'],
          properties: {
            anilistId: { type: 'integer', minimum: 1, description: 'AniList anime ID (provide exactly one of anilistId, malId, anidbId).' },
            malId: { type: 'integer', minimum: 1, description: 'MyAnimeList anime ID.' },
            anidbId: { type: 'integer', minimum: 1, description: 'AniDB anime ID.' },
            episode: { type: 'integer', minimum: 1, description: '1-based episode number.' },
            prefs: { type: 'object', description: 'Optional ranking preferences (resolution, size, groups, blacklist, allowUntrusted, allowRemake).' }
          }
        },
        RankResponse: {
          type: 'object',
          properties: {
            anilistId: { type: 'integer', description: 'Resolved AniList anime ID.' },
            episode: { type: 'integer', description: 'Resolved episode number.' },
            sections: { type: 'object', description: 'Sectioned rows: recommended, unmeasured, usenet, private, foreign, possible, dead, raw.' },
            pick: { type: ['object', 'null'], description: 'Top recommended release pick for the given preferences.' },
            hiddenRevisions: { type: 'integer', description: 'Count of older revisions from the same groups collapsed.' },
            resolution: { type: ['object', 'null'], description: 'Resolution filter outcome (wanted, matched, relaxed).' }
          }
        },
        MirrorsResponse: {
          type: 'object',
          properties: {
            btih: { type: 'string', description: '40-char lowercase infohash.' },
            source: { type: 'string', example: 'animetosho', description: 'Mirror provider.' },
            found: { type: 'boolean', description: 'Whether any direct mirror links were found.' },
            mirrors: { type: 'array', description: 'Direct-download mirror entries ({ label, host, url }).', items: { type: 'object' } },
            viewPage: { type: ['object', 'null'], description: 'Optional Anime Tosho listing page reference ({ url, fetched, reason }).' },
            cached: { type: 'boolean', description: 'Whether served from cache.' }
          }
        },
        LatestFeed: {
          type: 'object',
          properties: {
            lastId: { type: 'integer', description: 'Monotonically increasing event cursor.' },
            updatedAt: { type: 'string', format: 'date-time', description: 'Newest event timestamp.' },
            events: { type: 'array', description: 'Up to 200 newest verified arrival, answer-changed, and release-removed events.', items: { type: 'object' } }
          }
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string', description: 'Plain error explanation.' },
            reason: { type: 'string', description: 'Machine-readable reason code (e.g. unknown-id, ambiguous, conflict).' },
            retryAfterSeconds: { type: 'integer', description: 'Suggested wait before retrying.' }
          }
        }
      }
    }
  }
}

/**
 * Fetch live `/openapi.json` from the index server, falling back to the synced OpenAPI 3.1.0 spec.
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
  if (!schema || typeof schema !== 'object' || depth > 6) return schema || null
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

/** Extract top-level property rows from an object schema for clean table display. */
export function schemaFields (spec, rawSchema) {
  const s = resolveSchema(spec, rawSchema)
  if (!s || typeof s !== 'object' || !s.properties) return []
  const req = new Set(Array.isArray(s.required) ? s.required : [])
  return Object.entries(s.properties).map(([name, prop]) => {
    const resolved = resolveSchema(spec, prop)
    return {
      name,
      type: schemaTypeLabel(spec, resolved),
      required: req.has(name),
      description: String(resolved?.description || '')
    }
  })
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

      const jsonReq = op.requestBody?.content?.['application/json'] || null
      const requestBody = jsonReq
        ? {
            required: !!op.requestBody?.required,
            fields: schemaFields(spec, jsonReq.schema),
            example: jsonReq.example ? JSON.stringify(jsonReq.example, null, 2) : ''
          }
        : null

      const responses = Object.entries(op.responses || {}).map(([code, r]) => {
        const jsonContent = r?.content?.['application/json']
        const contentTypes = Object.keys(r?.content || {})
        const headers = Object.entries(r?.headers || {}).map(([hName, hVal]) => ({
          name: hName,
          description: String(hVal?.description || ''),
          type: schemaTypeLabel(spec, hVal?.schema)
        }))
        return {
          code,
          description: String(r?.description || ''),
          contentTypes,
          headers,
          fields: jsonContent ? schemaFields(spec, jsonContent.schema) : []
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
        requestBody,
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
  if (endpoint.method === 'POST') {
    const body = endpoint.requestBody?.example || '{}'
    const oneLine = body.replace(/\s+/g, ' ').trim()
    return {
      curl: `curl -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -d '${oneLine}'`,
      js: `const res = await fetch(${JSON.stringify(url)}, {\n  method: 'POST',\n  headers: { 'Content-Type': 'application/json' },\n  body: JSON.stringify(${body})\n})\nconst data = await res.json()`
    }
  }
  const isXml = endpoint.path.endsWith('.xml') || endpoint.path.startsWith('/torznab')
  return {
    curl: `curl -s "${url}"`,
    js: `const res = await fetch(${JSON.stringify(url)})\nconst data = await res.${isXml ? 'text()' : 'json()'}`
  }
}
