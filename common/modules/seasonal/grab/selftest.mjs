/**
 * Lightweight unit checks for AutoGrab pure helpers.
 * Run from vendor/Shiru:
 *   node --experimental-default-type=module common/modules/seasonal/grab/selftest.mjs
 */
import assert from 'node:assert/strict'
import { acceptCandidate, inQuietHours, resolutionLadder, groupLadder } from './filters.js'
import { buildSearchQueries } from './searchQueries.js'
import {
  expandTitleVariants,
  releaseMatchesTargetTitles,
  foldParticles,
  foldAlnum,
  titlesLooselyMatch,
  isLatinSearchable,
  collectTitleSources,
  foldDiacritics,
  stripTvMarker
} from './titleNormalize.js'
import { countOnDiskEpisodes, countBehindDisk, localDiskKey } from './localDisk.js'

let passed = 0
function ok (name, fn) {
  try {
    fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.error(`  ✗ ${name}`)
    console.error(e)
    process.exitCode = 1
  }
}

console.log('filters')
ok('accepts matching trusted release', () => {
  const item = { title: 'x', trusted: true, remake: false, infoHash: 'abc', link: '', guid: '', pubDate: '', seeders: 1 }
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  const target = { anilistId: 1, nextEpisode: 4, enabled: true, titles: [] }
  const settings = { groups: ['SubsPlease'], trustedOnly: true, allowRemake: false, resolution: '1080', perShow: {} }
  assert.equal(acceptCandidate(item, parsed, target, settings).ok, true)
})

ok('rejects wrong episode (progress+1 policy)', () => {
  const item = { title: 'x', trusted: true, remake: false, infoHash: 'abc', link: '', guid: '', pubDate: '', seeders: 1 }
  const parsed = { episodeNumber: 7, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  const target = { anilistId: 1, nextEpisode: 4, enabled: true, titles: [] }
  const settings = { groups: ['SubsPlease'], trustedOnly: true, allowRemake: false, resolution: '1080', perShow: {} }
  assert.equal(acceptCandidate(item, parsed, target, settings).reason, 'wrong_episode')
})

ok('rejects untrusted when trustedOnly', () => {
  const item = { title: 'x', trusted: false, remake: false, infoHash: 'abc', link: '', guid: '', pubDate: '', seeders: 1 }
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  const target = { anilistId: 1, nextEpisode: 4, enabled: true, titles: [] }
  const settings = { groups: ['SubsPlease'], trustedOnly: true, allowRemake: false, resolution: '1080', perShow: {} }
  assert.equal(acceptCandidate(item, parsed, target, settings).reason, 'not_trusted')
})

ok('rejects remake when disallowed', () => {
  const item = { title: 'x', trusted: true, remake: true, infoHash: 'abc', link: '', guid: '', pubDate: '', seeders: 1 }
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  const target = { anilistId: 1, nextEpisode: 4, enabled: true, titles: [] }
  const settings = { groups: ['SubsPlease'], trustedOnly: true, allowRemake: false, resolution: '1080', perShow: {} }
  assert.equal(acceptCandidate(item, parsed, target, settings).reason, 'remake')
})

ok('rejects wrong group', () => {
  const item = { title: 'x', trusted: true, remake: false, infoHash: 'abc', link: '', guid: '', pubDate: '', seeders: 1 }
  const parsed = { episodeNumber: 4, releaseGroup: 'HorribleSubs', videoResolution: '1080' }
  const target = { anilistId: 1, nextEpisode: 4, enabled: true, titles: [] }
  const settings = { groups: ['SubsPlease'], trustedOnly: true, allowRemake: false, resolution: '1080', perShow: {} }
  assert.equal(acceptCandidate(item, parsed, target, settings).reason, 'wrong_group')

  // group ladder: list order is priority
  assert.deepEqual(groupLadder(target, { groups: ['SubsPlease', 'Erai-raws'], perShow: {} }), ['SubsPlease', 'Erai-raws'])
  assert.deepEqual(groupLadder({ ...target, preferredGroup: 'Erai-raws' }, { groups: ['SubsPlease'], perShow: {} }), ['Erai-raws'])
  assert.deepEqual(groupLadder(target, { groups: [], perShow: {} }), [null])
  assert.deepEqual(
    groupLadder(target, { groups: ['SubsPlease', 'HorribleSubs'], blacklistGroups: ['HorribleSubs'], perShow: {} }),
    ['SubsPlease']
  )
})

ok('rejects blacklisted group', () => {
  const item = { title: 'x', trusted: true, remake: false, infoHash: 'abc', link: '', guid: '', pubDate: '', seeders: 1 }
  const parsed = { episodeNumber: 4, releaseGroup: 'HorribleSubs', videoResolution: '1080' }
  const target = { anilistId: 1, nextEpisode: 4, enabled: true, titles: [] }
  const settings = {
    groups: ['SubsPlease', 'HorribleSubs'],
    blacklistGroups: ['HorribleSubs'],
    trustedOnly: true,
    allowRemake: false,
    resolution: '1080',
    perShow: {}
  }
  assert.equal(acceptCandidate(item, parsed, target, settings).reason, 'blacklisted_group')
  // per-show preferred still wins
  assert.equal(
    acceptCandidate(item, parsed, { ...target, preferredGroup: 'HorribleSubs' }, settings).ok,
    true
  )
})

ok('quiet hours overnight wrap', () => {
  const d = new Date()
  d.setHours(23, 0, 0, 0)
  assert.equal(inQuietHours(d, { start: '22:00', end: '06:00' }), true)
  d.setHours(7, 0, 0, 0)
  assert.equal(inQuietHours(d, { start: '22:00', end: '06:00' }), false)
  d.setHours(3, 0, 0, 0)
  assert.equal(inQuietHours(d, { start: '22:00', end: '06:00' }), true)
})

ok('quiet hours null = off', () => {
  assert.equal(inQuietHours(Date.now(), null), false)
})

ok('resolution ladder descends', () => {
  assert.deepEqual(resolutionLadder('1080'), ['1080', '720', '540', '480', ''])
})

console.log('titleNormalize')
ok('wo/o + compound + S3 vs 3rd Season', () => {
  const al = 'Jidou Hanbaiki ni Umarekawatta Ore wa Meikyuu wo Samayou 3rd Season'
  const nyaa = 'Jidouhanbaiki ni Umarekawatta Ore wa Meikyuu o Samayou S3'
  const { titles } = expandTitleVariants([al])
  assert.equal(releaseMatchesTargetTitles(nyaa, titles), true)
})

ok('quote vs tilde Megami', () => {
  const al = 'Megami "Isekai Tensei Nani ni Naritai Desu ka" Ore "Yuusha no Rokkotsu de"'
  const nyaa = 'Megami ~Isekai Tensei Nani ni Naritai Desu ka~ Ore ~Yuusha no Rokkotsu de~'
  assert.equal(titlesLooselyMatch(al, nyaa), true)
})

ok('foldParticles wo→o', () => {
  assert.equal(foldParticles('Meikyuu wo Samayou'), 'meikyuu o samayou')
})

ok('foldAlnum strips punctuation', () => {
  assert.equal(foldAlnum('a~b'), foldAlnum('a"b"'))
})

ok('rejects CJK as searchable', () => {
  assert.equal(isLatinSearchable('乙女怪獣キャラメリゼ'), false)
  assert.equal(isLatinSearchable('Otome Kaijuu Caramelise'), true)
})

ok('Nyaa Carameliser spelling matches AL Caramelise', () => {
  const media = {
    title: {
      romaji: 'Otome Kaijuu Caramelise',
      english: 'Kaiju Girl Caramelise',
      userPreferred: 'Otome Kaijuu Caramelise'
    },
    synonyms: []
  }
  const { searchPriority, matchTitles } = collectTitleSources(media)
  const { titles } = expandTitleVariants(matchTitles, { forSearch: searchPriority })
  assert.equal(releaseMatchesTargetTitles('Otome Kaijuu Carameliser', titles), true)
  assert.equal(releaseMatchesTargetTitles('KAIJU GIRL CARAMELISE', titles), true)
  assert.ok(buildSearchQueries(
    { nextEpisode: 3, titles, searchQueries: [], preferredGroup: undefined },
    { groups: ['SubsPlease'], resolution: '1080' }
  ).some((q) => /caramelise/i.test(q.q) && /\b3\b|03/.test(q.q)))
})

ok('never searches native — romaji then english', () => {
  const media = {
    title: {
      userPreferred: '乙女怪獣キャラメリゼ',
      romaji: 'Otome Kaijuu Caramelise',
      english: 'Caramelize - My Otome Kaiju',
      native: '乙女怪獣キャラメリゼ'
    },
    synonyms: ['乙女怪獣キャラメリゼ', 'Otome Kaiju Caramelise']
  }
  const { searchPriority, matchTitles } = collectTitleSources(media)
  assert.equal(searchPriority[0], 'Otome Kaijuu Caramelise')
  assert.ok(searchPriority.includes('Caramelize - My Otome Kaiju'))
  assert.ok(!searchPriority.some((t) => /[\u3040-\u9fff]/.test(t)))
  assert.ok(!matchTitles.some((t) => /[\u3040-\u9fff]/.test(t)))

  const { searchQueries } = expandTitleVariants(matchTitles, { forSearch: searchPriority })
  assert.ok(searchQueries.length >= 1)
  assert.ok(searchQueries.every((q) => !/[\u3040-\u9fff]/.test(q)))
  assert.ok(searchQueries[0].includes('otome') || searchQueries[0].includes('caramelise'))
})

ok('overrides beat romaji for search', () => {
  const media = { title: { romaji: 'Long Official Romaji Title Here', english: 'English Title Here' } }
  const { searchPriority } = collectTitleSources(media, { titleOverrides: ['Custom Nyaa Stem'] })
  assert.equal(searchPriority[0], 'Custom Nyaa Stem')
})

ok('& and and fold', () => {
  assert.equal(titlesLooselyMatch('Spy x Family', 'Spy x Family'), true)
  assert.equal(foldAlnum('Foo & Bar'), foldAlnum('Foo and Bar'))
})

ok('diacritics fold', () => {
  assert.equal(foldDiacritics('Café'), 'Cafe')
  assert.equal(foldAlnum('Café Latte Show'), foldAlnum('Cafe Latte Show'))
})

ok('strip (TV) marker', () => {
  assert.equal(stripTvMarker('Some Show (TV)'), 'Some Show')
})

ok('no false positive short substring', () => {
  assert.equal(titlesLooselyMatch('One', 'One Piece'), false)
  assert.equal(titlesLooselyMatch('Kai', 'Kaijuu No. 8'), false)
})

ok('Re:Zero style colon kept as searchable', () => {
  assert.equal(isLatinSearchable('Re:Zero kara Hajimeru Isekai Seikatsu'), true)
  const { searchQueries } = expandTitleVariants(['Re:Zero kara Hajimeru Isekai Seikatsu'])
  assert.ok(searchQueries.some((q) => q.includes('re') && q.includes('zero')))
})

console.log('localDisk')
ok('countOnDiskEpisodes counts any mapped eps for media', () => {
  const map = {
    [localDiskKey(10, 1)]: true,
    [localDiskKey(10, 3)]: true,
    [localDiskKey(11, 1)]: true
  }
  assert.equal(countOnDiskEpisodes(10, map), 2)
  assert.equal(countOnDiskEpisodes(11, map), 1)
  assert.equal(countOnDiskEpisodes(99, map), 0)
})
ok('countBehindDisk stays ready-only when caught up', () => {
  const map = { [localDiskKey(10, 3)]: true }
  const r = countBehindDisk({ media: { id: 10 }, progress: 3, latestAired: 3, behind: 0 }, map)
  assert.equal(r.ready, 0)
  assert.equal(r.missing, 0)
  assert.equal(countOnDiskEpisodes(10, map), 1)
})

console.log(`\n${passed} assertions passed`)
