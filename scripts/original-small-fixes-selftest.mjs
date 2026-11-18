// node --experimental-default-type=module scripts/original-small-fixes-selftest.mjs
// Three of the original app's small fixes, taken in by p5-5-65-small-fixes (R182: its improvements, ours kept):
//  - cache.js (its caf213bf): a deletion goes through the same waiting queue as writes (so a write still waiting cannot bring a
//    deleted entry back) and the flush deletes it; a failed write is not retried over a newer one;
//  - EpisodeList.svelte (its 61d7218d, episode list part): with no banner, an episode with no picture falls back to the cover, then
//    the show's artwork from the episode data;
//  - App.svelte (its 3cee3854): messages are hidden in full screen only on the player page.
// The files are read as text (cache.js needs IndexedDB, the .svelte files the app's compiler); each check fails on the file as it was.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 1. Deletions queued with writes.
const cache = read('common/modules/cache.js')
const remove = cache.slice(cache.indexOf('async function remove(dbName, cache, keys)'), cache.indexOf('\n}\n', cache.indexOf('async function remove(dbName, cache, keys)')))
assert.match(remove, /getBatchWriter\(dbName\)/, 'a deletion goes into the batch writer\'s queue')
assert.match(remove, /enqueue\(cache, key, DELETE_ENTRY\)/, 'each key is queued as a deletion')
assert.doesNotMatch(remove, /objectStore\.delete/, 'a deletion no longer goes straight to the store, past writes still waiting')
assert.match(cache, /if \(value === DELETE_ENTRY\) store\.delete\(key\)\n\s*else store\.put\(\{ key, value \}\)/, 'the flush deletes what was queued as a deletion and writes the rest')
assert.match(cache, /transaction\.commit\?\.\(\)/, 'our own immediate commit of each flush is kept')
assert.match(cache, /if \(pending\.get\(cacheKey\)\?\.has\(key\)\) continue/, 'a failed write is not retried over a newer write or deletion')

// 2. The episode list's fallback picture.
const list = read('common/modals/details/components/EpisodeList.svelte')
const fallback = /const bannerImage = (.+)\n/.exec(list)
assert.ok(fallback, 'the episode list works out one fallback picture')
// eslint-disable-next-line no-new-func
const pick = new Function('media', 'mappings', `return ${fallback[1]}`)
const images = [{ coverType: 'Poster', url: 'poster.jpg' }, { coverType: 'Fanart', url: 'fanart.jpg' }]
assert.equal(pick({ bannerImage: 'banner.jpg', coverImage: { extraLarge: 'cover.jpg' } }, { images }), 'banner.jpg', 'the banner first')
assert.equal(pick({ coverImage: { extraLarge: 'cover.jpg' } }, { images }), 'cover.jpg', 'no banner: the cover')
assert.equal(pick({}, { images }), 'fanart.jpg', 'no banner and no cover: the artwork, Fanart before Poster')
assert.equal(pick({}, {}), undefined, 'nothing to fall back on: no picture')
assert.match(list, /if \(bannerImage && result\?\.some\(episode => episode\?\.image\)\) result = result\.map\(episode => episode\?\.image \? episode : \{ \.\.\.episode, image: bannerImage \}\)/, 'episodes with no picture get the fallback')

// 3. Messages hidden in full screen only on the player.
const app = read('common/App.svelte')
assert.match(app, /<Toaster [^\n]*\$\{\$page === page\.PLAYER && isFullscreen && \(!\$modal \|\| !modal\.length\) \? 'd-none' : ''\}/, 'messages are hidden in full screen only while the player is open')

console.log('original-small-fixes selftest: ok (deletions queued with writes, the episode list\'s fallback picture, messages in full screen off the player)')
