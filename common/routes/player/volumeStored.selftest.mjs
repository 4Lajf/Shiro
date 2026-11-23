// p5-5-65-volume-wheel-jump: the player reads its stored volume (text) back as a number, so a wheel turn past 100 % adds 5 %.
// run: node --experimental-default-type=module common/routes/player/volumeStored.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../../modules/player/volume.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const fnSource = src.match(/export function storedVolume \(stored\) \{[\s\S]*?\n\}/)?.[0]?.replace(/^export /, '')
assert.ok(fnSource, 'common/modules/player/volume.js has storedVolume')
const storedVolume = new Function(`${fnSource}; return storedVolume`)()

// 1. What the settings hold (String(volume)) comes back as the same number; nothing stored is full volume; '0' stays muted.
assert.equal(storedVolume('1'), 1)
assert.equal(storedVolume('0.35'), 0.35)
assert.equal(storedVolume('0'), 0)
assert.equal(storedVolume(undefined), 1)
assert.equal(storedVolume(null), 1)
assert.equal(storedVolume(''), 1)
assert.equal(storedVolume('not a number'), 1)
assert.equal(storedVolume(0.6), 0.6, 'a number stays itself')
for (const v of [0, 0.05, 0.5, 0.95, 1]) assert.equal(storedVolume(String(v)), v, `round trip of ${v}`)

// 2. The wheel's step from a stored '1' (after a restart): 105 %, then 110 %, ... up to the 300 % cap. Read as text it was 300 % at once.
const step = (combined) => Math.max(0, Math.min(3, combined + 0.05))
assert.equal(step('1' || 1), 3, 'the old reading: \'1\' + 0.05 = \'10.05\', capped at 300 %')
let level = storedVolume('1')
const seen = []
for (let i = 0; i < 4; i++) { level = step(level); seen.push(Math.round(level * 100)) }
assert.deepEqual(seen, [105, 110, 115, 120])
for (let i = 0; i < 100; i++) level = step(level)
assert.equal(level, 3, 'stops at the cap')
// The keyboard's step down from a stored value is a number too.
assert.equal(Math.round(Math.max(0, storedVolume('0.5') - 0.05) * 100), 45)

// 3. Volume uses storedVolume where it reads the setting, and still stores text.
assert.match(src, /this\.level = storedVolume\(settings\.value\.volume\)/)
assert.doesNotMatch(src, /this\.level = Number\(settings\.value\.volume \|\| 1\)/)
assert.match(src, /settings\.value\.volume = String\(this\.level \|\| 0\)/)

console.log('volumeStored selftest: ok')
