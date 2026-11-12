// node --experimental-default-type=module common/modules/homeRowTitles.selftest.mjs
// A home row keeps its stored name as its key; the viewer reads the plain name.
import assert from 'node:assert/strict'
import { homeRowTitle } from './homeRowTitles.js'

// The name releaseFeed.js stores the server feed row under (RELEASE_FEED_TITLE).
const RELEASE_FEED_TITLE = 'New on Shiru'

assert.equal(homeRowTitle(RELEASE_FEED_TITLE), 'Newly uploaded episodes', 'the server feed row')
assert.equal(homeRowTitle('Subbed Releases'), 'New subtitled episodes')
assert.equal(homeRowTitle('Dubbed Releases'), 'New dubbed episodes')
// Every other row is shown as stored: the list rows, a user's own feed (by default "New Releases"), anything unknown.
for (const title of ['Continue Watching', 'Planning List', 'New Releases', 'My feed', 'Hentai Releases', '', 'toString', 'constructor']) {
  assert.equal(homeRowTitle(title), title, title)
}
// No shown name is itself a stored name of another row (a row could then not be told from another in the settings list).
for (const stored of [RELEASE_FEED_TITLE, 'Subbed Releases', 'Dubbed Releases']) assert.equal(homeRowTitle(homeRowTitle(stored)), homeRowTitle(stored))

console.log('homeRowTitles selftest: ok')
