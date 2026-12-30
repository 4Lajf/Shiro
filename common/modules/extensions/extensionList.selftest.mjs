// Selftest for neutral local ranking over structured release lists returned by installed extensions (`source.list(query)`).
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/extensions/extensionList.selftest.mjs
import assert from 'node:assert/strict'
import {
  isListFilePayload,
  isRankResponsePayload,
  isStructuredListPayload,
  hashesMissingSeeders,
  rankExtensionList,
  chooseExtensionListDownload
} from './extensionList.js'

const HEX = (c) => c.repeat(40)

// Minimal valid `.list.json` v2 payload (matching listOrderRules.js / orderedList.js schema).
function sampleListFile () {
  const h1 = HEX('a')
  const h2 = HEX('b')
  const h3 = HEX('c')
  return {
    v: 2,
    anilistId: 154587,
    episode: 1,
    builtAt: '2026-11-25T00:00:00Z',
    releases: [
      {
        key: `torrent:${h1}`,
        hash: h1,
        kind: 'torrent',
        title: '[GroupA] Sample Show - 01 (1080p) [11111111].mkv',
        link: `magnet:?xt=urn:btih:${h1}`,
        size: 1_400_000_000,
        seeders: 45,
        downloads: 500,
        uploaded: '2026-11-20T12:00:00Z',
        group: 'GroupA',
        groupName: 'GroupA',
        displayName: '[GroupA] Sample Show - 01 (1080p)',
        trusted: true,
        seadex: false,
        seadexBest: false,
        adult: false,
        episodesCovered: 1,
        section: 'recommended',
        ladderSection: 'simulcast'
      },
      {
        key: `torrent:${h2}`,
        hash: h2,
        kind: 'torrent',
        title: '[GroupB] Sample Show - 01 (720p) [22222222].mkv',
        link: `magnet:?xt=urn:btih:${h2}`,
        size: 700_000_000,
        seeders: null,
        downloads: 120,
        uploaded: '2026-11-20T12:05:00Z',
        group: 'GroupB',
        groupName: 'GroupB',
        displayName: '[GroupB] Sample Show - 01 (720p)',
        trusted: true,
        seadex: false,
        seadexBest: false,
        adult: false,
        episodesCovered: 1,
        section: 'recommended',
        ladderSection: 'simulcast'
      },
      {
        key: `torrent:${h3}`,
        hash: h3,
        kind: 'torrent',
        title: '[AdultGrp] Sample Show - 01 (1080p) [33333333].mkv',
        link: `magnet:?xt=urn:btih:${h3}`,
        size: 1_200_000_000,
        seeders: 20,
        uploaded: '2026-11-20T12:10:00Z',
        group: 'AdultGrp',
        groupName: 'AdultGrp',
        displayName: '[AdultGrp] Sample Show - 01 (1080p)',
        trusted: false,
        adult: true,
        episodesCovered: 1,
        section: 'recommended',
        ladderSection: 'recent'
      }
    ],
    facts: {},
    proofs: {},
    judgements: {},
    downloadRows: [
      {
        key: `torrent:${h1}`,
        btih: h1,
        kind: 'torrent',
        name: '[GroupA] Sample Show - 01 (1080p) [11111111].mkv',
        size: 1_400_000_000,
        seeders: 45,
        trusted: true,
        adult: false,
        resolution: '1080',
        group: 'GroupA',
        verified: true
      },
      {
        key: `torrent:${h2}`,
        btih: h2,
        kind: 'torrent',
        name: '[GroupB] Sample Show - 01 (720p) [22222222].mkv',
        size: 700_000_000,
        seeders: 12,
        trusted: true,
        adult: false,
        resolution: '720',
        group: 'GroupB',
        verified: true
      }
    ]
  }
}

// 1. Payload type detection
assert.equal(isListFilePayload(sampleListFile()), true)
assert.equal(isRankResponsePayload(sampleListFile()), false)
assert.equal(isStructuredListPayload(sampleListFile()), true)
assert.equal(isRankResponsePayload({ sections: { recommended: [] } }), true)
assert.equal(isStructuredListPayload({ sections: { recommended: [] } }), true)
assert.equal(isStructuredListPayload(null), false)
assert.equal(isStructuredListPayload([]), false)
assert.equal(isStructuredListPayload({ v: 1, releases: [] }), false)

// 2. Collecting hashes missing seeders (for native TORRENT.scrape)
assert.deepEqual(hashesMissingSeeders(sampleListFile()), [HEX('b')], 'only torrent rows with null/missing seeders are collected')
assert.deepEqual(hashesMissingSeeders({
  sections: {
    recommended: [
      { hash: HEX('d'), kind: 'torrent', seeders: null },
      { hash: HEX('e'), kind: 'nzb', seeders: null },
      { hash: HEX('f'), kind: 'torrent', seeders: 5 }
    ]
  }
}), [HEX('d')], 'skips NZBs and already-counted torrents in RankResponse')

// 3. Ranking a pre-sectioned RankResponse (including adult filtering & seeder checks)
{
  const h1 = HEX('1')
  const h2 = HEX('2')
  const res = rankExtensionList({
    sections: {
      recommended: [
        { key: `torrent:${h1}`, hash: h1, kind: 'torrent', title: '[Sub] Show - 01 (1080p)', link: `magnet:?xt=urn:btih:${h1}`, seeders: null, adult: false },
        { key: `torrent:${h2}`, hash: h2, kind: 'torrent', title: '[Adult] Show - 01 (1080p)', link: `magnet:?xt=urn:btih:${h2}`, seeders: 10, adult: true }
      ],
      raw: [
        { key: `torrent:${h1}`, hash: h1, kind: 'torrent', title: '[Sub] Show - 01 (1080p)', link: `magnet:?xt=urn:btih:${h1}`, seeders: null, adult: false }
      ]
    },
    autoplay: `torrent:${h1}`
  }, {
    anilistId: 154587,
    episode: 1,
    app: { adult: 'none' },
    checks: { [h1]: { seeders: 18, at: Date.now() } }
  })
  assert.equal(res?.status, 'ok')
  assert.equal(res?.source, 'extension-rank')
  assert.equal(res?.view?.results?.length, 1, 'adult row is filtered when adult=none')
  assert.equal(res?.view?.results?.[0]?.seeders, 18, 'native TORRENT.scrape seeder checks apply to unmeasured rows')
  assert.equal(res?.view?.autoplay?.hash, h1, 'autoplay resolves by key')
}

// 4. Invalid payloads return null cleanly
assert.equal(rankExtensionList(null, { anilistId: 1, episode: 1 }), null)
assert.equal(chooseExtensionListDownload({ sections: { recommended: [] } }, { anilistId: 1, episode: 1 }), null)

console.log('extensionList selftest: ok')
