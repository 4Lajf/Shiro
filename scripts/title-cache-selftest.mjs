import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const file = pathToFileURL(process.cwd() + '/common/modules/seasonal/grab/titleNormalize.js')
process.env.SHIRU_NO_TITLE_CACHE = '1'
const baseline = await import(file.href + '?cache-test-off')
delete process.env.SHIRU_NO_TITLE_CACHE
process.env.SHIRU_TITLE_CACHE_MAX = '128'
const cached = await import(file.href + '?cache-test-on')
delete process.env.SHIRU_TITLE_CACHE_MAX
const titles = ['Shingeki no Kyojin', 'Attack on Titan Season 2', 'K-ON!', 'K-ON!!', 'Lupin III Part I', 'Lupin III Part III', '進撃の巨人 第2期', 'Ryuusui', 'Ryusui', 'Show S01-S04', 'Show Season 02', 'Show 2nd Season', 'No. 6', '86', 'Fate/stay night', '', 'a\u0000b', 'b\u0000c', 'a\u0000b\u0000c', 'c']
const compare = () => {
  for (const title of titles) {
    for (const name of ['foldAlnum', 'normalizeSeasonScript', 'stripSeasonWords']) assert.deepEqual(cached[name](title),baseline[name](title),name + ':' + title)
    for (const other of titles) assert.equal(cached.titlesLooselyMatch(title,other),baseline.titlesLooselyMatch(title,other))
  }
}
compare(); compare()
const cold = cached.stripSeasonWords('Mutation Show Season 3'); cold.body = 'poison'; cold.season = 99
assert.deepEqual(cached.stripSeasonWords('Mutation Show Season 3'),baseline.stripSeasonWords('Mutation Show Season 3'))
const warm = cached.stripSeasonWords('Mutation Show Season 3'); warm.body = 'poison again'
assert.deepEqual(cached.stripSeasonWords('Mutation Show Season 3'),baseline.stripSeasonWords('Mutation Show Season 3'))
for (let i=0;i<600;i++) { cached.foldAlnum('Cache eviction '+i);cached.normalizeSeasonScript('Cache eviction '+i);cached.stripSeasonWords('Cache eviction '+i);cached.titlesLooselyMatch('Cache eviction '+i,'Unrelated title '+i) }
compare()
assert.equal(cached.titlesLooselyMatch('a\u0000b','c'),baseline.titlesLooselyMatch('a\u0000b','c'))
assert.equal(cached.titlesLooselyMatch('a','b\u0000c'),baseline.titlesLooselyMatch('a','b\u0000c'))
assert.equal(cached.titlesLooselyMatch('\u0000abc','abc'), true)
assert.equal(cached.titlesLooselyMatch('','abc\u0000abc'), false)
console.log('Title cache cold/warm/eviction/mutation/pair-key equivalence passed')
