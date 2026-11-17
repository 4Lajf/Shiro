/**
 * No installed extension is loaded (code fetched, worker started, site checked) while Shiru's own source is on (owner R26:
 * "don't let any other extensions run while the default one is on"; open work 3.16: one left switched on from before was still
 * loaded and checked at every start). With Shiru's own source off, they load as before.
 * - sourceConflict.js `mayLoadExtension`;
 * - manager.js `loadExtensions` asks it right after its own "switched on" check, before anything of the extension is fetched.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/extension-not-loaded-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mayLoadExtension } from '../common/modules/extensions/sourceConflict.js'

const on = { extensionsNew: { shiru: { enabled: true }, old: { enabled: true } } }
const unset = { extensionsNew: { old: { enabled: true } } }
const off = { extensionsNew: { shiru: { enabled: false }, old: { enabled: true } } }

assert.equal(mayLoadExtension('old', on), false, 'Shiru on: an extension switched on from before is not loaded')
assert.equal(mayLoadExtension('old', unset), false, 'Shiru on by default (never switched): not loaded either')
assert.equal(mayLoadExtension('old', off), true, 'Shiru off: the others may do what they want (R26)')
assert.equal(mayLoadExtension('shiru', on), true, "Shiru's own key is not an installed extension")

const src = readFileSync(new URL('../common/modules/extensions/manager.js', import.meta.url), 'utf8')
const at = src.indexOf('async loadExtensions(')
assert.ok(at > 0)
const body = src.slice(at, src.indexOf('getExtension(', at))
assert.match(body, /if \(!settings\.value\.extensionsNew\[key\]\?\.enabled\) return\n\s*if \(!\(await import\('\.\/sourceConflict\.js'\)\)\.mayLoadExtension\(key, settings\.value\)\) return/,
  'the loader asks before fetching the code or starting the worker')

console.log('extension-not-loaded selftest: ok')
