/**
 * The Library's message after a delete (common/modules/library/deletedWords.js): the Library passes "Episode N removed." and the
 * message ends that sentence with one full stop, not two (open work 3.13). No other word changes.
 *
 * Run: node --experimental-default-type=module scripts/deleted-words-selftest.mjs
 */
import assert from 'node:assert/strict'
import { deletedDescription } from '../common/modules/library/deletedWords.js'

const NOT_AGAIN = 'Shiru will not download this episode again by itself. Download it yourself if you want it back.'
assert.equal(deletedDescription({ label: 'Episode 3 removed.', episodes: 1 }), `Episode 3 removed. ${NOT_AGAIN}`)
assert.equal(deletedDescription({ label: 'Episode 3 removed.', episodes: 0 }), 'Episode 3 removed.')
// A label without its own full stop still gets one, as before.
assert.equal(deletedDescription({ label: 'episode 3', episodes: 1 }), `Episode 3. ${NOT_AGAIN}`)
assert.equal(deletedDescription({ files: 1, episodes: 1 }), `1 file. ${NOT_AGAIN}`)

console.log('deleted-words selftest: ok')
