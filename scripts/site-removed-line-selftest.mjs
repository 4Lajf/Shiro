/**
 * "Its site removed this download." on a download row (open work 3.14). The row asks `rowMarkedRemoved` with its download's
 * fingerprint as it is NOW (DownloadRow.svelte's `data.infoHash`): the row of the download being played is reused for the next
 * one, so a fingerprint kept from when the row was first drawn named the wrong download; and a fingerprint in capitals was never
 * found among the marks, which are kept in small letters.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/site-removed-line-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'
import { rowMarkedRemoved, REMOVED_ROW_LINE } from '../common/modules/seasonal/grab/removedMarks.js'

const H = 'ab'.repeat(20)
assert.equal(REMOVED_ROW_LINE, 'Its site removed this download.', 'the words are the ones on file')
assert.equal(rowMarkedRemoved({ [H]: 'nyaa' }, H), true)
assert.equal(rowMarkedRemoved({ [H]: 'nyaa' }, H.toUpperCase()), true, 'a fingerprint in capitals is the same download')
assert.equal(rowMarkedRemoved({ [H]: 'nyaa' }, 'cd'.repeat(20)), false)
for (const none of [undefined, null, '', 'toString', '__proto__']) assert.equal(rowMarkedRemoved({ [H]: 'nyaa' }, none), false, String(none))
assert.equal(rowMarkedRemoved(null, H), false)

// The row reads the download it shows now, not a value kept from when it was drawn.
const src = readFileSync(new URL('../common/routes/library/components/DownloadRow.svelte', import.meta.url), 'utf8')
compile(src, { filename: 'DownloadRow.svelte', generate: 'dom' })
assert.match(src, /\{#if rowMarkedRemoved\(\$removedMarks, data\.infoHash\)\}\s*<div class='row-detail'><p class='episode-warning'>\{REMOVED_ROW_LINE\}<\/p><\/div>/)

console.log('site-removed-line selftest: ok')
