// p7-7-15: the episode column's first build does not wait for MyAnimeList's rows, grows past hidden rows in a few steps, and a
// rebuild keeps the rows on screen.
// run: node --experimental-default-type=module common/modules/anime/episodeColumnPace.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answerNow, rowsToAdd } from './episodeColumnPace.js'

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

// 2. Growing while the column cannot scroll: at least 15 at a time, then as many as are shown. One Piece's 1181 rows, of which the
// first shown after episode 1 is 1124: reached in 7 steps instead of 75 (0.7 s instead of 7.5 s at one step per 0.1 s).
{
  assert.equal(rowsToAdd(0, 15), 15)
  assert.equal(rowsToAdd(15, 15), 15)
  assert.equal(rowsToAdd(30, 15), 30)
  let shown = 15
  let steps = 0
  while (shown < 1124) { shown = Math.min(1181, shown + rowsToAdd(shown, 15)); steps++ }
  assert.equal(steps, 7)
  let old = 15
  let oldSteps = 0
  while (old < 1124) { old += 15; oldSteps++ }
  assert.equal(oldSteps, 74)
}

// 3. The column uses them: the timer's growth, the first build's rows (title and mark), the rebuild once the rest came, and a
// rebuild keeping the rows on screen; the reader's own scrolling still adds 15, and a reversed order starts again at 15.
{
  const svelte = readFileSync(new URL('../../modals/details/components/EpisodeList.svelte', import.meta.url), 'utf8')
  assert.match(svelte, /currentEpisodes\.length \+ rowsToAdd\(currentEpisodes\.length, maxEpisodes\)/)
  assert.match(svelte, /const mal = waitForMal \? \{ done: true, value: await filler \} : await answerNow\(filler\)\r?\n\s*if \(!mal\.done\) malStillComing\.push\(filler\)/)
  assert.match(svelte, /episodeTitle\(\{ \.\.\.titleSources, mal: mal\.value \}\)/)
  assert.match(svelte, /airingAt: validatedAiringAt, filler: mal\.value, dubAiring:/)
  assert.doesNotMatch(svelte, /await filler \}\)/, 'no title waits on its own for the row')
  assert.match(svelte, /if \(malStillComing\.length\) Promise\.all\(malStillComing\)\.then\(\(\) => \{ if \(!cancelled\(\)\) load\(true\) \}\)/)
  assert.match(svelte, /keepRows = currentEpisodes\.length\r?\n/)
  assert.match(svelte, /const rows = Math\.max\(maxEpisodes, keepRows\)\r?\n\s*keepRows = 0/)
  assert.equal(svelte.match(/\.slice\(0, rowsToShow\(\)\)/g)?.length, 2)
  assert.equal(svelte.match(/currentEpisodes\.length \+ maxEpisodes\)/g)?.length, 1, 'scrolling by hand adds 15')
}

console.log('episodeColumnPace selftest: ok')
