/**
 * Selftest for `common/modules/remoteServer/adapters.js`:
 * - Auto-detection of Shiro PC, Jellyfin, Emby, Plex, WebDAV, and HTTP Directory servers
 * - Jellyfin/Emby sign-in, ProviderIds AniList mapping, title fallback, and external subtitle URLs
 * - Plex library sections, Guid AniList mapping, direct Part streaming, and external subtitles
 * - WebDAV XML 207 Multi-Status parsing, bounded recursive crawl, Basic Auth, and sibling subtitles
 * - HTTP Directory (Nginx/Caddy/rclone) link parsing, parent escape protection, and sibling subtitles
 * - Safe episode IDs compatible with offline cache (`^[A-Za-z0-9_-]{1,128}$`)
 *
 * Run: node --experimental-default-type=module common/modules/remoteServer/adapters.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  encodeBasicAuth,
  parseWebDavPropfindXml,
  parseHttpIndexLinks,
  detectServerProtocol,
  authenticateJellyfin,
  testExternalServer,
  fetchExternalLibrary
} from './adapters.js'
import { normalizeRemoteServerConfig, remoteServerConfigured, remoteServerDisplayLabel, takesDetectedMode } from './protocol.js'

const SAFE_ID_RX = /^[A-Za-z0-9_-]{1,128}$/

// 1. Protocol config & configured checks across all modes
assert.equal(remoteServerConfigured({ enabled: true, mode: 'webdav', url: 'http://192.168.1.50:5005/anime' }), true)
assert.equal(remoteServerConfigured({ enabled: true, mode: 'http-index', url: 'http://192.168.1.50:8080/anime' }), true)
assert.equal(remoteServerConfigured({ enabled: true, mode: 'jellyfin', url: 'http://192.168.1.50:8096', token: '' }), false)
assert.equal(remoteServerConfigured({ enabled: true, mode: 'jellyfin', url: 'http://192.168.1.50:8096', token: 'jf-key' }), true)
assert.equal(remoteServerConfigured({ enabled: true, mode: 'plex', url: 'http://192.168.1.50:32400', token: 'plex-tok' }), true)
assert.equal(remoteServerDisplayLabel({ mode: 'jellyfin' }), 'Jellyfin')
assert.equal(remoteServerDisplayLabel({ mode: 'plex', serverName: 'Living Room Plex' }), 'Living Room Plex')
assert.equal(remoteServerDisplayLabel({ mode: 'webdav' }), 'WebDAV')
assert.equal(normalizeRemoteServerConfig({ mode: 'webdav', username: 'nas', password: 'secret' }).username, 'nas')

// 2. Basic Auth encoding
assert.equal(encodeBasicAuth('admin', 'p@ss'), `Basic ${Buffer.from('admin:p@ss').toString('base64')}`)
assert.equal(encodeBasicAuth('', ''), '')

// 3. Auto-detect Jellyfin
{
  const det = await detectServerProtocol('http://192.168.1.50:8096', {
    requestFn: async (url) => {
      if (url.endsWith('/System/Info/Public')) {
        return { ok: true, status: 200, headers: {}, text: JSON.stringify({ ServerName: 'Home Jellyfin', ProductName: 'Jellyfin Server', Version: '10.10.3' }) }
      }
      return { ok: false, status: 404, headers: {}, text: '' }
    }
  })
  assert.equal(det.ok, true)
  assert.equal(det.mode, 'jellyfin')
  assert.equal(det.serverName, 'Home Jellyfin')
}

// 4. Auto-detect Plex
{
  const det = await detectServerProtocol('http://192.168.1.50:32400', {
    requestFn: async (url) => {
      if (url.endsWith('/identity')) {
        return { ok: true, status: 200, headers: { 'x-plex-protocol': '1.0' }, text: JSON.stringify({ MediaContainer: { machineIdentifier: 'abc123', friendlyName: 'NAS Plex' } }) }
      }
      return { ok: false, status: 404, headers: {}, text: '' }
    }
  })
  assert.equal(det.ok, true)
  assert.equal(det.mode, 'plex')
  assert.equal(det.serverName, 'NAS Plex')
}

// 5. Auto-detect WebDAV
{
  const det = await detectServerProtocol('http://192.168.1.50:5005/anime', {
    requestFn: async (url, opts) => {
      if (opts?.method === 'PROPFIND') {
        return { ok: true, status: 207, headers: { dav: '1,2' }, text: '<d:multistatus xmlns:d="DAV:"></d:multistatus>' }
      }
      return { ok: false, status: 404, headers: {}, text: '' }
    }
  })
  assert.equal(det.ok, true)
  assert.equal(det.mode, 'webdav')
}

// 5b. A server that only asks for a password can be WebDAV or a web file folder: a first set-up gets a type, a working one keeps its own
{
  const locked = await detectServerProtocol('http://192.168.1.50:8080/anime', { requestFn: async () => ({ ok: false, status: 401, headers: { 'www-authenticate': 'Basic realm="nas"' }, text: '' }) })
  const cfg = (mode, modeChosen) => normalizeRemoteServerConfig({ mode, modeChosen })
  assert.equal(locked.mode, 'webdav')
  assert.equal(takesDetectedMode(cfg('pc'), locked), true, 'first set-up')
  assert.equal(takesDetectedMode(cfg('http-index'), locked), false)
  assert.equal(takesDetectedMode(cfg('http-index', true), locked, { isAsked: true }), false)
  const plex = { ok: true, mode: 'plex' }
  assert.equal(takesDetectedMode(cfg('http-index'), plex), true)
  assert.equal(takesDetectedMode(cfg('jellyfin', true), plex), false, 'picked by hand')
  assert.equal(takesDetectedMode(cfg('jellyfin', true), plex, { isAsked: true }), true)
  assert.equal(takesDetectedMode(cfg('pc'), { ok: false }), false)
}

// 6. Jellyfin authentication + library fetch (ProviderIds + title fallback + external subs)
{
  const auth = await authenticateJellyfin({
    baseUrl: 'http://nas:8096',
    mode: 'jellyfin',
    username: 'alice',
    password: 'pw',
    requestFn: async (url, opts) => {
      if (url.endsWith('/Users/AuthenticateByName') && opts?.method === 'POST') {
        return { ok: true, status: 200, headers: {}, text: JSON.stringify({ AccessToken: 'tok-jf-1', User: { Id: 'u1' } }) }
      }
      if (url.endsWith('/System/Info/Public')) {
        return { ok: true, status: 200, headers: {}, text: JSON.stringify({ ServerName: 'Alice NAS' }) }
      }
      return { ok: false, status: 404, headers: {}, text: '' }
    }
  })
  assert.equal(auth.ok, true)
  assert.equal(auth.token, 'tok-jf-1')
  assert.equal(auth.userId, 'u1')
  assert.equal(auth.serverName, 'Alice NAS')

  const eps = await fetchExternalLibrary(
    { mode: 'jellyfin', url: 'http://nas:8096', token: 'tok-jf-1', userId: 'u1' },
    {
      requestFn: async (url) => {
        if (url.includes('IncludeItemTypes=Series')) {
          return { ok: true, status: 200, headers: {}, text: JSON.stringify({ Items: [{ Id: 's1', ProviderIds: { AniList: '154587' } }] }) }
        }
        return {
          ok: true,
          status: 200,
          headers: {},
          text: JSON.stringify({
            Items: [
              {
                Id: 'ep1',
                Type: 'Episode',
                SeriesId: 's1',
                SeriesName: 'Frieren',
                IndexNumber: 4,
                Path: '/anime/Frieren/Frieren - 04.mkv',
                MediaSources: [{
                  Id: 'src1',
                  Size: 900_000_000,
                  MediaStreams: [{ Type: 'Subtitle', IsExternal: true, Index: 2, Codec: 'ass', DisplayTitle: 'English' }]
                }]
              },
              {
                Id: 'ep2',
                Type: 'Episode',
                SeriesName: 'Dandadan',
                IndexNumber: 2,
                Path: '/anime/Dandadan/Dandadan - 02.mkv',
                MediaSources: [{ Id: 'src2', Size: 700_000_000 }]
              }
            ]
          })
        }
      },
      resolveMedia: async ({ title, episode }) => (title === 'Dandadan' ? { mediaId: 171018, episode } : null)
    }
  )
  assert.equal(eps.length, 2)
  assert.equal(eps[0].anilistId, 154587)
  assert.equal(eps[0].episode, 4)
  assert.ok(SAFE_ID_RX.test(eps[0].id))
  assert.match(eps[0].streamUrl, /\/Videos\/ep1\/stream\?static=true/)
  assert.equal(eps[0].subtitles.length, 1)
  assert.match(eps[0].subtitles[0].url, /Subtitles\/2\/Stream\.ass/)
  assert.equal(eps[1].anilistId, 171018)
  assert.equal(eps[1].episode, 2)
}

// 7. Plex library fetch (Guid AniList + direct Part stream + subtitle)
{
  const eps = await fetchExternalLibrary(
    { mode: 'plex', url: 'http://nas:32400', token: 'px-secret' },
    {
      requestFn: async (url) => {
        if (url.endsWith('/library/sections')) {
          return { ok: true, status: 200, headers: {}, text: JSON.stringify({ MediaContainer: { Directory: [{ key: '2', type: 'show' }] } }) }
        }
        return {
          ok: true,
          status: 200,
          headers: {},
          text: JSON.stringify({
            MediaContainer: {
              Metadata: [{
                ratingKey: '9912',
                grandparentTitle: 'Steins;Gate',
                index: 1,
                addedAt: 1700000000,
                Guid: [{ id: 'anilist://9253' }],
                Media: [{
                  Part: [{
                    key: '/library/parts/55/1700/file.mkv',
                    file: '/media/Steins;Gate - 01.mkv',
                    size: 1_200_000_000,
                    Stream: [{ streamType: 3, key: '/library/streams/88', codec: 'ass', displayTitle: 'English' }]
                  }]
                }]
              }]
            }
          })
        }
      }
    }
  )
  assert.equal(eps.length, 1)
  assert.equal(eps[0].anilistId, 9253)
  assert.equal(eps[0].episode, 1)
  assert.ok(SAFE_ID_RX.test(eps[0].id))
  assert.match(eps[0].streamUrl, /\/library\/parts\/55\/1700\/file\.mkv\?download=1&X-Plex-Token=px-secret/)
  assert.equal(eps[0].subtitles.length, 1)
}

// 8. WebDAV XML parsing + crawl + sibling subtitle matching + Basic Auth
{
  const rootXml = `<?xml version="1.0" encoding="utf-8"?>
  <D:multistatus xmlns:D="DAV:">
    <D:response><D:href>/anime/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
    <D:response><D:href>/anime/Frieren/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
  </D:multistatus>`
  const subXml = `<?xml version="1.0" encoding="utf-8"?>
  <d:multistatus xmlns:d="DAV:">
    <d:response><d:href>/anime/Frieren/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
    <d:response><d:href>/anime/Frieren/%5BSubsPlease%5D%20Frieren%20-%2005.mkv</d:href><d:propstat><d:prop><d:getcontentlength>1048576000</d:getcontentlength><d:getlastmodified>Mon, 01 Dec 2025 12:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>
    <d:response><d:href>/anime/Frieren/%5BSubsPlease%5D%20Frieren%20-%2005.en.ass</d:href><d:propstat><d:prop><d:getcontentlength>42000</d:getcontentlength></d:prop></d:propstat></d:response>
  </d:multistatus>`

  const parsed = parseWebDavPropfindXml(subXml, 'http://nas:5005/anime/Frieren/')
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].name, '[SubsPlease] Frieren - 05.mkv')

  let sawAuth = false
  const eps = await fetchExternalLibrary(
    { mode: 'webdav', url: 'http://nas:5005/anime', username: 'u', password: 'p' },
    {
      requestFn: async (url, opts) => {
        if (opts?.headers?.Authorization?.startsWith('Basic ')) sawAuth = true
        if (url.endsWith('/anime/')) return { ok: true, status: 207, headers: {}, text: rootXml }
        return { ok: true, status: 207, headers: {}, text: subXml }
      },
      resolveMedia: async ({ filename }) => (filename.includes('05') ? { mediaId: 154587, episode: 5 } : null)
    }
  )
  assert.equal(sawAuth, true)
  assert.equal(eps.length, 1)
  assert.equal(eps[0].anilistId, 154587)
  assert.equal(eps[0].episode, 5)
  assert.ok(SAFE_ID_RX.test(eps[0].id))
  assert.equal(eps[0].subtitles.length, 1)
  assert.equal(eps[0].subtitles[0].ext, 'ass')
}

// 9. HTTP Directory Index parsing (blocks ../ escape, query sort links, external links) + crawl
{
  const html = `<html><body>
    <a href="../">Parent Directory</a>
    <a href="?C=N;O=D">Name</a>
    <a href="https://evil.example/a.mkv">External</a>
    <a href="Episode%2001.mkv">Episode 01.mkv</a>
    <a href="Episode%2001.srt">Episode 01.srt</a>
  </body></html>`
  const links = parseHttpIndexLinks(html, 'http://nas:8080/anime/Frieren/')
  assert.equal(links.length, 2)
  assert.equal(links[0].name, 'Episode 01.mkv')
  assert.equal(links[1].name, 'Episode 01.srt')

  const t = await testExternalServer(
    { mode: 'http-index', url: 'http://nas:8080/anime/Frieren/' },
    { requestFn: async () => ({ ok: true, status: 200, headers: {}, text: html }) }
  )
  assert.equal(t.ok, true)

  const eps = await fetchExternalLibrary(
    { mode: 'http-index', url: 'http://nas:8080/anime/Frieren/' },
    {
      requestFn: async () => ({ ok: true, status: 200, headers: {}, text: html }),
      resolveMedia: async ({ folder, filename }) => (folder === 'Frieren' && filename.includes('01') ? { mediaId: 154587, episode: 1 } : null)
    }
  )
  assert.equal(eps.length, 1)
  assert.equal(eps[0].subtitles.length, 1)
  assert.ok(SAFE_ID_RX.test(eps[0].id))
}

// 9b. Plex and Emby only number their items: the same number on another server is another ID, on the backup address the same one
for (const mode of ['plex', 'emby']) {
  const requestFn = async (url) => ({
    ok: true,
    status: 200,
    headers: {},
    text: JSON.stringify(url.endsWith('/library/sections')
      ? { MediaContainer: { Directory: [{ key: '2', type: 'show' }] } }
      : {
          MediaContainer: { Metadata: [{ ratingKey: '1234', index: 1, Guid: [{ id: 'anilist://9253' }], Media: [{ Part: [{ key: '/p/1.mkv', file: '/m/01.mkv' }] }] }] },
          Items: url.includes('IncludeItemTypes=Series') ? [] : [{ Id: '1234', Type: 'Episode', IndexNumber: 1, Path: '/m/01.mkv', ProviderIds: { AniList: '9253' } }]
        })
  })
  const idOn = async (url, baseUrl) => (await fetchExternalLibrary({ mode, url, token: 't', userId: 'u' }, { baseUrl, requestFn }))[0].id
  const home = await idOn('http://nas:1', 'http://nas:1')
  assert.ok(SAFE_ID_RX.test(home))
  assert.equal(await idOn('http://nas:1', 'http://100.64.0.9:1'), home, `${mode}: the backup address is the same server`)
  assert.notEqual(await idOn('http://other:1', 'http://other:1'), home, `${mode}: another server`)
}

// 10. Non-admin Jellyfin user token receives 403 on /System/Info and succeeds via /Users/Me fallback
{
  const res = await testExternalServer(
    { mode: 'jellyfin', url: 'http://jf:8096', token: 'user-tok' },
    {
      requestFn: async (url) => {
        if (url.endsWith('/System/Info')) return { ok: false, status: 403, headers: {}, text: 'Forbidden' }
        if (url.endsWith('/Users/Me')) return { ok: true, status: 200, headers: {}, text: JSON.stringify({ Id: 'user-42' }) }
        if (url.endsWith('/System/Info/Public')) return { ok: true, status: 200, headers: {}, text: JSON.stringify({ ServerName: 'Family NAS' }) }
        return { ok: false, status: 404, headers: {}, text: '' }
      }
    }
  )
  assert.equal(res.ok, true)
  assert.equal(res.serverName, 'Family NAS')
  assert.equal(res.userId, 'user-42')
}

// A page or folder that could not be read is reported; one that is gone or not allowed is not.
{
  const json = (body) => ({ ok: true, status: 200, headers: {}, text: JSON.stringify(body) })
  const failed = (status) => ({ ok: false, status, headers: {}, text: '' })
  const load = async (cfg, requestFn) => {
    let reports = 0
    const episodes = await fetchExternalLibrary(cfg, {
      requestFn,
      resolveMedia: async (probe) => ({ mediaId: 1, episode: probe.episode ?? 1 }),
      onIncomplete: () => { reports++ }
    })
    return { count: episodes.length, reported: reports > 0 }
  }

  const plex = { mode: 'plex', url: 'http://192.168.1.50:32400', token: 't' }
  const sections = json({ MediaContainer: { Directory: [{ key: '1', type: 'show' }] } })
  assert.deepEqual(await load(plex, async (url) => url.endsWith('/library/sections') ? sections : failed(500)), { count: 0, reported: true })
  assert.deepEqual(await load(plex, async (url) => url.endsWith('/library/sections') ? sections : json({ MediaContainer: {} })), { count: 0, reported: false })

  const jellyfin = { mode: 'jellyfin', url: 'http://192.168.1.50:8096', token: 't', userId: 'u' }
  const firstPage = Array.from({ length: 500 }, (_, i) => ({ Id: `i${i}`, Type: 'Episode', SeriesName: 'Show', ParentIndexNumber: 1, IndexNumber: i + 1 }))
  const secondPageFails = async (url) => {
    if (url.includes('IncludeItemTypes=Series')) return json({ Items: [] })
    return url.includes('StartIndex=0&') ? json({ Items: firstPage, TotalRecordCount: 900 }) : failed(500)
  }
  assert.deepEqual(await load(jellyfin, secondPageFails), { count: 500, reported: true })

  const davRoot = { ok: true, status: 207, headers: {}, text: '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/anime/Show/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>' }
  const indexRoot = { ok: true, status: 200, headers: {}, text: '<a href="Show/">Show/</a>' }
  for (const [mode, root] of [['webdav', davRoot], ['http-index', indexRoot]]) {
    const cfg = { mode, url: 'http://192.168.1.50:5005/anime' }
    const withFolder = (folder) => load(cfg, async (url) => url.endsWith('/anime/') ? root : folder())
    assert.equal((await withFolder(() => { throw new Error('timed out') })).reported, true, `${mode}: folder timed out`)
    assert.equal((await withFolder(() => failed(503))).reported, true, `${mode}: folder failed`)
    assert.equal((await withFolder(() => failed(403))).reported, false, `${mode}: folder not allowed`)
    assert.equal((await withFolder(() => failed(404))).reported, false, `${mode}: folder gone`)
  }
}

// A success that is no list, such as a sign-in page, is no empty library and no connection.
{
  const page = async () => ({ ok: true, status: 200, headers: {}, text: '<title>Sign in</title>' })
  const nothing = async () => ({ ok: true, status: 200, headers: {}, text: '' })
  for (const mode of ['plex', 'jellyfin', 'webdav']) {
    const cfg = { mode, url: 'http://192.168.1.50/anime', token: 't', userId: 'u' }
    for (const requestFn of [page, nothing]) await assert.rejects(fetchExternalLibrary(cfg, { requestFn, resolveMedia: async () => null }), mode)
  }
  assert.equal((await testExternalServer({ mode: 'webdav', url: 'http://192.168.1.50/anime' }, { requestFn: page })).ok, false)
}

// A show that could not be looked up is reported, whatever the server; one that does not exist is only left out.
{
  const json = (body) => ({ ok: true, status: 200, headers: {}, text: JSON.stringify(body) })
  const answers = {
    plex: (url) => json({ MediaContainer: url.endsWith('/library/sections')
      ? { Directory: [{ key: '1', type: 'show' }] }
      : { Metadata: [{ ratingKey: '1', grandparentTitle: 'Show', index: 1, Media: [{ Part: [{ key: '/p/1.mkv', file: '/m/01.mkv' }] }] }] } }),
    jellyfin: (url) => json({ Items: url.includes('IncludeItemTypes=Series') ? [] : [{ Id: '1', Type: 'Episode', SeriesName: 'Show', IndexNumber: 1 }] }),
    webdav: () => ({ ok: true, status: 207, headers: {}, text: '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/anime/Show%20-%2001.mkv</d:href></d:response></d:multistatus>' }),
    'http-index': () => ({ ok: true, status: 200, headers: {}, text: '<a href="Show%20-%2001.mkv">Show</a>' })
  }
  for (const [mode, answer] of Object.entries(answers)) {
    const load = async (resolveMedia) => {
      let isReported = false
      const episodes = await fetchExternalLibrary({ mode, url: 'http://192.168.1.50/anime', token: 't', userId: 'u' }, { requestFn: async (url) => answer(url), resolveMedia, onIncomplete: () => { isReported = true } })
      return [episodes.length, isReported]
    }
    assert.deepEqual(await load(async () => ({ mediaId: 1, episode: 1 })), [1, false], mode)
    assert.deepEqual(await load(async () => { throw new Error('no answer') }), [0, true], `${mode}: no answer`)
    assert.deepEqual(await load(async () => null), [0, false], `${mode}: no such show`)
  }
}

// A season AniList divides, its series tagged as the first part: what counts on belongs to the next part. A tag that corrects the name
// stands, and so does one nobody could be asked about.
{
  const items = [1, 12, 13, 25].map((n) => ({ Id: `e${n}`, Type: 'Episode', SeriesId: 's1', SeriesName: 'SPY x FAMILY', ParentIndexNumber: 1, IndexNumber: n, Path: `/tv/S01E${n}.mkv` }))
  const requestFn = async (url) => ({ ok: true, status: 200, headers: {}, text: JSON.stringify({ Items: url.includes('IncludeItemTypes=Series') ? [{ Id: 's1', ProviderIds: { AniList: '140960' } }] : items }) })
  const load = async (resolveMedia) => (await fetchExternalLibrary({ mode: 'jellyfin', url: 'http://192.168.1.50:8096', token: 't', userId: 'u' }, { requestFn, resolveMedia })).map((e) => [e.anilistId, e.episode])
  assert.deepEqual(await load(async ({ episode }) => episode > 12 ? { mediaId: 142838, episode: episode - 12 } : { mediaId: 140960, episode }), [[140960, 1], [140960, 12], [142838, 1], [142838, 13]])
  const asTagged = [[140960, 1], [140960, 12], [140960, 13], [140960, 25]]
  assert.deepEqual(await load(async ({ episode }) => episode > 12 ? { mediaId: 2, episode: episode - 12 } : { mediaId: 1, episode }), asTagged)
  assert.deepEqual(await load(async () => { throw new Error('no answer') }), asTagged)
}

// A folder of files says which numbers lie together: episode 13 of a second season is not the first's 13 counted on into it.
{
  const { withFolderSeason } = await import('../library/folderSeason.js')
  const requestFn = async (url) => {
    const season = url.match(/Season%20(\d)\/$/)?.[1]
    const names = season ? Array.from({ length: Number(season) + 11 }, (_, i) => `Show%20-%20${String(i + 1).padStart(2, '0')}.mkv`) : url.endsWith('/Show/') ? ['Season%201/', 'Season%202/'] : ['Show/']
    return { ok: true, status: 200, headers: {}, text: names.map((name) => `<a href="${name}">${name}</a>`).join('\n') }
  }
  const shows = [{ id: 1, format: 'TV', episodes: 12, relations: { edges: [] } }, { id: 2, format: 'TV', episodes: 13, relations: { edges: [{ relationType: 'PREQUEL', node: { format: 'TV' } }] } }]
  const resolve = async (name) => {
    const [, later, number] = name.match(/Show( S02)? - (\d+)/)
    const isLater = !!later || number > 12
    return { media: shows[isLater ? 1 : 0], episode: later || number <= 12 ? Number(number) : number - 12, parseObject: { anime_title: 'Show', episode_number: number, ...(later ? { anime_season: '2' } : {}) } }
  }
  const resolveMedia = async ({ filename, season, path, numbers }) => {
    const { resolved } = await withFolderSeason({ path, resolved: await resolve(filename), resolve, numbers, season })
    return { mediaId: resolved.media.id, episode: resolved.episode }
  }
  const episodes = await fetchExternalLibrary({ mode: 'http-index', url: 'http://192.168.1.50:8080/anime' }, { requestFn, resolveMedia })
  const of = (id) => episodes.filter((e) => e.anilistId === id).map((e) => e.episode).sort((a, b) => a - b)
  assert.deepEqual([of(1), of(2)], [shows[0], shows[1]].map(({ episodes: count }) => Array.from({ length: count }, (_, i) => i + 1)))
}

console.log('remoteServer adapters selftest: ok')
