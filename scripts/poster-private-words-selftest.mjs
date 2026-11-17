/**
 * The poster's private-tracker mark says its words on the card, not only on hover (open work 9.22: no text only on hover).
 * Compiles MissedPosterCard.svelte's mark the way the build does (svelte/compiler) and reads that the mark's element holds the note
 * as text, beside the lock, with the words of `privatelyAvailableNote` unchanged.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/poster-private-words-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'
import { privatelyAvailableNote } from '../common/modules/seasonal/grab/privateAvailability.js'

const src = readFileSync(new URL('../common/routes/seasonal/components/MissedPosterCard.svelte', import.meta.url), 'utf8')
// The card still compiles.
compile(src, { filename: 'MissedPosterCard.svelte', generate: 'dom' })

const at = src.indexOf('class="private-mark"')
assert.ok(at > 0, 'the poster has its private-tracker mark')
const mark = src.slice(at, src.indexOf('</div>', at))
assert.match(mark, /<Lock\b/, 'the lock is still shown')
assert.match(mark, /<span class="private-mark-text">\{privateNote\}<\/span>/, 'the note is text on the card, not only a hover title')

// The words are the ones the item names, unchanged.
assert.equal(privatelyAvailableNote([{ trackerHosts: ['bakabt.me'] }]), 'Also on bakabt.me (private)')
assert.equal(privatelyAvailableNote([{}]), 'Also on a private tracker')

console.log('poster-private-words selftest: ok')
