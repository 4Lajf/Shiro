import assert from 'node:assert/strict'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { resolveReleaseToTarget } from '../common/modules/seasonal/grab/resolve.js'
import { parseReleaseTitle } from '../common/modules/anime/anitomyParse.js'
import { toRankCandidate } from '../common/modules/seasonal/grab/rankCandidates.js'
import { bytesPerEpisode } from '../common/modules/seasonal/grab/variety.js'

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
    '[Group] Monogatari Series - Off and Monster Season - 01 [1080p]',
    // A number before another number names an installment; a phrase a dash opens, another work; a parenthesis after the tags too.
    '(Group)_Monster_2 2_-_02_[1080p]',
    '[Group] - Monster 2 Ep.2 [1080p]',
    '(Group) Monster - The Other Doctor - 01 [1080p]',
    '[Group] (Other Doctor) Monster 01 [1080p]',
    '[Group] Monster vs Aliens - 01 [1080p]'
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
    '[Group] Another + Monster S01E01 [1080p]',
    '(Group)_Monster_-_01_[1080p]',
    '[Group] - Monster 01 [1080p]',
    // An episode label glued to its number after a dash is copy, no phrase of another work's.
    '[Group] Monster - EP01 [1080p]',
    '[Group] Monster - Ep.01 VOSTFR (1080p)',
    // A version tag after the name is copy as well.
    '[Group] Monster v2 - 01 [1080p]'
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

const rangeTarget = { ...target, year: null, seasonHint: 2, mappedEpisode: 25, absoluteEpisode: 51,
  titles: ['Example Saga: Star Crusaders 2nd Season', 'Example Saga: Star Crusaders', 'Example Saga'],
  rawSearchTitles: ['Example Saga: Star Crusaders 2nd Season'] }
for (const delimiter of ['~', '-', '–']) {
  const title = `[Group] Example Saga - Star Crusaders (2nd Season) - 25 ${delimiter} 48 [1080p]`
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), rangeTarget, { releaseTitle: title })).ok, true, title)
}
for (const title of [
  '[Group] Example Saga - Other Story (2nd Season) - 25 ~ 48 [1080p]',
  '[Group] Example Saga - Star Crusaders (2nd Season) - 26 ~ 48 [1080p]'
]) {
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), rangeTarget, { releaseTitle: title })).ok, false, title)
}
console.log('PASS title ownership across explicit episode ranges, with wrong-title and wrong-episode negatives')

const rangeCandidate = (title, extra = {}, movie = false) => toRankCandidate(
  { title, size: 24 * 1024 ** 3, ...extra }, { episodeNumber: '25' },
  { target: movie ? { ...rangeTarget, format: 'MOVIE' } : rangeTarget })
for (const delimiter of ['~', '-', '–']) {
  const title = `Example Saga - 25 ${delimiter} 48 [1080p]`
  const ranked = rangeCandidate(title)
  assert.equal(ranked.episodesCovered, 24, title)
  assert.equal(bytesPerEpisode(ranked), 1024 ** 3)
  assert.equal(bytesPerEpisode(rangeCandidate(title, { sizeIsPerFile: true })), 24 * 1024 ** 3)
  assert.equal(rangeCandidate(title, {}, true).episodesCovered, 1)
}
for (const title of [
  'Example Saga - 48 ~ 25 [1080p]',
  'Example Saga - 2004 ~ 2005 [1080p]',
  'Example Saga - 1920x1080 [BD]',
  'Example Saga - 25 - 48 Hours Later [1080p]',
  'Example Saga Season 1-2 [1080p]',
  'Example Saga - 25 ~ unknown [1080p]'
]) assert.equal(rangeCandidate(title).episodesCovered, 1, title)
for (const title of ['Example Saga - 48-25 [1080p]', 'Example Saga - 48 ~ 25 [1080p]', 'Example Saga - 0-0 [1080p]']) {
  const parsed = await parseReleaseTitle(title)
  assert.equal(toRankCandidate({ title, size: 24 * 1024 ** 3 }, parsed, { target: rangeTarget }).episodesCovered, 1, title)
}
for (const title of ['Example Saga - 0-24 [1080p]', 'Example Saga - 00 ~ 25 [1080p]']) {
  const parsed = await parseReleaseTitle(title)
  assert.equal(toRankCandidate({ title, size: 24 * 1024 ** 3 }, parsed, { target: rangeTarget }).episodesCovered,
    title.includes('25') ? 25 : 24, title)
}
console.log('PASS explicit range size counting: lossy parser, per-file sizes, films, malformed ranges, years and dimensions')
