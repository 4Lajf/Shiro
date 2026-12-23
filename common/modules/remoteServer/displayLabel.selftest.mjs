import assert from 'node:assert/strict'
import {
  cleanReleaseTitle,
  extractEpisodeFromName,
  formatRemoteEpisodeLabel,
  formatRemoteItem,
  groupRemoteEpisodes
} from './displayLabel.js'

// 1. Strip full release filename bloat (group, resolution, codec, MultiSub, CRC, extension)
const raw = '[Erai-raws] Shuiro no Kamen - 01 [1080p CR WEBRip HEVC AAC][MultiSub][59F09659].mkv'
assert.equal(cleanReleaseTitle(raw), 'Shuiro no Kamen')
assert.equal(extractEpisodeFromName(raw), 1)
assert.deepEqual(formatRemoteItem({ name: raw, episode: 1 }), {
  title: 'Shuiro no Kamen',
  epLabel: 'Ep 1',
  fullLabel: 'Shuiro no Kamen · Ep 1'
})

// Preserve hyphenated subtitles while stripping trailing episode numbers
const hyphenTitle = '[Erai-raws] Tokyo Revengers - Santen Sensou-hen - 04 [1080p CR WEBRip HEVC AAC][MultiSub][11223344].mkv'
assert.equal(cleanReleaseTitle(hyphenTitle), 'Tokyo Revengers - Santen Sensou-hen')
assert.equal(extractEpisodeFromName(hyphenTitle), 4)

// Dot-separated scene release
assert.equal(cleanReleaseTitle('Cowboy.Bebop.S01E05.1080p.BluRay.x265.mkv'), 'Cowboy Bebop')
assert.equal(extractEpisodeFromName('Cowboy.Bebop.S01E05.1080p.BluRay.x265.mkv'), 5)

// Prefer mediaCache show title and keep short Ep N format
const cache = {
  101: { title: { userPreferred: 'Kusuriya no Hitorigoto 3rd Season' } },
  102: { title: { english: 'Cowboy Bebop' } }
}
assert.deepEqual(formatRemoteItem({ anilistId: 101, episode: 1, name: '[SubsPlease] raw.mkv' }, cache), {
  title: 'Kusuriya no Hitorigoto 3rd Season',
  epLabel: 'Ep 1',
  fullLabel: 'Kusuriya no Hitorigoto 3rd Season · Ep 1'
})
assert.equal(formatRemoteEpisodeLabel({ span: { first: 1, last: 12 } }), 'Ep 1-12')

// 2. Grouping & filtering for 4..100+ episodes
const episodes = [
  { id: 'a1', anilistId: 101, episode: 1, mtime: 100 },
  { id: 'b3', anilistId: 102, episode: 3, mtime: 300 },
  { id: 'b1', anilistId: 102, episode: 1, mtime: 200 },
  { id: 'b2', anilistId: 102, episode: 2, mtime: 250 }
]
const grouped = groupRemoteEpisodes(episodes, cache)
assert.equal(grouped.length, 2)
// Most recent show (Cowboy Bebop, mtime 300) comes first, with episodes sorted ascending
assert.equal(grouped[0].title, 'Cowboy Bebop')
assert.deepEqual(grouped[0].episodes.map((x) => x.epLabel), ['Ep 1', 'Ep 2', 'Ep 3'])
assert.equal(grouped[1].title, 'Kusuriya no Hitorigoto 3rd Season')
assert.equal(grouped[1].episodes.length, 1)

// Filtering narrows across all episodes
const filtered = groupRemoteEpisodes(episodes, cache, { query: 'ep 2' })
assert.equal(filtered.length, 1)
assert.equal(filtered[0].episodes.length, 1)
assert.equal(filtered[0].episodes[0].epLabel, 'Ep 2')

console.log('displayLabel.selftest.mjs: OK')
