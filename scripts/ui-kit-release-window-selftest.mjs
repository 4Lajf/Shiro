// The UI Kit's release window scene (R339): each state's stand-in answer goes through the app's own list loader
// (rankedModal.js loadRankedModal) and gives the state it names; "Every list" fills every list the window shows, so a list added
// to the window without a stand-in row fails here; and the window takes the stand-in at its list call.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/ui-kit-release-window-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadRankedModal } from '../common/modules/seasonal/grab/rankedModal.js'
import { RELEASE_WINDOW_STATES, standInIndex } from '../common/routes/showcase/releaseWindow.js'

const load = (state) => loadRankedModal({ client: standInIndex(state), anilistId: 1, episode: 1, wait: async () => {}, stillWanted: () => true })

const ids = RELEASE_WINDOW_STATES.map((s) => s.id)
assert.equal(new Set(ids).size, ids.length, 'each state once')

const all = await load('all')
assert.equal(all.status, 'ok')
const lists = Object.keys(all.view).filter((k) => Array.isArray(all.view[k]))
assert.ok(lists.length >= 8, `lists: ${lists.join(', ')}`)
for (const k of lists) assert.ok(all.view[k].length > 0, `"Every list" fills ${k}`)
assert.equal(all.view.autoplay?.key, 'kit:a', 'the autoplay row is the best one')

const recommended = await load('recommended')
assert.equal(recommended.status, 'ok')
assert.equal(recommended.view.results.length, 1)
assert.equal(recommended.view.usenetResults.length, 0)

const unshared = await load('unshared')
assert.equal(unshared.status, 'ok')
assert.ok(unshared.view.deadResults.length > 0 && unshared.view.results.length === 0, 'only the Unseeded list')

for (const [state, status] of [['none', 'none'], ['looking', 'looking'], ['busy', 'busy'], ['refused', 'refused'], ['unreachable', 'unreachable']]) {
  const got = await load(state)
  assert.equal(got.status, status, state)
  if (status !== 'none') assert.ok(typeof got.message === 'string' && got.message.length > 0, `${state}: the app's own outage line`)
}

// Loading: the answer never comes while the window is open.
const pending = await Promise.race([load('loading').then(() => 'answered'), new Promise((resolve) => setTimeout(() => resolve('pending'), 50))])
assert.equal(pending, 'pending')

const win = readFileSync(new URL('../common/modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8')
assert.match(win, /export let indexClient = null/)
assert.match(win, /(?:client:\s*|const activeClient\s*=\s*)indexClient \|\| releaseIndexClient\(\)/, 'the list is asked of the stand-in when given')
const scene = readFileSync(new URL('../common/routes/showcase/scenes/ReleaseWindowScene.svelte', import.meta.url), 'utf8')
assert.match(scene, /<ReleaseSearch \{search\} indexClient=\{client\}/, 'the scene mounts the real window')

console.log(`ui-kit release window selftest: ok (${ids.length} states)`)
