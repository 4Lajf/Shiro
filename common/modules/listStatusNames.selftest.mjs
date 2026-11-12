// node --experimental-default-type=module common/modules/listStatusNames.selftest.mjs
// The hover text of a card's list circle is the list's name, never its code.
import assert from 'node:assert/strict'
import { listStatusName } from './listStatusNames.js'

const names = { CURRENT: 'Watching', PLANNING: 'Planning', COMPLETED: 'Completed', PAUSED: 'Paused', DROPPED: 'Dropped', REPEATING: 'Rewatching' }
for (const [code, name] of Object.entries(names)) assert.equal(listStatusName(code), name, code)
// No shown name is a code (all capitals).
for (const name of Object.values(names)) assert.doesNotMatch(name, /^[A-Z_]+$/)
// A code with no name here, or nothing, gives no hover text.
for (const other of ['NOT_ON_LIST', 'current', '', null, undefined, 3, 'toString', 'constructor']) assert.equal(listStatusName(other), undefined, String(other))

console.log('listStatusNames selftest: ok')
