/**
 * A show's right-click menu in the owner's order (R433, updated by R539): Play the best one, Download the best one,
 * Download missing episodes, then "Find downloads" and "Open details" (disabled "Watch online" placeholder removed
 * per R539). Poster clicks (R427/R539): one click opens download search, double click plays the first-choice
 * download, middle click opens show details.
 *
 * Run: node --experimental-default-type=module scripts/show-menu-order-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const menu = read('common/components/ShowContextMenu.svelte')
assert.ok(!menu.includes("<span class='menu-item-text'>Watch online</span>"), 'disabled Watch online placeholder removed (R539)')
const rows = [
  "on:click={streamBest} disabled={grabbing || rows.play.off",
  "on:click={downloadBest} disabled={grabbing || rows.download.off",
  "on:click={downloadMissing} disabled={grabbing || rows.missing.off",
  "on:click={() => search()} disabled={grabbing || rows.find.off",
  "<span class='menu-item-text'>Open details</span>"
]
const at = rows.map((row) => menu.indexOf(row))
assert.ok(at.every((i) => i > 0), `every row is there (${at})`)
assert.deepEqual([...at].sort((a, b) => a - b), at, 'the rows in his order')

const card = read('common/modals/torrent/components/TorrentCard.svelte')
assert.ok(!card.includes("<span class='menu-item-text'>Watch online</span>"), 'disabled Watch online placeholder removed from TorrentCard (R539)')

const poster = read('common/routes/seasonal/components/MissedPosterCard.svelte')
assert.ok(poster.includes("const POSTER_GESTURES = { search: 'Click', play: 'Double-click', details: 'Middle-click' }"), 'the menu names each click')
const body = (name) => poster.slice(poster.indexOf(`function ${name} (`), poster.indexOf('\n  }\n', poster.indexOf(`function ${name} (`)))
assert.match(body('handlePosterClick'), /openTorrentSearch\(\)/, 'one click: the download search')
assert.match(body('handlePosterDblClick'), /streamBest\(\)/, 'double click: plays the first-choice download')
assert.match(body('handlePosterAuxClick'), /openAnimeDetails\(media\)/, 'middle click: opens show details')
console.log('show-menu-order selftest: ok')
