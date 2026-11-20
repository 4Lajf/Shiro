// p7-7-15: the episode column's first build does not wait for MyAnimeList's rows, and grows past hidden rows in a few steps.
// run: node --experimental-default-type=module common/modules/anime/episodeColumnPace.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answerInHand, rowsToAdd } from './episodeColumnPace.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

// 1. An answer already in is taken; one still coming gives null at once; a failed one gives null.
{
  const done = Promise.resolve({ title: 'Romance Dawn' })
  await tick()
  assert.deepEqual(await answerInHand(done), { title: 'Romance Dawn' })
  assert.equal(await answerInHand('plain'), 'plain')
  assert.equal(await answerInHand(null), null)
  let release
  const coming = new Promise((resolve) => { release = resolve })
  const t0 = Date.now()
  assert.equal(await answerInHand(coming), null)
  assert.equal(Date.now() - t0 < 50, true, 'no wait for a row still coming')
  release({ title: 'late' })
  assert.deepEqual(await answerInHand(coming), { title: 'late' }, 'once in, it is taken')
  const failed = Promise.reject(new Error('down'))
  failed.catch(() => {})
  await tick()
  assert.equal(await answerInHand(failed), null)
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

// 3. The column uses both: the timer's growth and the first build's titles; the reader's own scrolling still adds 15.
{
  const svelte = readFileSync(new URL('../../modals/details/components/EpisodeList.svelte', import.meta.url), 'utf8')
  assert.match(svelte, /currentEpisodes\.length \+ rowsToAdd\(currentEpisodes\.length, maxEpisodes\)/)
  assert.match(svelte, /waitForMal \? await filler : \(await answerInHand\(filler\)\) \?\? \(malStillComing\.push\(filler\), null\)/)
  assert.match(svelte, /if \(malStillComing\.length\) Promise\.all\(malStillComing\)\.then\(\(\) => \{ if \(!cancelled\(\)\) load\(true\) \}\)/)
  assert.equal(svelte.match(/currentEpisodes\.length \+ maxEpisodes\)/g)?.length, 1, 'scrolling by hand adds 15')
}

console.log('episodeColumnPace selftest: ok')
