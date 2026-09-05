import assert from 'node:assert/strict'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { resolveReleaseToTarget } from '../common/modules/seasonal/grab/resolve.js'

const target = { anilistId: 1, nextEpisode: 1, enabled: true, format: 'TV', seasonHint: 1,
  titles: ['Monster', 'モンスター', 'Монстр', '怪物'], rawSearchTitles: ['Monster', 'モンスター', 'Монстр', '怪物'],
  progress: 0, latestAired: 74, episodes: 74, behind: 0, year: 2004 }
const settings = { enabled: true, groups: [], autoGrab: true, allowRemake: true, resolution: '1080' }
const makeItem = (title, i = 1) => ({ title, infoHash: i.toString(16).padStart(40, '0'), seeders: 100,
  size: 1024 ** 3, trusted: true, kind: 'torrent' })
const originalFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('Offline title regression') }
try {
  for (const title of [
    '[Group] Re:Monster S01E01 [1080p]',
    '[Group] My Little Monster S01E01 [1080p]',
    '[Group] Monster Eater S01E01 [1080p]',
    '[Group] Monster Girl Doctor Season 1 [1080p]',
    '[Group] S-Rank Monster no Behemoth - 01 [1080p]',
    '[Group] Monogatari Series - Off and Monster Season - 01 [1080p]'
  ]) {
    const picked = await pickAcceptableRelease([makeItem(title)], target, settings, {})
    assert.equal(picked.ok, false, title)
  }
  for (const title of [
    '[Group] Monster (2004) - 01 [1080p]',
    '[Group] Monster S01E01 [1080p]',
    '[Group] モンスター (Monster) - 01 [1080p]',
    '[Group] Monster | モンスター - 01 [1080p]',
    '[Group] モンスター | Monster - 01 [1080p]',
    '[Group] Another + Monster S01E01 [1080p]'
  ]) {
    const picked = await pickAcceptableRelease([makeItem(title)], target, settings, {})
    assert.equal(picked.ok, true, title)
  }
  const actualLongAlias = { ...target, year: null, titles: ['My Little Monster', 'Monster', 'モンスター'],
    rawSearchTitles: ['My Little Monster', 'Monster', 'モンスター'] }
  assert.equal((await pickAcceptableRelease([makeItem('[Group] My Little Monster S01E01 [1080p]')], actualLongAlias, settings, {})).ok, true)
  const catalogHeadTarget = { ...target, year: null, titles: ['Code Geass: Lelouch of the Rebellion', 'Code Geass', 'geass'],
    rawSearchTitles: ['Code Geass: Lelouch of the Rebellion', 'geass'] }
  assert.equal((await pickAcceptableRelease([makeItem('[Group] Code Geass Season 1 (BD 1080p)')], catalogHeadTarget, settings, {})).ok, true)
  // A lossy parser result must not erase the original listing's identity qualifier.
  assert.equal((await resolveReleaseToTarget({ animeTitle: 'Monster', episodeNumber: '1',
    raw: { file_name: 'Monster - 01' } }, target,
  { releaseTitle: '[Group] Re:Monster - 01 [1080p]' })).ok, false)
  const correct = makeItem('[Group] Monster (2004) - 01 [1080p]', 2)
  const wrong = makeItem('[Group] My Little Monster S01E01 [1080p]', 3)
  wrong.seeders = 10000
  assert.equal((await pickAcceptableRelease([wrong, correct], target, settings, {})).item.infoHash, correct.infoHash)
} finally { globalThis.fetch = originalFetch }
console.log('PASS alias-specific anchoring: multilingual names, original qualifiers, bilingual and collection segments, and actual picker ranking')
