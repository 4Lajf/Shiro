/**
 * The UI Kit's Questions scene opens the app's own windows with the app's own openers (R339): Fix the search
 * (overridesPanel.js `openOverridesPanel`), Air dates (airDatesPanel.js `openAirDates`) and the profiles window (`modal.PROFILE`),
 * each window mounted once by App.svelte. Fails when an opener the scene calls is renamed or a window leaves App.svelte.
 *
 * Run: node --experimental-default-type=module scripts/ui-kit-questions-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const scene = read('common/routes/showcase/scenes/DialogsScene.svelte')
for (const [id, call] of [['fix-search', 'openOverridesPanel()'], ['air-dates', 'openAirDates(AIRING_SHOW)'], ['profiles', 'modal.open(modal.PROFILE)']]) {
  assert.ok(scene.includes(`{ id: '${id}'`), `the scene offers ${id}`)
  assert.ok(scene.includes(`id === '${id}') ${call}`), `${id} opens with ${call}`)
}
assert.match(read('common/modules/seasonal/overridesPanel.js'), /export function openOverridesPanel \(/)
assert.match(read('common/modules/seasonal/airDatesPanel.js'), /export function openAirDates \(/)
assert.match(read('common/modules/navigation.js'), /PROFILE/)
const app = read('common/App.svelte')
for (const w of ['<OverridesModal />', '<AirDatesModal />', '<ProfilesModal />']) assert.ok(app.includes(w), `App.svelte mounts ${w}`)

// The opener the scene calls opens the panel on no show.
const { openOverridesPanel, overridesPanelOpen, overridesFocusId } = await import('../common/modules/seasonal/overridesPanel.js')
openOverridesPanel()
assert.equal(overridesPanelOpen.value, true)
assert.equal(overridesFocusId.value, null)

// The made-up show has air times of its own and no list entry that matters: no MAL id is asked for.
assert.match(scene, /idMal: null/)
assert.match(scene, /airingSchedule: \{ nodes: /)

console.log('ui-kit-questions-selftest: ok')
