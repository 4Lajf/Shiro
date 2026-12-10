// p7-7-15: the episode column's first build does not wait for MyAnimeList's rows, grows past hidden rows in a few steps, and a
// rebuild keeps the rows on screen.
// run: node --experimental-default-type=module common/modules/anime/episodeColumnPace.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answerNow } from './episodeColumnPace.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

// 1. An answer already in is taken (a miss in as null, a failure as null); one still coming says so at once, and is taken once in.
{
  const done = Promise.resolve({ title: 'Romance Dawn', filler: false })
  await tick()
  assert.deepEqual(await answerNow(done), { done: true, value: { title: 'Romance Dawn', filler: false } })
  assert.deepEqual(await answerNow('plain'), { done: true, value: 'plain' })
  assert.deepEqual(await answerNow(null), { done: true, value: null })
  const miss = Promise.resolve(null)
  await tick()
  assert.deepEqual(await answerNow(miss), { done: true, value: null }, 'a miss that came is in: no rebuild for it')
  let release
  const coming = new Promise((resolve) => { release = resolve })
  const t0 = Date.now()
  assert.deepEqual(await answerNow(coming), { done: false, value: null })
  assert.equal(Date.now() - t0 < 50, true, 'no wait for a row still coming')
  release({ filler: true })
  assert.deepEqual(await answerNow(coming), { done: true, value: { filler: true } }, 'once in, it is taken')
  const failed = Promise.reject(new Error('down'))
  failed.catch(() => {})
  await tick()
  assert.deepEqual(await answerNow(failed), { done: true, value: null })
}

// 2. The column uses answerNow for immediate first build, rebuilds once MAL arrives, and paginates long series in pages of 12.
{
  const svelte = readFileSync(new URL('../../modals/details/components/EpisodeList.svelte', import.meta.url), 'utf8')
  assert.match(svelte, /const PAGINATE_THRESHOLD = 15/)
  assert.match(svelte, /const PAGE_SIZE = 12/)
  assert.match(svelte, /const mal = waitForMal \? \{ done: true, value: await filler \} : await answerNow\(filler\)\r?\n\s*if \(!mal\.done\) malStillComing\.push\(filler\)/)
  assert.match(svelte, /episodeTitle\(\{ \.\.\.titleSources, mal: mal\.value \}\)/)
  assert.match(svelte, /airingAt: validatedAiringAt, filler: mal\.value, dubAiring:/)
  assert.doesNotMatch(svelte, /await filler \}\)/, 'no title waits on its own for the row')
  assert.match(svelte, /if \(malStillComing\.length\) Promise\.all\(malStillComing\)\.then\(\(\) => \{ if \(!cancelled\(\)\) load\(true\) \}\)/)
}

console.log('episodeColumnPace selftest: ok')
