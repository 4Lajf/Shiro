/**
 * Downloads shows a dash, not a made-up "of 0", while no tracker has given a seeder count (open work 3.15; owner R4: no made-up
 * numbers). DownloadRow.svelte's `trackerSeeders` is read out of the component and run here; the row's Seeders cell is checked
 * to use it and nothing else of the row.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/seeders-dash-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'

const src = readFileSync(new URL('../common/routes/library/components/DownloadRow.svelte', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
compile(src, { filename: 'DownloadRow.svelte', generate: 'dom' })

const fn = /const trackerSeeders = (\(total\) => \(.*\))\n/.exec(src)
assert.ok(fn, 'the row has its trackerSeeders')
// eslint-disable-next-line no-new-func
const trackerSeeders = new Function(`return ${fn[1]}`)()
assert.equal(trackerSeeders(0), '-', 'no tracker has answered (the engine gives 0): a dash')
assert.equal(trackerSeeders(undefined), '-')
assert.equal(trackerSeeders(null), '-')
assert.equal(trackerSeeders(12), '12')

assert.match(src, /<span class='adv-label adv-after'>of \{trackerSeeders\(data\.totalSeeders\)\}<\/span>/, 'the Seeders cell uses it')
assert.doesNotMatch(src, /of \{data\.totalSeeders \|\| 0\}/, 'no "of 0" is made up any more')

// A row's words while nothing arrives: stuck only when nobody has been connected for a minute, never for a pause.
const { idleWords, checkedFilesWords, percentDone } = await import('../common/routes/library/components/downloadWords.js')
const quiet = (row, from, to) => { let said = ''; for (let at = from; at <= to; at += 5_000) said = idleWords(row, at); return said }
const alone = { infoHash: 'a', progress: 0.2, downloadSpeed: 0, numPeers: 0, numSeeders: 0 }
assert.equal(idleWords(alone, 0), 'Looking for people who have it', 'a download that has just started is not stuck')
assert.equal(quiet(alone, 5_000, 60_000), 'Stuck: nobody online has it')
assert.equal(idleWords({ ...alone, downloadSpeed: 9 }, 65_000), '')
assert.equal(idleWords(alone, 70_000), 'Looking for people who have it', 'the wait starts again after something arrived')
const among = { ...alone, infoHash: 'b', numPeers: 4, numSeeders: 2 }
assert.equal(idleWords(among, 0), 'Downloading', 'a report with no speed is a pause')
assert.equal(quiet(among, 5_000, 300_000), 'Waiting for data', 'with people connected it is never "nobody"')
assert.equal(idleWords({ ...alone, infoHash: 'c', paused: true }, 0), '')
quiet({ ...alone, infoHash: 'd' }, 0, 60_000)
assert.equal(idleWords({ ...alone, infoHash: 'd' }, 200_000), 'Looking for people who have it', 'taken off and added again')

// "Check files again" offline: files nobody answered about are not called without a show.
assert.doesNotMatch(checkedFilesWords({ matched: 3, unmatched: 5, noAnswer: 5 }).text, /could not be matched/)
assert.equal(checkedFilesWords({ matched: 3, unmatched: 5, noAnswer: 5 }).sure, false)
assert.match(checkedFilesWords({ matched: 3, unmatched: 2 }).text, /2 could not be matched/)
assert.equal(checkedFilesWords({ matched: 3 }).sure, true)
assert.equal(checkedFilesWords({}), null)

// 100% is said only of what is done.
assert.deepEqual([0, 0.005, 0.29, 0.5, 0.995, 0.999, 1, 1.2, undefined, NaN].map(percentDone), [0, 0, 29, 50, 99, 99, 100, 100, 0, 0])

console.log('seeders-dash selftest: ok')
