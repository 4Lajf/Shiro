/**
 * The UI Kit's "Poster states" scene (common/routes/showcase/scenes/PosterStatesScene.svelte; R339, the kit's plan step 4; R343):
 * its made-up posters (common/routes/showcase/posterStates.js) give the app's own poster code what each state needs, read through
 * the app's own functions: the download mark's words (grabBadge.js), the files on disk (localDisk.js countBehindDisk) and the delay
 * banner (delayNoticeCore.js), whose long banner has shorter wordings (shortWords.js) for a narrow card. And the scene is in the kit's
 * table, mounting the app's own grid.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/poster-states-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { posterStates, FIRST_POSTER_ID } from '../common/routes/showcase/posterStates.js'
import { badgeLabel, isUnderWay } from '../common/modules/seasonal/grab/grabBadge.js'
import { scheduledNoticeFrom, posterBannerLabel } from '../common/modules/seasonal/delayNoticeCore.js'
import { wordings } from '../common/modules/shortWords.js'

const now = Date.parse('2026-11-18T00:00:00Z')
const { cards, events, disk, delays } = posterStates(now)
const byKey = Object.fromEntries(cards.map((c) => [c.key, c]))

// Every state the plan names, each once, with its own made-up id.
const KEYS = ['caught-up', 'behind-one', 'behind-many', 'downloading', 'downloaded', 'failed', 'paused', 'waiting', 'delay-short', 'delay-long']
assert.deepEqual(cards.map((c) => c.key), KEYS)
assert.equal(new Set(cards.map((c) => c.media.id)).size, cards.length)
assert.ok(cards.every((c) => c.media.id >= FIRST_POSTER_ID && c.media.id < FIRST_POSTER_ID + cards.length), 'ids in the scene\'s own range')
assert.ok(cards.every((c) => c.media.mediaListEntry.progress === c.progress), 'watched as far as the card says')

// Behind: none, one, twelve.
assert.equal(byKey['caught-up'].behind, 0)
assert.equal(byKey['behind-one'].behind, 1)
assert.equal(byKey['behind-many'].behind, 12)
// Caught up counts down to its next episode within the hour; "out, no release yet" aired hours ago.
assert.ok(byKey['caught-up'].airingAtInfo.time.getTime() - now < 3_600_000)
assert.ok(byKey.waiting.airingAtInfo.time.getTime() < now && byKey.waiting.upcomingEpisode === null)

// The download marks, in the app's own words, each on the episode the card is about.
const markOf = (key) => events.find((e) => e.anilistId === byKey[key].media.id)
assert.equal(badgeLabel(markOf('downloading')), `Downloading · Episode ${byKey.downloading.nextEpisode}`)
assert.ok(isUnderWay(markOf('downloading')))
assert.equal(badgeLabel(markOf('failed')), `Not downloaded · Episode ${byKey.failed.nextEpisode}`)
assert.equal(badgeLabel(markOf('paused')), `Paused · Episode ${byKey.paused.nextEpisode}`)
assert.ok(events.every((e) => e.episode === cards.find((c) => c.media.id === e.anilistId).nextEpisode))
assert.equal(events.length, 3, 'only those three posters carry a record')

// Downloaded: both unwatched episodes on disk, under the disk map's key ("<id>:<episode>", localDisk.js localDiskKey; that module
// loads the whole app, so its key is checked here by its words), and no other poster has a file.
const localDisk = readFileSync(new URL('../common/modules/seasonal/grab/localDisk.js', import.meta.url), 'utf8')
assert.match(localDisk, /return `\$\{anilistId\}:\$\{episode\}`/)
const d = byKey.downloaded
assert.deepEqual(Object.keys(disk).sort(), [d.progress + 1, d.latestAired].map((ep) => `${d.media.id}:${ep}`))

// The delay banners, as the app words them, and the long one has shorter wordings for a narrow card (R343).
const banner = (key, air) => posterBannerLabel(scheduledNoticeFrom({ entries: delays[byKey[key].media.id], air, now }))
assert.equal(banner('delay-short', 'raw'), 'Delayed · Episode 6 · in 2d 3h')
const long = banner('delay-long', 'sub')
assert.equal(long, 'Delayed · Episode 1100 subs · in 53d 0h')
const forms = wordings(long)
assert.ok(forms.length >= 2 && forms.some((w) => /\bEp 1100\b/.test(w)), `shorter wordings: ${forms.join(' | ')}`)
assert.equal(Object.keys(delays).length, 2, 'only the two delay posters carry a delay')

// The scene is in the kit's table and draws the app's own grid and poster (no copy of their markup).
const table = readFileSync(new URL('../common/routes/showcase/scenes.js', import.meta.url), 'utf8')
assert.match(table, /import PosterStatesScene from '\.\/scenes\/PosterStatesScene\.svelte'/)
assert.match(table, /\{ id: 'poster-states', label: 'Poster states', component: PosterStatesScene \}/)
const scene = readFileSync(new URL('../common/routes/showcase/scenes/PosterStatesScene.svelte', import.meta.url), 'utf8')
assert.match(scene, /import MissedPosterGrid from '@\/routes\/seasonal\/components\/MissedPosterGrid\.svelte'/)
assert.ok(!/class=['"][^'"]*poster-hitbox/.test(scene), 'no copied poster markup')
// It takes its entries out again on leaving, from each of the three stores.
for (const store of ['grabQueue', 'localDiskMap', 'scheduleDelaysByMedia']) assert.match(scene, new RegExp(`onDestroy[\\s\\S]*${store}\\.update`), `${store} cleaned on leaving`)
// Six widths, the app's own 19 rem among them, and the two menus.
assert.match(scene, /const WIDTHS = \[13, 15, 17, 19, 22, 25\]/)
assert.match(scene, /'menu-behind'[\s\S]*'menu-caught-up'/)

console.log('poster-states-selftest: ok')
