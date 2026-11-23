// The index server's POST /rank as the app asks it: the client's status mapping (it never rejects), and the
// preferences built from the app's settings (rankPrefs.js), each of which the server's own `checkPrefs` accepts.
// The server's checker is imported from the index checkout (index master src/live/prefs.mjs, no imports of its own) when that file
// is on this machine; elsewhere the test uses the key list copied below from it (master e2e96e4) and says so.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/release-index-rank-selftest.mjs
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createReleaseIndexClient, RELEASE_INDEX_RANK_TIMEOUT_MS } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { rankPrefsFor, lastUsedPref, excludeHashesPref, picksDifferently, PICK_PREF_KEYS, RANK_SIZE_BANDS, RANK_RESOLUTIONS } from '../common/modules/seasonal/grab/rankPrefs.js'
import { SIZE_BAND_NAMES } from '../common/modules/seasonal/grab/releaseFacts.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'

const hex = (c) => c.repeat(40)
const INDEX_PREFS = 'file:///D:/Projekty/anime-release-index/src/live/prefs.mjs'
// index master e2e96e4 src/live/prefs.mjs KEYS / SHOW_KEYS, for a machine without the index checkout.
const COPIED_KEYS = ['trustedGroups', 'torrentProvider', 'resolution', 'allowUntrusted', 'untrustedDownloads', 'groups', 'groupPriority', 'groupLadderStepMins', 'blacklist',
  'size', 'allowRemake', 'sortEngine', 'usenet', 'show', 'adult', 'audioLanguage', 'subtitleLanguage', 'preferDubs', 'torrentStreamedDownload', 'userInitiated',
  'lastUsed', 'lastSelected', 'excludeHashes']
const COPIED_SHOW_KEYS = ['preferredGroup', 'autoGrabGroup', 'allowUntrusted', 'enabled', 'titleOverrides', 'episodeNumbering', 'episodeOffset']

let server = null
if (existsSync(fileURLToPath(INDEX_PREFS))) {
  try { server = await import(INDEX_PREFS) } catch (e) { console.log(`index prefs.mjs did not import (${e?.message || e}); using the copied key list`) }
}
console.log(server ? `checking against ${INDEX_PREFS}` : 'checking against the key list copied from index master e2e96e4')
/** The server's verdict on a prefs object: its own `checkPrefs`, or the copied keys' shape check. */
const check = (prefs) => {
  if (server) return server.checkPrefs(prefs, { sizeBands: SIZE_BAND_NAMES })
  const bad = Object.keys(prefs).find((k) => !COPIED_KEYS.includes(k)) || Object.keys(prefs.show || {}).find((k) => !COPIED_SHOW_KEYS.includes(k))
  return bad ? { ok: false, error: `unknown preference: ${bad}` } : { ok: true, prefs }
}

// 1. The size bands and keys are the server's.
{
  assert.deepEqual([...RANK_SIZE_BANDS], [...SIZE_BAND_NAMES], 'the size bands the server checks against (its variety.js)')
  const keys = server ? [...server.PREF_KEYS] : COPIED_KEYS
  for (const k of PICK_PREF_KEYS) assert.ok(keys.includes(k), `${k} is a server key`)
  assert.deepEqual([...RANK_RESOLUTIONS], ['2160', '1080', '720', '540', '480', ''])
}

// 2. The defaults and a fully set-up viewer: every value the server accepts, mapped key by key.
{
  const app = { adult: 'none', audioLanguage: 'jpn', subtitleLanguage: 'eng', preferDubs: false, torrentStreamedDownload: true, torrentProvider: [] }
  const base = rankPrefsFor({ anilistId: 7, seasonal: DEFAULT_SEASONAL, app })
  assert.deepEqual(check(base), { ok: true, prefs: base })
  assert.deepEqual(base, {
    resolution: '1080',
    untrustedDownloads: 'last',
    trustedGroups: [],
    groups: ['SubsPlease', 'Erai-raws', 'ASW', 'New-raws'],
    groupPriority: 'equivalent',
    groupLadderStepMins: 180, blacklist: [], size: 'standard', allowRemake: true, usenet: { enabled: false, preferDelivery: 'auto' },
    adult: 'none', audioLanguage: 'jpn', subtitleLanguage: 'eng', preferDubs: false, torrentStreamedDownload: true
  })
  const seasonal = {
    ...DEFAULT_SEASONAL,
    resolution: '720',
    untrustedDownloads: 'never',
    trustedGroups: [' Judas ', 'Judas', ''],
    groups: ['A'],
    groupPriority: 'ladder', groupLadderStepMins: 60, blacklistGroups: ['B'], autoGrabSize: 'mini', allowRemake: false,
    usenet: { ...DEFAULT_SEASONAL.usenet, enabled: true, preferDelivery: 'usenet', clientApiKey: 'secret' },
    perShow: { 7: { preferredGroup: 'P', autoGrabGroup: 'Q', allowUntrusted: false, enabled: true, titleOverrides: ['Other Name', ''], episodeNumbering: 'offset', episodeOffset: -12 }, 8: { preferredGroup: 'X' } }
  }
  const full = rankPrefsFor({ anilistId: 7, seasonal, app: { adult: 'hentai', audioLanguage: 'eng', subtitleLanguage: 'por', preferDubs: true, torrentStreamedDownload: false, torrentProvider: ['SubsPlease', ''] },
    userInitiated: true, lastUsed: { group: 'L', at: 5, episode: 3, resolution: '1080', bytesPerEpisode: 734003200.4 }, lastSelected: hex('A'), excludeHashes: [hex('b'), hex('B'), 'nothex'] })
  assert.deepEqual(check(full), { ok: true, prefs: full })
  assert.deepEqual(full, {
    resolution: '720',
    untrustedDownloads: 'never',
    trustedGroups: ['Judas'],
    groups: ['A'],
    groupPriority: 'ladder',
    groupLadderStepMins: 60,
    blacklist: ['B'], size: 'mini', allowRemake: false, usenet: { enabled: true, preferDelivery: 'usenet' },
    show: { preferredGroup: 'P', autoGrabGroup: 'Q', allowUntrusted: false, enabled: true, titleOverrides: ['Other Name'], episodeNumbering: 'offset', episodeOffset: -12 },
    adult: 'hentai', audioLanguage: 'eng', subtitleLanguage: 'por', preferDubs: true, torrentStreamedDownload: false, torrentProvider: ['SubsPlease'],
    userInitiated: true, lastUsed: { group: 'L', resolution: '1080', bytesPerEpisode: 734003200, episode: 3 }, lastSelected: { hash: hex('a') }, excludeHashes: [hex('b')]
  })
  assert.ok(!JSON.stringify(full).includes('secret'), 'no Usenet key or client setting leaves')
  // The modal's own resolution choice replaces the seasonal one; '' is "any".
  assert.equal(rankPrefsFor({ anilistId: 7, seasonal, resolution: '' }).resolution, '')
  assert.equal(rankPrefsFor({ anilistId: 7, seasonal, resolution: '1080' }).resolution, '1080')
}

// 3. A value the server would refuse is left out, never guessed or sent.
{
  const odd = rankPrefsFor({ anilistId: 9, seasonal: { resolution: '900', untrustedDownloads: 'maybe', groupPriority: 'ordered', groupLadderStepMins: -5, autoGrabSize: '',
    groups: Array.from({ length: 30 }, (_, i) => `G${i}`), usenet: { enabled: 1, preferDelivery: 'fax' }, perShow: { 9: { episodeNumbering: 'auto', episodeOffset: 99999, titleOverrides: 'x' } } },
  app: { adult: 'all', audioLanguage: 'Japanese', torrentProvider: 'SubsPlease' }, lastUsed: { resolution: '1080' }, lastSelected: 'xyz', excludeHashes: Array.from({ length: 60 }, (_, i) => i.toString(16).padStart(40, '0')) })
  assert.deepEqual(check(odd), { ok: true, prefs: odd })
  assert.deepEqual(Object.keys(odd).sort(), ['excludeHashes', 'groups'])
  assert.equal(odd.groups.length, 20, 'at most 20 groups')
  assert.equal(odd.excludeHashes.length, 50, 'at most 50 hashes')
  assert.equal(lastUsedPref({ group: 'G', resolution: 576 }).resolution, undefined, 'a resolution the server does not list is left out')
  assert.equal(lastUsedPref(null), undefined)
  assert.deepEqual(excludeHashesPref([hex('C'), hex('c')]), [hex('c')])
  assert.deepEqual(rankPrefsFor({ anilistId: 1 }), {}, 'no settings: nothing sent, the unattended profile')
}

// 4. Whether the served answer is this viewer's pick: only the keys that decide AutoGrab's release count.
{
  const app = { adult: 'none', audioLanguage: 'jpn', subtitleLanguage: 'eng', torrentStreamedDownload: true }
  const profile = rankPrefsFor({ anilistId: 7, seasonal: DEFAULT_SEASONAL, app })
  assert.equal(picksDifferently(rankPrefsFor({ anilistId: 7, seasonal: DEFAULT_SEASONAL, app: { ...app, audioLanguage: 'eng', adult: 'hentai' }, lastUsed: { group: 'L' } }), profile), false,
    'languages, adult and continuity do not change the pick the served answer made')
  assert.equal(picksDifferently(rankPrefsFor({ anilistId: 7, seasonal: { ...DEFAULT_SEASONAL, resolution: '720' }, app }), profile), true)
  assert.equal(picksDifferently(rankPrefsFor({ anilistId: 7, seasonal: { ...DEFAULT_SEASONAL, trustedGroups: ['Judas'] }, app }), profile), true)
  assert.equal(picksDifferently(rankPrefsFor({ anilistId: 7, seasonal: { ...DEFAULT_SEASONAL, perShow: { 7: { preferredGroup: 'P' } } }, app }), profile), true)
  assert.equal(picksDifferently(rankPrefsFor({ anilistId: 7, seasonal: { ...DEFAULT_SEASONAL, perShow: { 8: { preferredGroup: 'P' } } }, app }), profile), false, 'another show\'s rules')
  assert.equal(picksDifferently(rankPrefsFor({ anilistId: 7, seasonal: DEFAULT_SEASONAL, app, userInitiated: true }), profile), true, 'a hand pick')
  assert.equal(picksDifferently(rankPrefsFor({ anilistId: 7, seasonal: { ...DEFAULT_SEASONAL, usenet: { ...DEFAULT_SEASONAL.usenet, preferDelivery: 'auto' } }, app }), profile), false)
}

// 5. The client: one POST /rank, every answer mapped to a status, never a rejection.
{
  const calls = []
  const reply = (status, body, headers = {}) => async (url, init) => {
    calls.push({ url, init })
    return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
  }
  const okBody = { anilistId: 70, episode: 5, sections: { recommended: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [] },
    pick: { btih: null, pass: false, unknownSwarm: false, reason: 'no_match' }, autoplay: null, hiddenRevisions: 0, resolution: null, shiru: { commit: 'c' } }
  const client = (fetch) => createReleaseIndexClient({ base: 'https://index.test', fetch })
  const T = { anilistId: 70, nextEpisode: 5 }

  assert.deepEqual(await client(reply(200, okBody)).rank(T, { resolution: '720' }), { status: 'ok', body: okBody })
  assert.equal(calls[0].url, 'https://index.test/rank')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { anilistId: 70, episode: 5, prefs: { resolution: '720' } })
  await client(reply(200, okBody)).rank({ anilistId: 70, episode: 6 }, {})
  assert.deepEqual(JSON.parse(calls[1].init.body), { anilistId: 70, episode: 6 }, 'no preferences: the unattended profile, no prefs key')
  assert.deepEqual(await client(reply(200, { anilistId: 70 })).rank(T), { status: 'unreachable' }, 'a 200 without sections is no list')
  assert.deepEqual(await client(reply(200, undefined)).rank(T), { status: 'unreachable' })
  assert.deepEqual(await client(reply(404, { error: 'no grab target' })).rank(T), { status: 'none' })
  assert.deepEqual(await client(reply(503, { error: 'refused' }, { 'retry-after': '3600' })).rank(T), { status: 'refused', retryAfterSeconds: 3600 })
  assert.deepEqual(await client(reply(503, { error: 'refused' })).rank(T), { status: 'refused', retryAfterSeconds: 3600 })
  // The server's "served build is loading" 503 (retry-after 30) is busy, asked again after its 30 s, not refused for an hour.
  assert.deepEqual(await client(reply(503, { error: 'the served build is loading', retryAfterSeconds: 30 }, { 'retry-after': '30' })).rank(T), { status: 'busy', retryAfterSeconds: 30 })
  assert.deepEqual(await client(reply(503, { error: 'the served build is loading', retryAfterSeconds: 30 })).rank(T), { status: 'busy', retryAfterSeconds: 30 }, 'the body\'s retry-after alone (a header CORS hides)')
  assert.deepEqual(await client(reply(504, { error: 'cap', retryAfterSeconds: 30 }, { 'retry-after': '30' })).rank(T), { status: 'busy', retryAfterSeconds: 30 })
  assert.deepEqual(await client(reply(504, { error: 'cap', retryAfterSeconds: 45 })).rank(T), { status: 'busy', retryAfterSeconds: 45 })
  assert.deepEqual(await client(reply(429, {}, { 'retry-after': '12' })).rank(T), { status: 'busy', retryAfterSeconds: 12 })
  assert.deepEqual(await client(reply(400, { error: 'unknown preference: x' })).rank(T), { status: 'refused', error: 'unknown preference: x' })
  assert.deepEqual(await client(reply(500, {})).rank(T), { status: 'unreachable' })
  assert.deepEqual(await client(async () => { throw new Error('connect ECONNREFUSED') }).rank(T), { status: 'unreachable' })
  const before = calls.length
  assert.deepEqual(await client(reply(200, okBody)).rank({ anilistId: 70 }), { status: 'none' }, 'no episode: nothing asked')
  assert.deepEqual(await client(reply(200, okBody)).rank({ anilistId: -1, nextEpisode: 1 }), { status: 'none' })
  assert.equal(calls.length, before)
  // A server that never answers: aborted at the client's cap, `unreachable`, and counted as an outage.
  const hang = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
  const c = client(hang)
  assert.deepEqual(await c.rank(T, {}, { timeoutMs: 20 }), { status: 'unreachable' })
  assert.equal(c.outages().count, 1)
  assert.match(c.outages().lastError, /rank timeout 20ms/)
  assert.ok(RELEASE_INDEX_RANK_TIMEOUT_MS > 60_000, 'the client outwaits the server\'s own 60 s cap, so a slow list is the server\'s 504')
}

// 6. Title overrides reach the server (the Fix-the-search names). The app's override titles are only ever the show's own
// (`perShow[id].titleOverrides`): there is no global list in the settings. They go as `show.titleOverrides`, within the
// server's limits (src/live/prefs.mjs: at most 10, each 1-200 characters, no control characters), and the server lays them onto
// AutoGrab's target as the app's run did (`settingsFor`, `withTitleOverrides`).
{
  assert.equal('titleOverrides' in DEFAULT_SEASONAL, false, 'no global title override setting exists')
  const names = ['Alt One', ' Alt One ', '', 'Alt Two', 'x'.repeat(201), 'bad\u0007name', ...Array.from({ length: 10 }, (_, i) => `Alt ${i + 3}`)]
  const seasonal = { ...DEFAULT_SEASONAL, perShow: { 31: { titleOverrides: names } } }
  const prefs = rankPrefsFor({ anilistId: 31, seasonal, app: {} })
  const sent = prefs.show?.titleOverrides
  assert.deepEqual(sent, ['Alt One', 'Alt Two', 'Alt 3', 'Alt 4', 'Alt 5', 'Alt 6', 'Alt 7', 'Alt 8', 'Alt 9', 'Alt 10'], 'trimmed, deduplicated, invalid ones left out, at most 10')
  assert.deepEqual(check(prefs), { ok: true, prefs }, 'the server accepts them')
  if (server) {
    assert.ok(server.changesTarget(prefs), 'titles change the server\'s target, so it runs its pipeline again for them')
    const settings = server.settingsFor({ perShow: {} }, prefs, 31)
    assert.deepEqual(settings.perShow['31'].titleOverrides, sent)
    const target = server.withTitleOverrides({ titles: ['Show'], searchQueries: ['Show'], seasonHint: 2 }, settings.perShow['31'].titleOverrides)
    assert.ok(sent.every((t) => target.titles.includes(t)), 'every override is one of the target\'s titles')
    assert.ok(target.searchQueries.includes('Alt One S2'), 'and searched with the season the target knows')
    // A value the server would refuse is never sent: 11 titles are cut to 10 by the app, and the server refuses 11.
    assert.equal(server.checkPrefs({ show: { titleOverrides: Array.from({ length: 11 }, (_, i) => `T${i}`) } }, { sizeBands: SIZE_BAND_NAMES }).ok, false)
  }
}

// 9. The prebuilt list (owner 2026-11-09, R99: "ready in miliseconds"): read first, used with no /rank when it was built with exactly the
//    viewer's preferences; any other preferences, no file, or a broken one ask /rank.
{
  const { loadRankedModal, sameRankProfile } = await import('../common/modules/seasonal/grab/rankedModal.js')
  const row = (c) => ({ key: `torrent:${hex(c)}`, hash: hex(c), title: `[G] Show - 01 [${c}]`, kind: 'torrent', group: 'G' })
  const sections = { recommended: [row('a')], usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [row('a')] }
  const defaults = rankPrefsFor({ anilistId: 7, seasonal: DEFAULT_SEASONAL, app: {} })
  function fake ({ file = { sections, profile: defaults, builtAt: '2026-11-09T21:00:00Z' }, fileStatus = 200 } = {}) {
    const calls = []
    const fetch = async (url, init = {}) => {
      calls.push(`${init.method || 'GET'} ${String(url).replace('http://idx', '')}`)
      if (String(url).endsWith('/rank')) return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ sections: { ...sections, recommended: [row('b')] } }) }
      if (String(url).endsWith('.rank.json')) return { status: fileStatus, ok: fileStatus === 200, json: async () => file }
      return { status: 404, ok: false, json: async () => null }
    }
    return { client: createReleaseIndexClient({ base: 'http://idx', fetch }), calls }
  }
  // Built with the viewer's own preferences: tries .list.json first (404 here), falls back to .rank.json, no /rank.
  let f = fake()
  let got = await loadRankedModal({ client: f.client, anilistId: 7, episode: 1, seasonal: DEFAULT_SEASONAL, app: {} })
  assert.equal(got.status, 'ok')
  assert.equal(got.source, 'file')
  assert.equal(got.view.results[0].hash, hex('a'))
  assert.deepEqual(f.calls, ['GET /anime/anilist/7/1.list.json', 'GET /anime/anilist/7/1.rank.json'], 'no /rank')
  // A last-used group (or any other difference) when .list.json is 404: /rank ranks with it.
  f = fake()
  got = await loadRankedModal({ client: f.client, anilistId: 7, episode: 1, seasonal: DEFAULT_SEASONAL, app: {}, lastUsed: { group: 'ASW' } })
  assert.equal(got.source, 'rank')
  assert.equal(got.view.results[0].hash, hex('b'))
  assert.deepEqual(f.calls, ['GET /anime/anilist/7/1.list.json', 'GET /anime/anilist/7/1.rank.json', 'POST /rank'])
  // No file, or one that is not a list or carries no profile: /rank.
  for (const opts of [{ fileStatus: 404 }, { file: { sections } }, { file: { profile: defaults } }, { fileStatus: 500 }]) {
    f = fake(opts)
    got = await loadRankedModal({ client: f.client, anilistId: 7, episode: 1, seasonal: DEFAULT_SEASONAL, app: {} })
    assert.equal(got.source, 'rank', JSON.stringify(opts))
  }
  // Profiles compare by value, whatever their key order. A hand pick or skipped releases change the answer: never the file.
  assert.ok(sameRankProfile({ a: 1, show: { x: 1, y: 2 } }, { show: { y: 2, x: 1 }, a: 1 }))
  assert.ok(!sameRankProfile({ a: 1, userInitiated: true }, { a: 1 }))
  assert.ok(!sameRankProfile({ a: 1, excludeHashes: [hex('c')] }, { a: 1 }))
  assert.ok(!sameRankProfile({ a: 1, resolution: '720' }, { a: 1 }))
  assert.ok(!sameRankProfile({ a: 1 }, null))
}

// 9b. A list asked from the server is kept (coordinator 2026-11-12, on the limit test's finding: a viewer who remembers a group
//     sent the server a request at EVERY opening of a list). A stopgap until the app orders the published list itself (owner
//     2026-11-12: "do re-ordering on the client"). The asks are counted: opening the same list again asks
//     nothing while the viewer's preferences are the same, the ready-made file is the same one and ten minutes have not passed.
{
  const { loadRankedModal, LIST_REPLY_KEPT_MS } = await import('../common/modules/seasonal/grab/rankedModal.js')
  assert.equal(LIST_REPLY_KEPT_MS, 10 * 60_000, 'ten minutes')
  const row = (c) => ({ key: `torrent:${hex(c)}`, hash: hex(c), title: `[G] Show - 01 [${c}]`, kind: 'torrent', group: 'G' })
  const sections = { recommended: [row('a')], usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [row('a')] }
  const defaults = rankPrefsFor({ anilistId: 7, seasonal: DEFAULT_SEASONAL, app: {} })
  const server = { builtAt: '2026-11-12T10:00:00Z', file: true, rankStatus: 200, posts: [], gets: 0, made: 0 }
  const fetch = async (url, init = {}) => {
    if (String(url).endsWith('/rank')) {
      server.posts.push(JSON.parse(String(init.body)))
      if (server.rankStatus !== 200) return { status: server.rankStatus, ok: false, headers: { get: () => null }, json: async () => ({ error: 'busy' }) }
      server.made++
      // Each reply is its own: a reply shown twice is the kept one, not a second one that happens to be equal.
      return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ sections: { ...sections, recommended: [{ ...row('b'), title: `reply ${server.made}` }] } }) }
    }
    if (String(url).endsWith('.rank.json')) { server.gets++; return server.file ? { status: 200, ok: true, json: async () => ({ sections, profile: defaults, builtAt: server.builtAt }) } : { status: 404, ok: false, json: async () => null } }
    return { status: 404, ok: false, json: async () => null }
  }
  const client = createReleaseIndexClient({ base: 'http://idx', fetch })
  const T = 1_800_000_000_000
  const open = (more = {}) => loadRankedModal({ client, anilistId: 7, episode: 1, seasonal: DEFAULT_SEASONAL, app: {}, lastUsed: { group: 'ASW' }, now: T, ...more })
  const asks = () => server.posts.length

  let got = await open()
  assert.deepEqual([got.source, asks(), got.view.results[0].title], ['rank', 1, 'reply 1'], 'the first opening asks')
  got = await open({ now: T + 60_000 })
  assert.deepEqual([got.source, asks(), got.view.results[0].title], ['kept', 1, 'reply 1'], 'the same list a minute later: nothing asked, the same reply')
  got = await open({ now: T + LIST_REPLY_KEPT_MS - 1 })
  assert.deepEqual([got.source, asks()], ['kept', 1], 'still within ten minutes')
  // The viewer's own seeder checks are laid onto the kept rows at each opening, as onto a fresh list.
  got = await open({ now: T + 120_000, checks: { [hex('b')]: { seeders: 44, at: T + 100_000 } } })
  assert.equal(asks(), 1)
  // Other preferences are another list: asked, and kept beside the first.
  got = await open({ lastUsed: { group: 'Erai-raws' }, now: T + 120_000 })
  assert.deepEqual([got.source, asks(), got.view.results[0].title], ['rank', 2, 'reply 2'], 'another remembered group')
  got = await open({ resolution: '720', now: T + 120_000 })
  assert.deepEqual([got.source, asks()], ['rank', 3], 'another resolution')
  got = await open({ lastSelected: hex('c'), now: T + 120_000 })
  assert.deepEqual([got.source, asks()], ['rank', 4], 'after the viewer took a release (it leads the list)')
  got = await loadRankedModal({ client, anilistId: 7, episode: 2, seasonal: DEFAULT_SEASONAL, app: {}, lastUsed: { group: 'ASW' }, now: T + 120_000 })
  assert.deepEqual([got.source, asks()], ['rank', 5], 'another episode')
  got = await open({ now: T + 180_000 })
  assert.deepEqual([got.source, asks(), got.view.results[0].title], ['kept', 5, 'reply 1'], 'back to the first list: still kept')
  // Refresh asks afresh, and what it gets is the kept reply from then on.
  got = await open({ fresh: true, now: T + 200_000 })
  assert.deepEqual([got.source, asks(), got.view.results[0].title], ['rank', 6, 'reply 6'], 'Refresh')
  got = await open({ now: T + 210_000 })
  assert.deepEqual([got.source, asks(), got.view.results[0].title], ['kept', 6, 'reply 6'])
  // The server made a new ready-made file for the episode (something about it changed): asked.
  server.builtAt = '2026-11-12T10:07:00Z'
  got = await open({ now: T + 220_000 })
  assert.deepEqual([got.source, asks()], ['rank', 7], 'a new ready-made file')
  got = await open({ now: T + 230_000 })
  assert.deepEqual([got.source, asks()], ['kept', 7])
  // Ten minutes: asked.
  got = await open({ now: T + 220_000 + LIST_REPLY_KEPT_MS })
  assert.deepEqual([got.source, asks()], ['rank', 8], 'ten minutes after it was made')
  // An answer that is not a list is never kept: the next opening asks again.
  server.rankStatus = 429
  got = await open({ fresh: true, now: T + 30 * 60_000 })
  assert.deepEqual([got.status, asks()], ['busy', 9])
  server.rankStatus = 200
  got = await open({ now: T + 30 * 60_000 + 1000 })
  assert.deepEqual([got.source, asks()], ['rank', 10], 'a busy answer was not kept (nor was the list from before it)')
  // The ready-made file itself (a viewer on default settings) is read at each opening, as before, and never asks.
  const before = asks()
  for (let i = 0; i < 3; i++) assert.equal((await loadRankedModal({ client, anilistId: 7, episode: 1, seasonal: DEFAULT_SEASONAL, app: {}, now: T })).source, 'file')
  assert.equal(asks(), before)
  // The clock set back (a kept reply "from the future"): asked.
  got = await open({ now: T })
  assert.equal(got.source, 'rank')
}

// 9c. A request for a download says so (`for: 'download'`), and the release window's does not: the server re-sorts what it holds
//     for a list and keeps its own check of the files for a download (coordinator's ruling 2026-11-12). Read here on the
//     window's ask and the start by hand; on the automatic download's and the hand grab's in autograb-poll-selftest.mjs.
{
  const { loadRankedModal } = await import('../common/modules/seasonal/grab/rankedModal.js')
  const { servedChoiceFor } = await import('../common/modules/seasonal/grab/servedChoiceCore.js')
  const posts = []
  const fetch = async (url, init = {}) => {
    if (String(url).endsWith('/rank')) { posts.push(JSON.parse(String(init.body))); return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ sections: { recommended: [], raw: [] } }) } }
    return { status: 404, ok: false, json: async () => null }
  }
  const client = createReleaseIndexClient({ base: 'http://idx', fetch })
  await loadRankedModal({ client, anilistId: 7, episode: 1, seasonal: DEFAULT_SEASONAL, app: {}, lastUsed: { group: 'ASW' } })
  assert.equal(posts.length, 1)
  assert.deepEqual(Object.keys(posts[0]).sort(), ['anilistId', 'episode', 'prefs'], "the release window's ask carries no mark")
  await servedChoiceFor({ anilistId: 7, episode: 1, hash: hex('a') }, { client, prefs: { resolution: '1080' } })
  assert.equal(posts.length, 2)
  assert.equal(posts[1].for, 'download', 'a start by hand asks for a download')
  assert.deepEqual([posts[1].anilistId, posts[1].episode, posts[1].prefs], [7, 1, { resolution: '1080' }])
  await client.rank({ anilistId: 7, episode: 1 }, {}, { forDownload: true })
  assert.deepEqual(posts[2], { anilistId: 7, episode: 1, for: 'download' }, 'with no preferences the mark still goes')
  await client.rank({ anilistId: 7, episode: 1 }, {})
  assert.deepEqual(posts[3], { anilistId: 7, episode: 1 })
}

// 10. The profile the server stamps on every prebuilt list is what this app sends for a viewer on default settings. The profile is one
//     file whose text is the same in both repos: here scripts/app-default-rank-prefs.fixture.json, in the index
//     test/fixtures/app-default-rank-prefs.json (its test holds the server's DEFAULT_APP_PROFILE to it). Until 2026-11-10 the server's
//     profile said `allowUntrusted: false` while the app sends `untrustedDownloads: 'last'`, so no default viewer ever used a file and
//     every list still asked /rank; section 9 could not see it, because it builds the file's profile from this app's own output.
//     When this fails the app's defaults changed: change the fixture in BOTH repos and the server's DEFAULT_APP_PROFILE with it.
{
  const { readFileSync } = await import('node:fs')
  const { sameRankProfile } = await import('../common/modules/seasonal/grab/rankedModal.js')
  const { defaults: appDefaults } = await import('../common/modules/util.js')
  const shared = JSON.parse(readFileSync(new URL('./app-default-rank-prefs.fixture.json', import.meta.url), 'utf8'))
  const sent = rankPrefsFor({ anilistId: 7, seasonal: DEFAULT_SEASONAL, app: appDefaults })
  assert.ok(sameRankProfile(sent, shared), `a default viewer's preferences are the shared profile\n  app sends: ${JSON.stringify(sent)}\n  shared:    ${JSON.stringify(shared)}`)
  // The profile of 2026-11-09 is not the app's: one key spelled the server's other way.
  const { untrustedDownloads, ...rest } = shared
  assert.equal(untrustedDownloads, 'last')
  assert.ok(!sameRankProfile(sent, { ...rest, allowUntrusted: false }))
}

// "Still looking": the server has no list for the episode yet and is making one (POST /rank -> 503 { lookingUp: true,
// retryAfterSeconds: 20 }, retry-after: 20; anime-release-index scripts/vps-server.mjs). It is its own answer, the window's
// loader asks again by itself after the stated seconds, a bounded number of times, and only while the window still wants it.
{
  const { loadRankedModal, RANK_LOOKING_LINE, RANK_OUTAGE_MESSAGES, LOOKING_MAX_ASKS } = await import('../common/modules/seasonal/grab/rankedModal.js')
  const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } })
  const looking = () => reply(503, { lookingUp: true, retryAfterSeconds: 20, error: 'this episode is still being looked up' }, { 'retry-after': '20' })
  // The client: 'looking' with the stated wait; a 503 without the mark stays what it was (busy when short, refused when long).
  {
    let answer = looking()
    const client = createReleaseIndexClient({ base: 'https://server.example', fetch: async () => answer })
    assert.deepEqual(await client.rank({ anilistId: 1, episode: 2 }, {}), { status: 'looking', retryAfterSeconds: 20 })
    answer = reply(503, { error: 'the served build is loading' }, { 'retry-after': '30' })
    assert.deepEqual(await client.rank({ anilistId: 1, episode: 2 }, {}), { status: 'busy', retryAfterSeconds: 30 })
    answer = reply(503, { reasons: ['guard'] }, { 'retry-after': '3600' })
    assert.equal((await client.rank({ anilistId: 1, episode: 2 }, {})).status, 'refused')
  }
  /** A stand-in client whose /rank answers are given in order (the last one repeats). */
  const scripted = (answers) => { const c = { asked: 0, rank: async () => answers[Math.min(c.asked++, answers.length - 1)] }; return c }
  const list = { status: 'ok', body: { sections: { recommended: [] } } }
  const run = async (client, extra = {}) => {
    const seen = { waits: [], said: [] }
    const got = await loadRankedModal({ client, anilistId: 1, episode: 2, seasonal: DEFAULT_SEASONAL, app: {}, wait: async (ms) => { seen.waits.push(ms) }, onLooking: (s) => seen.said.push(s), ...extra })
    return { got, ...seen }
  }
  // Twice "still looking", then the list: asked three times, 20 s apart, the window told twice, and the list is what comes back.
  {
    const client = scripted([{ status: 'looking', retryAfterSeconds: 20 }, { status: 'looking', retryAfterSeconds: 20 }, list])
    const r = await run(client)
    assert.equal(client.asked, 3)
    assert.deepEqual(r.waits, [20_000, 20_000])
    assert.deepEqual(r.said, [20, 20])
    assert.equal(r.got.status, 'ok')
  }
  // The stated wait is kept within 5 and 60 seconds; none stated is 20.
  {
    const r = await run(scripted([{ status: 'looking', retryAfterSeconds: 1 }, { status: 'looking', retryAfterSeconds: 900 }, { status: 'looking' }, list]))
    assert.deepEqual(r.waits, [5_000, 60_000, 20_000])
  }
  // It never ends: a bounded number of asks, then the plain line with what to do; never an outage line.
  {
    const client = scripted([{ status: 'looking', retryAfterSeconds: 20 }])
    const r = await run(client)
    assert.equal(client.asked, LOOKING_MAX_ASKS)
    assert.equal(r.waits.length, LOOKING_MAX_ASKS - 1)
    assert.equal(r.got.status, 'looking')
    assert.equal(r.got.message, RANK_OUTAGE_MESSAGES.looking)
    assert.ok(r.got.message.startsWith(RANK_LOOKING_LINE) && !/unavailable|busy|could not connect/i.test(r.got.message), r.got.message)
  }
  // The window moved on (closed, another episode): nothing more is asked, during the wait or before it.
  {
    let wanted = true
    const client = scripted([{ status: 'looking', retryAfterSeconds: 20 }])
    const r = await run(client, { wait: async () => { wanted = false }, stillWanted: () => wanted })
    assert.equal(client.asked, 1, 'no ask after the window moved on during the wait')
    assert.equal(r.got.status, 'looking')
    const gone = scripted([{ status: 'looking', retryAfterSeconds: 20 }])
    const r2 = await run(gone, { stillWanted: () => false })
    assert.equal(gone.asked, 1)
    assert.deepEqual(r2.waits, [], 'and no wait is started for a window that is gone')
  }
  // Another answer after "still looking" is that answer (busy stays busy: no further automatic ask).
  {
    const client = scripted([{ status: 'looking', retryAfterSeconds: 20 }, { status: 'busy', retryAfterSeconds: 30 }])
    const r = await run(client)
    assert.equal(client.asked, 2)
    assert.equal(r.got.status, 'busy')
  }
}

console.log('release-index-rank selftest: ok')
