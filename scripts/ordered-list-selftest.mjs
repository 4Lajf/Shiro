// An episode's published list laid out in one viewer's order (common/modules/seasonal/grab/orderedList.js): the order is indexes
// into the file's releases plus the fields a setting can change; this lays it over the file in the shape the window and the
// automatic download read. Owner 2026-11-12: "do re-ordering on the client". The file below is made up; the ordering rules
// themselves are the shared ones and have their own tests.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/ordered-list-selftest.mjs
import assert from 'node:assert/strict'
import { listInOrder, releasesOf, downloadFromChoice, downloadRowsOf, ORDERED_SECTIONS } from '../common/modules/seasonal/grab/orderedList.js'
import { rankedModalView } from '../common/modules/seasonal/grab/rankedModal.js'
import { rankedDeliveryFor } from '../common/modules/seasonal/grab/servedDelivery.js'

const hex = (c) => c.repeat(40)
const rel = (c, group, more = {}) => ({ key: `torrent:${hex(c)}`, hash: hex(c), title: `[${group}] Show - 01 [${c}]`, kind: 'torrent', group, link: `magnet:?xt=urn:btih:${hex(c)}`, crown: null, labels: [], ...more })
const file = () => {
  const raw = [rel('a', 'Alpha'), rel('b', 'Alpha'), rel('c', 'Beta'), rel('d', 'Beta', { seeders: 0 }), { key: 'nzb:x:1', title: 'Show - 01 (post)', kind: 'nzb', group: 'Alpha', nzb: { indexer: 'x', id: '1' }, crown: null, labels: [] }]
  return { anilistId: '7', episode: '1', sections: { raw, private: [{ key: `private:${hex('e')}`, hash: hex('e'), title: 'Show - 01 (private)' }] }, builtAt: '2026-11-12T00:00:00.000Z' }
}
const keys = (rows) => rows.map((r) => r.key)
const order = (more = {}) => ({ sections: { recommended: [2, 0], usenet: [4], possible: [1], unseeded: [3] }, rows: { 2: { crown: 'lastUsed', labels: [{ text: 'Last used' }] } }, pick: 2, pickFiles: [{ index: 0, path: 'c.mkv' }], autoplay: 2, resolution: { relaxed: false, matched: 2, wanted: '1080' }, hiddenRevisions: 1, ...more })

// 1. The order laid over the file.
{
  const f = file()
  const before = JSON.stringify(f)
  const list = listInOrder(f, order())
  assert.deepEqual(keys(list.sections.recommended), [`torrent:${hex('c')}`, `torrent:${hex('a')}`])
  assert.deepEqual(keys(list.sections.usenet), ['nzb:x:1'])
  assert.deepEqual(keys(list.sections.possible), [`torrent:${hex('b')}`])
  assert.deepEqual(keys(list.sections.unseeded), [`torrent:${hex('d')}`])
  assert.deepEqual([list.sections.foreign, list.sections.unconfirmed], [[], []], 'a section the order does not name is empty')
  assert.equal(list.sections.private, f.sections.private, 'private-tracker copies are the file\'s own')
  assert.equal(list.sections.raw.length, 5, 'every release once')
  assert.equal(list.sections.recommended[0].crown, 'lastUsed')
  assert.equal(list.sections.recommended[0], list.sections.raw[2], 'one object per release, whichever sections list it')
  assert.equal(list.sections.recommended[1].crown, null)
  assert.equal(list.autoplay, `torrent:${hex('c')}`)
  assert.deepEqual([list.hiddenRevisions, list.resolution], [1, { relaxed: false, matched: 2, wanted: '1080' }])
  assert.equal(JSON.stringify(f), before, 'the file is not changed')
  assert.deepEqual(ORDERED_SECTIONS, ['recommended', 'usenet', 'foreign', 'possible', 'unseeded', 'unconfirmed'])
  assert.equal(releasesOf({ releases: [1, 2] }).length, 2)
  assert.deepEqual(releasesOf(null), [])
}

// 2. The window's view and the automatic download read it as they read a list today.
{
  const list = listInOrder(file(), order())
  const view = rankedModalView(list, { episode: 1 })
  assert.deepEqual(view.results.map((r) => r.hash), [hex('c'), hex('a')])
  assert.equal(view.results[0].served.crown, 'lastUsed')
  assert.equal(view.autoplay?.hash, hex('c'))
  assert.deepEqual(view.usenetResults.map((r) => r.key), ['nzb:x:1'])
  assert.equal(view.privateResults.length, 1)
  const taken = rankedDeliveryFor({ body: list, rows: [] })
  assert.equal(taken.decision, 'take')
  assert.equal(taken.item.infoHash, hex('c'))
  assert.deepEqual(taken.selectedFiles, [{ index: 0, path: 'c.mkv' }], 'with the files proven for the episode')
}

// 3. No pick: the reason stands, nothing is taken; no autoplay row.
{
  const list = listInOrder(file(), order({ pick: null, pickReason: 'no_seeders', autoplay: null }))
  assert.deepEqual(list.pick, { btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders', usenetHeld: false })
  assert.equal(list.autoplay, null)
  const refused = rankedDeliveryFor({ body: list, rows: [] })
  assert.deepEqual([refused.decision, refused.reason], ['refuse', 'no_seeders'])
  assert.equal(listInOrder(file(), order({ pick: null })).pick.reason, 'no_match')
}

// 4. A Usenet post as the pick.
{
  const list = listInOrder(file(), order({ pick: 4, pickFiles: [{ index: 0, path: 'Show - 01.mkv' }] }))
  assert.deepEqual([list.pick.kind, list.pick.via, list.pick.nzb], ['nzb', 'usenet', { indexer: 'x', id: '1' }])
}

// 5. An order that does not fit the file gives no list, never half of one.
{
  const bad = (more) => listInOrder(file(), order(more))
  assert.equal(bad({ sections: { recommended: [0, 99] } }), null, 'an index the file has no release for')
  assert.equal(bad({ sections: { recommended: 'all' } }), null)
  assert.equal(bad({ sections: { recommended: [0], private: [0] } }), null, 'the private section is never ordered')
  assert.equal(bad({ rows: { 99: { crown: 'best' } } }), null)
  assert.equal(bad({ rows: { 0: 'best' } }), null)
  assert.equal(bad({ pick: 99 }), null)
  assert.equal(bad({ autoplay: 1.5 }), null)
  assert.equal(listInOrder(file(), null), null)
  assert.equal(listInOrder(file(), {}), null)
  assert.equal(listInOrder(null, order()), null)
}

// 6. The automatic download's own choice: a row of the file's download rows by index, with its proven files, or why none.
{
  const f = { ...file(), downloadRows: [rel('1', 'Alpha'), rel('2', 'Beta')] }
  assert.equal(downloadRowsOf(f).length, 2)
  assert.equal(downloadRowsOf(file()).length, 5, 'a file without them: its releases')
  const body = downloadFromChoice(f, { pick: 1, pickFiles: [{ index: 0, path: '2.mkv' }] })
  const taken = rankedDeliveryFor({ body, rows: [] })
  assert.deepEqual([taken.decision, taken.item.infoHash, taken.selectedFiles], ['take', hex('2'), [{ index: 0, path: '2.mkv' }]])
  const none = rankedDeliveryFor({ body: downloadFromChoice(f, { pick: null, reason: 'wrong_episode' }), rows: [] })
  assert.deepEqual([none.decision, none.reason], ['refuse', 'wrong_episode'], 'nothing is taken, and its reason stands')
  assert.equal(downloadFromChoice(f, { pick: 7 }), null, 'a row the file does not have')
  assert.equal(downloadFromChoice(f, null), null)
  // A private-tracker-only copy is never taken, whatever the choice says.
  const priv = { ...f, downloadRows: [{ ...rel('e', 'Alpha') }] }
  assert.equal(rankedDeliveryFor({ body: downloadFromChoice(priv, { pick: 0 }), rows: [] }).reason, 'private_tracker_only')
}

console.log('ordered-list selftest: ok')
