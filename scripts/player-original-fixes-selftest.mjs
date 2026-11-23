// node --experimental-default-type=module scripts/player-original-fixes-selftest.mjs
// Three of the original app's player fixes, taken in by p5-5-65-player-fixes (R182: its improvements, ours kept):
//  - NestedDropdown.svelte (its 2e57d344, the item key only): two menu rows with the same words (two subtitle tracks both named
//    "English") get different keys, so Svelte's keyed list does not break the track menu;
//  - common/modules/player/volume.js (its 7a6b808e): a volume boost changed with the scroll wheel is saved for the show, also when the wheel ends it;
//  - PlayerPage.svelte + common/modules/player/thumbnails.js (its ecf41659): once playback is cleared, a late media event shows no message and starts no thumbnail run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 1. The menu's row key, evaluated on rows with the same words.
const dropdown = read('common/components/overlays/NestedDropdown.svelte')
const each = /\{#each filterItems\(panel\.items\) as item, itemIndex \((.+)\)\}/.exec(dropdown)
assert.ok(each, 'NestedDropdown.svelte: the keyed list of a panel\'s rows is where it was')
// eslint-disable-next-line no-new-func
const keyOf = new Function('item', 'itemIndex', `return (${each[1]})`)
const rows = [{ label: 'English' }, { label: 'English' }, { type: 'separator' }, { label: undefined }, { label: undefined }, { label: 'Off' }]
const keys = rows.map((item, i) => keyOf(item, i))
assert.equal(new Set(keys).size, rows.length, `every row has its own key, also two with the same words: ${JSON.stringify(keys)}`)

// 2. The scroll wheel's boost is saved when it is on, or was on before this turn of the wheel.
const volume = read('common/modules/player/volume.js')
const wheelStart = volume.indexOf('const wasVolumeBoosted = this.boosted')
const wheel = wheelStart >= 0 ? volume.slice(wheelStart, volume.indexOf('showTemporarily()', wheelStart)) : ''
assert.ok(wheel.length > 0, 'volume.js: the wheel remembers whether the boost was on before it changed the volume')
assert.match(wheel, /if \(this\.boosted \|\| wasVolumeBoosted\) cache\.setEntry\(caches\.HISTORY, 'lastBoosted'/, 'the wheel saves the boost for the show, also when it ends the boost')

// 3. Nothing playing: no message from a late media event, no thumbnail run.
const player = read('common/routes/player/PlayerPage.svelte')
const checkError = player.slice(player.indexOf('function checkError'), player.indexOf('switch (target.error?.code)'))
assert.match(checkError, /if \(!current \|\| !src\) \{[^}]*return\n\s*\}/, 'a playback error after playback was cleared shows no message')
assert.match(player, /if \(src && !video\.audioTracks\.length\) \{/, 'no sound-format message for a video that is no longer playing')
assert.match(player, /\} else if \(src && video\.audioTracks\.length > 1\) \{/, 'no audio track picked for a video that is no longer playing')
const thumbnails = read('common/modules/player/thumbnails.js')
const thumbs = thumbnails.slice(0, thumbnails.indexOf('this.#process = { videoDraw: document.createElement'))
assert.match(thumbs.slice(-300), /if \(this\.#destroyed \|\| !this\.current\) return\n/, 'no thumbnail run starts with no file')

console.log('player-original-fixes selftest: ok (6 rows keyed apart, the wheel\'s boost saved, nothing shown once playback is cleared)')
