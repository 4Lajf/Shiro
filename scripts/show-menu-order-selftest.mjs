/**
 * A show's right-click menu in the owner's order (R433, 14 Nov): Play the best one, Download the best one, Download missing
 * episodes, Watch online (greyed), then "Find downloads" (R445, answered for him). The clicks on a poster (R427): one click opens the
 * download search, a double click plays the first-choice download, a middle click plays online, not available yet: it does nothing.
 *
 * Run: node --experimental-default-type=module scripts/show-menu-order-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const menu = read('common/components/ShowContextMenu.svelte')
const rows = [
  "on:click={streamBest} disabled={grabbing || rows.play.off}>",
  "on:click={downloadBest} disabled={grabbing || rows.download.off}>",
  "on:click={downloadMissing} disabled={grabbing || rows.missing.off}>",
  "<span class='menu-item-text'>Watch online</span>",
  "on:click={() => search()} disabled={grabbing || rows.find.off}>",
  "<span class='menu-item-text'>Open details</span>"
]
const at = rows.map((row) => menu.indexOf(row))
assert.ok(at.every((i) => i > 0), `every row is there (${at})`)
assert.deepEqual([...at].sort((a, b) => a - b), at, 'the rows in his order')

const poster = read('common/routes/seasonal/components/MissedPosterCard.svelte')
assert.ok(poster.includes("const POSTER_GESTURES = { search: 'Click, Enter', play: 'Double-click', online: 'Middle-click' }"), 'the menu names each click')
const body = (name) => poster.slice(poster.indexOf(`function ${name} (`), poster.indexOf('\n  }\n', poster.indexOf(`function ${name} (`)))
assert.match(body('handlePosterClick'), /openTorrentSearch\(\)/, 'one click: the download search')
assert.match(body('handlePosterDblClick'), /streamBest\(\)/, 'double click: plays the first-choice download')
assert.doesNotMatch(body('handlePosterAuxClick'), /streamBest|openTorrentSearch|downloadBest/, 'middle click: online, not available yet')
console.log('show-menu-order selftest: ok')
