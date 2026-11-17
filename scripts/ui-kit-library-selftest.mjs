// The UI Kit's Library scene (R339): each state's made-up lists give the state it names through the app's own list helpers
// (lists.js: the tabs' counts and each tab's shows), every tab of the Library has a show in "Every tab" (so a tab added to the page
// without a made-up show fails here), and the page takes the stand-in where it asks for the lists; the scene mounts the real page.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/ui-kit-library-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { STATUSES, libraryTabCounts, mediaForLibraryTab } from '../common/modules/library/lists.js'
import { LIBRARY_STATES, standInLists } from '../common/routes/showcase/libraryLists.js'

const ids = LIBRARY_STATES.map((s) => s.id)
assert.equal(new Set(ids).size, ids.length, 'each state once')
for (const id of ['populated', 'empty', 'loading', 'failed', 'signed-out']) assert.ok(ids.includes(id), `state ${id}`)

// Every tab: a show in each, Watching with its rewatch, each show once.
const all = await standInLists('populated').loadLists()
const counts = libraryTabCounts(all)
for (const tab of STATUSES) assert.ok(counts[tab] > 0, `"Every tab" has a show in ${tab}`)
assert.ok(mediaForLibraryTab('CURRENT', all).some((m) => m.mediaListEntry.status === 'REPEATING'), 'Watching shows a rewatch')
const shown = STATUSES.flatMap((tab) => mediaForLibraryTab(tab, all).map((m) => m.id))
assert.equal(new Set(shown).size, shown.length, 'each made-up show in one tab')
// Each page gets its own copy: a change on one page (progress) does not reach the next one.
const again = await standInLists('populated').loadLists()
all.CURRENT[0].mediaListEntry.progress = 99
assert.notEqual(again.CURRENT[0].mediaListEntry.progress, 99)

const empty = await standInLists('empty').loadLists()
for (const tab of STATUSES) assert.equal(libraryTabCounts(empty)[tab], 0, `"Empty": ${tab}`)

// Loading: the lists never come while the page is open.
const pending = await Promise.race([standInLists('loading').loadLists().then(() => 'answered'), new Promise((resolve) => setTimeout(() => resolve('pending'), 50))])
assert.equal(pending, 'pending')

await assert.rejects(standInLists('failed').loadLists(), 'Lists failed: the load throws, as a failed list request does')
for (const id of ids) assert.equal(standInLists(id).hasList(), id !== 'signed-out', `${id}: has a list`)

const page = readFileSync(new URL('../common/routes/library/LibraryPage.svelte', import.meta.url), 'utf8')
assert.match(page, /export let listSource = null/)
assert.match(page, /const hasList = \(\) => \(listSource \? listSource\.hasList\(\) : Helper\.hasList\(\)\)/, 'unset: the account\'s list or this device\'s, as before')
assert.match(page, /if \(listSource\) lists = await listSource\.loadLists\(\)/, 'the lists are asked of the stand-in when given')
assert.equal(page.match(/Helper\.hasList\(\)/g)?.length, 1, 'every "has a list" test goes through the stand-in when given')
const scene = readFileSync(new URL('../common/routes/showcase/scenes/LibraryScene.svelte', import.meta.url), 'utf8')
assert.match(scene, /<LibraryPage listSource=\{source\} \/>/, 'the scene mounts the real page')
assert.doesNotMatch(scene, /LibraryShowCard|StatusTabs/, 'the scene keeps no copy of the page\'s rows')

console.log(`ui-kit library selftest: ok (${ids.length} states)`)
