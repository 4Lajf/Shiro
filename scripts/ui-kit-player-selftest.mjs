/**
 * The UI Kit's player scene (R339): verifies the mock player fixtures never mark a show watched on a list,
 * `PlayerScene.svelte` uses `MockEngineAdapter`, and the scene is wired into the kit's table.
 *
 * Run: node --experimental-default-type=module scripts/ui-kit-player-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { PLAYER_STATES, playerMedia, playerFiles, videoAddresses } from '../common/routes/showcase/playerFixtures.js'

// The made-up show: the player marks an episode watched on a list only for a show with an episode count or a next airing.
assert.throws(() => playerMedia({ episodes: 12, title: { userPreferred: 'x' } }))
assert.throws(() => playerMedia({ nextAiringEpisode: { episode: 3 }, title: { userPreferred: 'x' } }))
const np = playerMedia({ episodes: null, nextAiringEpisode: null, title: { userPreferred: 'Made-up Show' } })
assert.equal(np.title, 'Made-up Show')
assert.equal(np.episode, 2)
const files = playerFiles('blob:x')
assert.ok(files.every(f => /\.webm$/.test(f.name) && f.url === 'blob:x' && !f.failed))
assert.ok(playerFiles('blob:x', true).every(f => f.failed), 'the "show not known" state marks its files')

// Later states never loaded their video (the look of 20 Nov 06:08): at the video's end the player started the scene's second
// made-up file, and starting a file frees the address of the video its seek-bar pictures came from, which was the one address every
// state shared. One file, so the end is the end; and each state's player has its own address, freed only when the scene is left.
const thumbnailsSource = () => readFileSync(new URL('../common/modules/player/thumbnails.js', import.meta.url), 'utf8')
assert.equal(files.length, 1, 'one file: the player has no next file to move to at the end')
assert.match(thumbnailsSource(), /URL\.revokeObjectURL/, 'the player frees cached thumbnail blobs on clear/eviction')
const made = []
const freed = []
let n = 0
const addresses = videoAddresses(blob => { const url = `blob:${blob}-${++n}`; made.push(url); return url }, url => freed.push(url))
const a = addresses.next('video')
const b = addresses.next('video')
assert.notEqual(a, b, 'each state gets its own address')
assert.deepEqual(freed, [], 'no address is freed while the scene is open')
addresses.freeAll()
assert.deepEqual(freed, [a, b], 'leaving the scene frees every address it made')
addresses.freeAll()
assert.deepEqual(freed, [a, b], 'and only once')
const scene = readFileSync(new URL('../common/routes/showcase/scenes/PlayerScene.svelte', import.meta.url), 'utf8')
assert.match(scene, /MockEngineAdapter/, 'the player scene uses MockEngineAdapter for instant libmpv UI Kit previews')
assert.match(scene, /engineFactory/, 'the player scene injects engineFactory into PlayerPage')
const ids = PLAYER_STATES.map(s => s.id)
assert.equal(new Set(ids).size, ids.length)
for (const id of ['paused', 'playing', 'ended', 'keys', 'stats', 'unknown', 'mini']) assert.ok(ids.includes(id), id)

// The scene is in the kit's table and its file exists; it uses the player's own key actions by the names the player gives them.
const table = readFileSync(new URL('../common/routes/showcase/scenes.js', import.meta.url), 'utf8')
assert.match(table, /\{ id: 'player', label: 'Player', component: PlayerScene \}/)
assert.ok(existsSync(new URL('../common/routes/showcase/scenes/PlayerScene.svelte', import.meta.url)))
const player = readFileSync(new URL('../common/routes/player/PlayerPage.svelte', import.meta.url), 'utf8')
for (const id of ['help_outline', 'list']) assert.ok(player.includes(`id: '${id}'`), `the player still names its key action ${id}`)
assert.match(player, /export function playFile/, 'the player still lets its holder start a file')
assert.match(player, /export function getEngine/, 'the player exposes getEngine for scene state control')

console.log('ui-kit-player-selftest: ok')
