// The names a Watch Together lobby shows are unique within the lobby (lobbyNames.js): the member that stands earlier keeps a
// name bare, a later one stating the same name gets a number.
// Run: node --experimental-default-type=module common/modules/lobbyNames.selftest.mjs
import assert from 'node:assert/strict'
import { foldName, shownNames } from './lobbyNames.js'

const names = (...list) => [...shownNames(list.map((name, index) => ({ id: 'm' + index, name }))).values()]

// One member, or members with different names: as they said them.
assert.deepEqual(names('Smoke'), ['Smoke'])
assert.deepEqual(names('Smoke', 'Mirrors'), ['Smoke', 'Mirrors'])
// The same name a second and a third time: numbered in the order the members stand.
assert.deepEqual(names('Smoke', 'Smoke', 'Smoke'), ['Smoke', 'Smoke (2)', 'Smoke (3)'])
// Written another way it is still the same name: capitals, spaces around and inside, an accent, a character that shows as nothing.
assert.deepEqual(names('Smoke', 'smoke', ' SMOKE ', 'S m o k e', 'Smo\u0301ke', 'Smo\u200bke'), ['Smoke', 'smoke (2)', 'SMOKE (3)', 'S m o k e (4)', 'Smo\u0301ke (5)', 'Smo\u200bke (6)'])
// A member that calls itself by the numbered form of another's name does not take that form from the one it belongs to.
assert.deepEqual(names('Smoke', 'Smoke (2)', 'Smoke'), ['Smoke', 'Smoke (2)', 'Smoke (3)'])
assert.deepEqual(names('Smoke (2)', 'Smoke', 'Smoke'), ['Smoke (2)', 'Smoke', 'Smoke (3)'])
// No name, or a name of nothing but spaces: none is shown, and it takes no name from anybody.
assert.deepEqual(names(undefined, '', '   ', null, 42, 'Smoke'), ['', '', '', '', '', 'Smoke'])
// By id, whatever the names.
assert.deepEqual([...shownNames([{ id: 'host', name: 'Smoke' }, { id: 'later', name: 'Smoke' }])], [['host', 'Smoke'], ['later', 'Smoke (2)']])
assert.equal(foldName(' Smo\u0301KE\u200b'), 'smoke')
assert.equal(foldName(undefined), '')
console.log('lobbyNames selftest: ok')
