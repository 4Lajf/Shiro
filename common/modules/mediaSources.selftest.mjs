/**
 * Selftest for `common/modules/mediaSources.js`:
 * - Server option building for connected NAS/PC, Shiro index, and installed extensions
 * - Multi-select toggle rules (never allows deselecting the last source)
 * - Compact toolbar labels and explicit "Fetching from <server>…" wording
 * - Remote episode modal row conversion
 * - Show-level and episode-level media source indicator summaries
 *
 * Run: node --experimental-default-type=module common/modules/mediaSources.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  hostLabelFromUrl,
  buildModalServerOptions,
  resolveSelectedSourceIds,
  toggleSourceId,
  formatSourceTriggerLabel,
  formatFetchingServers,
  remoteEpisodeToModalRow,
  localFileToModalRow,
  offlineEpisodeToModalRow,
  promoteDownloadedModalRows,
  summarizeMediaAvailability
} from './mediaSources.js'
import { remoteEpisodeNumbers } from './mediaSources.js'
import { shortDeviceLabel, remoteServerDisplayLabel, findRemoteEpisodes } from './remoteServer/protocol.js'

// 1. URL host extraction strips credentials, paths, and rejects non-HTTP schemes
assert.equal(hostLabelFromUrl('https://user:pass@nas.home.lan:8789/remote/v1?x=1'), 'nas.home.lan:8789')
assert.equal(hostLabelFromUrl('http://192.168.1.50:8789/'), '192.168.1.50:8789')
assert.equal(hostLabelFromUrl('ftp://nas.local'), '')
assert.equal(hostLabelFromUrl(''), '')

// 2. Building server options across remote NAS/PC, Shiro index, and extensions
const options = buildModalServerOptions({
  remote: { enabled: true, label: 'My NAS', url: 'http://192.168.1.50:8789', hasEpisode: true, status: 'connected' },
  shiro: { enabled: false },
  extensions: [
    { key: 'gh:repo/anime-index', name: 'Anime Index', enabled: true, isLocalIndex: true, localIndexUrl: 'http://127.0.0.1:8787' },
    { key: 'gh:repo/nyaa', name: 'Nyaa', enabled: true },
    { key: 'gh:repo/off', name: 'Disabled Ext', enabled: false }
  ]
})
assert.equal(options.length, 3)
assert.deepEqual(options.map((o) => o.id), ['remote', 'ext:gh:repo/anime-index', 'ext:gh:repo/nyaa'])
assert.equal(options[0].detail, 'Saved here')
assert.equal(options[1].detail, 'Local index · 127.0.0.1:8787')
assert.equal(options[2].detail, 'Extension')

const awayOptions = buildModalServerOptions({
  remote: { enabled: true, label: 'DESKTOP-1CSKRO8', url: 'http://192.168.1.50:8789', hasEpisode: false, status: 'away' }
})
assert.equal(awayOptions[0].detail, 'Not on Wi-Fi')

// 3. Default selection selects all; toggling never empties the selection
const allIds = resolveSelectedSourceIds(options, null)
assert.deepEqual(allIds, ['remote', 'ext:gh:repo/anime-index', 'ext:gh:repo/nyaa'])

const onlyRemoteStored = resolveSelectedSourceIds(options, ['remote', 'ext:stale-removed'])
assert.deepEqual(onlyRemoteStored, ['remote'])

const fallbackIfNoneMatch = resolveSelectedSourceIds(options, ['ext:gone'])
assert.deepEqual(fallbackIfNoneMatch, allIds)

let sel = toggleSourceId(options, allIds, 'ext:gh:repo/nyaa')
assert.equal(sel.blockedLast, false)
assert.deepEqual(sel.selectedIds, ['remote', 'ext:gh:repo/anime-index'])

sel = toggleSourceId(options, sel.selectedIds, 'ext:gh:repo/anime-index')
assert.equal(sel.blockedLast, false)
assert.deepEqual(sel.selectedIds, ['remote'])

// Cannot turn off the last remaining server
const blocked = toggleSourceId(options, sel.selectedIds, 'remote')
assert.equal(blocked.blockedLast, true)
assert.deepEqual(blocked.selectedIds, ['remote'])

// 4. Toolbar trigger labels and fetching wording
assert.equal(formatSourceTriggerLabel(options, allIds), 'All (3)')
assert.equal(formatSourceTriggerLabel(options, ['remote', 'ext:gh:repo/nyaa']), '2 / 3 sources')
assert.equal(formatSourceTriggerLabel(options, ['remote']), 'My NAS')
assert.equal(formatSourceTriggerLabel([], []), 'No sources')

assert.equal(formatFetchingServers(options, ['ext:gh:repo/anime-index']), 'Fetching from Anime Index…')
assert.equal(formatFetchingServers(options, ['ext:gh:repo/anime-index', 'ext:gh:repo/nyaa']), 'Fetching from Anime Index and Nyaa…')
assert.equal(formatFetchingServers(options, allIds), 'Fetching from My NAS, Anime Index + 1 more…')
assert.equal(formatFetchingServers(options, []), '')

// 5. Remote episode modal row
const row = remoteEpisodeToModalRow(
  { id: 'ep-abc', name: '[SubsPlease] Frieren - 01.mkv', size: 1_500_000_000, mtime: 1730000000000 },
  { serverLabel: 'My NAS', serverUrl: 'http://192.168.1.50:8789', episode: 1 }
)
assert.equal(row.kind, 'remote')
assert.equal(row.key, 'remote:ep-abc')
assert.equal(row.source.remote, true)
assert.equal(row.source.managed, true)
assert.equal(row.served.groupName, 'My NAS')
assert.equal(row.served.displayName, '[SubsPlease] Frieren - 01.mkv')
assert.equal(row.served.labels[0].text, 'Saved on My NAS')
assert.equal(row.remoteEpisode.id, 'ep-abc')

// 6. Media availability indicators — show level & episode level (including multi-ep spans)
const remoteEps = [
  { id: '1', episode: 1 },
  { id: '2', episode: 2, span: { first: 2, last: 4 } }
]
const showRemote = summarizeMediaAvailability({
  remoteEnabled: true,
  remoteLabel: 'My NAS',
  remoteEpisodes: remoteEps,
  offlineEpisodes: new Set([1]),
  localEpisodes: new Set()
})
assert.equal(showRemote.kind, 'remote')
assert.equal(showRemote.remoteCount, 4)
assert.equal(showRemote.label, 'My NAS · 4')
assert.match(showRemote.tooltip, /4 episodes on My NAS/)
assert.match(showRemote.tooltip, /1 saved offline/)

// Episode 3 covered by span 2..4 on remote NAS
const ep3 = summarizeMediaAvailability({
  remoteEnabled: true,
  remoteLabel: 'My NAS',
  remoteEpisodes: remoteEps,
  episode: 3
})
assert.equal(ep3.kind, 'remote')
assert.equal(ep3.label, 'My NAS')
assert.equal(ep3.hasRemote, true)

// Episode 1 saved offline takes priority over remote
const ep1 = summarizeMediaAvailability({
  remoteEnabled: true,
  remoteLabel: 'My NAS',
  remoteEpisodes: remoteEps,
  offlineEpisodes: new Set([1]),
  episode: 1
})
assert.equal(ep1.kind, 'offline')
assert.equal(ep1.label, 'Offline')
assert.match(ep1.tooltip, /Saved offline on this device/)
assert.match(ep1.tooltip, /Saved on My NAS/)

// Episode 5 only on local disk
const ep5 = summarizeMediaAvailability({
  remoteEnabled: true,
  remoteLabel: 'My NAS',
  remoteEpisodes: remoteEps,
  localEpisodes: new Set([5]),
  episode: 5
})
assert.equal(ep5.kind, 'local')
assert.equal(ep5.label, 'Local')

// Remote disabled ignores stale remoteEpisodes
const remoteOff = summarizeMediaAvailability({
  remoteEnabled: false,
  remoteLabel: 'My NAS',
  remoteEpisodes: remoteEps,
  episode: 3
})
assert.equal(remoteOff.kind, null)

// 7. OS-generated default hostname prefix stripping while preserving human names
assert.equal(shortDeviceLabel('DESKTOP-1CSKRO8'), '1CSKRO8')
assert.equal(shortDeviceLabel('DESKTOP-1CSKRO8.local'), '1CSKRO8')
assert.equal(shortDeviceLabel('LAPTOP-9K2M4N1'), '9K2M4N1')
assert.equal(shortDeviceLabel('WIN-A1B2C3D4'), 'A1B2C3D4')
assert.equal(shortDeviceLabel('PC-8F3A21'), '8F3A21')
assert.equal(shortDeviceLabel('DESKTOP-ABCDEFG'), 'ABCDEFG')
assert.equal(shortDeviceLabel("Anna's Desktop"), "Anna's Desktop")
assert.equal(shortDeviceLabel('Living Room Desktop'), 'Living Room Desktop')
assert.equal(shortDeviceLabel('Desktop-Office'), 'Desktop-Office')
assert.equal(shortDeviceLabel('Desktop'), 'Desktop')
assert.equal(remoteServerDisplayLabel({ mode: 'pc', serverName: 'DESKTOP-1CSKRO8' }), '1CSKRO8')
assert.equal(remoteServerDisplayLabel({ mode: 'pc', serverName: "Anna's Desktop" }), "Anna's Desktop")

// 8. Releases modal already-downloaded promotion & location labels
const offlineRow = offlineEpisodeToModalRow({ id: 'off-1', name: 'Frieren - 01.mkv', size: 800_000_000 }, { episode: 1 })
assert.equal(offlineRow.kind, 'offline')
assert.equal(offlineRow.served.labels[0].text, 'Saved offline · This device')

const diskRow = localFileToModalRow({ path: 'D:/Anime/Frieren - 01.mkv', size: 900_000_000 }, { episode: 1 })
assert.equal(diskRow.kind, 'localFile')
assert.equal(diskRow.served.labels[0].text, 'On this device')

const pcRow = remoteEpisodeToModalRow(
  { id: 'ep-pc', name: '[SubsPlease] Frieren - 01.mkv', size: 1_400_000_000 },
  { serverLabel: 'DESKTOP-1CSKRO8', episode: 1 }
)
assert.equal(pcRow.served.groupName, '1CSKRO8')
assert.equal(pcRow.served.labels[0].text, 'Saved on 1CSKRO8')

const internet1 = { key: 'net-1', title: '[SubsPlease] Frieren - 01.mkv', source: { name: 'Nyaa' }, served: { labels: [] } }
const localTorrent = { key: 'tor-1', title: '[Erai-raws] Frieren - 01.mkv', source: { managed: true, name: 'On this device (seeding)' }, served: { labels: [] } }
const internet2 = { key: 'net-2', title: '[ASW] Frieren - 01.mkv', source: { name: 'Nyaa' }, served: { labels: [] } }
const ordered = promoteDownloadedModalRows([internet1, localTorrent, internet2], [offlineRow, diskRow, pcRow])
assert.deepEqual(ordered.map((r) => r.key), ['offline:off-1', 'localfile:D:/Anime/Frieren - 01.mkv', 'tor-1', 'remote:ep-pc', 'net-1', 'net-2'])
assert.equal(ordered[2].served.labels[0].text, 'On this device')

// 9. Multiple local & remote server releases + sidecar audio dub badge
const multiRemote = findRemoteEpisodes([
  { id: 'r1', anilistId: 42, episode: 1, name: '[ASW] Deep Insanity - S01E01 [1080p HEVC].mkv', mtime: 100 },
  { id: 'r2', anilistId: 42, episode: 1, name: '[CW] Deep Insanity - S01E01 [Dual Audio][1080p].mkv', mtime: 200 },
  { id: 'r3', anilistId: 42, episode: 2, name: '[ASW] Deep Insanity - S01E02.mkv', mtime: 300 }
], 42, 1)
assert.deepEqual(multiRemote.map((r) => r.id), ['r2', 'r1'])

const localAsw = localFileToModalRow(
  { path: 'D:/.anime/Deep Insanity/Season 01/[ASW] Deep Insanity - S01E01 [1080p HEVC].mkv', size: 370_000_000 },
  { episode: 1, sidecarAudio: [{ label: 'Polish · VPL', languageLabel: 'Polish' }] }
)
const localCw = localFileToModalRow(
  { path: 'D:/.anime/Deep Insanity/Season 01/[CW] Deep Insanity - S01E01 [Dual Audio][1080p].mkv', size: 1_100_000_000 },
  { episode: 1 }
)
assert.equal(localAsw.served.labels.some((l) => l.text === '+ Polish · VPL'), true)
assert.equal(localAsw.served.terms.some((t) => t.text === '1080p'), true)
assert.equal(localAsw.served.terms.some((t) => t.text === 'HEVC'), true)
assert.equal(localCw.served.terms.some((t) => t.text === 'Dual Audio'), true)

const multiOrdered = promoteDownloadedModalRows(
  [internet1, internet2],
  [localAsw, localCw, ...multiRemote.map((ep) => remoteEpisodeToModalRow(ep, { serverLabel: 'My NAS', episode: 1 }))]
)
assert.deepEqual(multiOrdered.map((r) => r.key), [
  'localfile:D:/.anime/Deep Insanity/Season 01/[ASW] Deep Insanity - S01E01 [1080p HEVC].mkv',
  'localfile:D:/.anime/Deep Insanity/Season 01/[CW] Deep Insanity - S01E01 [Dual Audio][1080p].mkv',
  'remote:r2',
  'remote:r1',
  'net-1',
  'net-2'
])

// A file whose name states no episode is no episode, and not episode 0 (a prologue, which counts).
assert.deepEqual([...remoteEpisodeNumbers([{ episode: null }, { episode: '' }, {}, { episode: 0 }, { episode: '2' }])], [0, 2])
assert.deepEqual([...remoteEpisodeNumbers([{ episode: null }])], [])

console.log('mediaSources selftest: ok')
