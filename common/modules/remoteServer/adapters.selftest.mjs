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
import { normalizeRemoteServerConfig, remoteServerConfigured, remoteServerDisplayLabel } from './protocol.js'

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

console.log('remoteServer adapters selftest: ok')
