/**
 * Picture-in-picture by itself when the window loses focus (owner 2026-11-14, R483: "add new way for the pip to work"; off at
 * first, as Hayase's playerAutoPiP: answered for him, R445). The player and its Settings card are Svelte files, compiled here and
 * read for their wiring; that it works is the look's (the window losing focus during playback, in a built app).
 *
 * Run: node --experimental-default-type=module scripts/auto-pip-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const player = read('common/routes/player/PlayerPage.svelte')
const tab = read('common/routes/settings/tabs/PlayerTab.svelte')
const util = read('common/modules/util.js')
for (const [name, src] of [['PlayerPage.svelte', player], ['PlayerTab.svelte', tab]]) compile(src, { filename: name, generate: 'dom' })

// Off at first: the setting has no default, so it reads as off until it is switched on.
assert.ok(!/playerAutoPiP/.test(util), 'no default for playerAutoPiP: off at first')
// The card, on the Player tab, where Pause On Lost Focus is (not on Android: a phone has no window to leave).
const card = tab.indexOf("title='Keep playing in a small window' description='When you switch to another window, the episode keeps playing in a small window on top. It closes when you come back.'")
assert.ok(card > 0, 'the Settings card')
assert.match(tab.slice(card, card + 600), /bind:checked=\{settings\.playerAutoPiP\}/)
const android = tab.lastIndexOf('{#if !SUPPORTS.isAndroid}', card)
assert.ok(android > 0 && tab.indexOf('{/if}', android) > card, 'inside the not-Android block')
assert.ok(tab.indexOf("id='player-pause'") < card, 'below Pause On Lost Focus')

// The player: losing focus opens the player's own picture-in-picture (togglePopout) while it plays; coming back closes it only
// when it opened by itself; a request the system refused is put back.
// Chromium opens picture-in-picture only inside a user gesture: the desktop app's main process tells the page of its window's
// blur/focus through executeJavaScript(..., true), so the handler runs as one (the page's own blur failed its look, L0527).
assert.match(player, /<svelte:window on:shiru-window-focus=\{\(e\) => autoPopout\(e\.detail\)\} \/>/)
assert.ok(!/<svelte:window on:blur=\{\(\) => autoPopout/.test(player), "not from the page's own blur")
const main = read('electron/src/main/app.js')
assert.match(main, /executeJavaScript\(`window\.dispatchEvent\(new CustomEvent\('shiru-window-focus', \{ detail: \$\{focused\} \}\)\)`, true\)/, 'run as a user gesture')
assert.match(main, /this\.mainWindow\.on\('blur', \(\) => windowFocus\(false\)\)/)
assert.match(main, /this\.mainWindow\.on\('focus', \(\) => windowFocus\(true\)\)/)
const fn = player.match(/function autoPopout \(focused\) \{.*\}\n/)?.[0] || ''
assert.ok(fn, 'autoPopout')
assert.match(fn, /if \(!\$settings\.playerAutoPiP \|\| !video\?\.readyState\) return/, 'nothing when off or with no video')
assert.match(fn, /!focused && !pip && !paused && !document\.pictureInPictureElement\) \{ togglePopout\(\); autoPip = pip;/, 'only while playing, not over another')
assert.match(fn, /focused && autoPip && pip\) \{ autoPip = false; togglePopout\(\)/, 'closed on coming back only when it opened by itself')
assert.match(fn, /if \(autoPip && !document\.pictureInPictureElement\) pip = false/, 'a refused one is put back')
assert.match(player, /\$: if \(!pip\) autoPip = false/, 'closed by hand: not reopened or closed later')

// PiP constructor exposes a live `active` getter via Object.defineProperty (putting `get active ()` inside Object.assign evaluates
// the getter eagerly with `this` bound to the plain literal, throwing `this.getActive is not a function` on startup).
const pipMod = read('common/modules/player/pip.js')
assert.ok(!/Object\.assign\([\s\S]*?get active\s*\(/.test(pipMod), 'active getter must not live inside Object.assign')
assert.match(pipMod, /Object\.defineProperty\(fn,\s*'active'/, 'active getter defined via Object.defineProperty')

console.log('auto-pip selftest: ok')
