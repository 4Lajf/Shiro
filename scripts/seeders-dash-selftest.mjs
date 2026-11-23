/**
 * Downloads shows a dash, not a made-up "of 0", while no tracker has given a seeder count (open work 3.15; owner R4: no made-up
 * numbers). DownloadRow.svelte's `trackerSeeders` is read out of the component and run here; the row's Seeders cell is checked
 * to use it and nothing else of the row.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/seeders-dash-selftest.mjs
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
assert.equal(trackerSeeders(0), '—', 'no tracker has answered (the engine gives 0): a dash')
assert.equal(trackerSeeders(undefined), '—')
assert.equal(trackerSeeders(null), '—')
assert.equal(trackerSeeders(12), '12')

assert.match(src, /<span class='adv-label adv-after'>of \{trackerSeeders\(data\.totalSeeders\)\}<\/span>/, 'the Seeders cell uses it')
assert.doesNotMatch(src, /of \{data\.totalSeeders \|\| 0\}/, 'no "of 0" is made up any more')

console.log('seeders-dash selftest: ok')
