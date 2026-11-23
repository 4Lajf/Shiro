// An episode's published list laid out in one viewer's order (common/modules/seasonal/grab/orderedList.js): the order is indexes
// into the file's releases plus the fields a setting can change; this lays it over the file in the shape the window and the
// automatic download read. Owner 2026-11-12: "do re-ordering on the client".
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/ordered-list-selftest.mjs
import assert from 'node:assert/strict'
import { listInOrder, releasesOf, downloadFromChoice, downloadRowsOf, downloadRowsForResolution, defaultListFromFile, ORDERED_SECTIONS } from '../common/modules/seasonal/grab/orderedList.js'
import { rankedModalView } from '../common/modules/seasonal/grab/rankedModal.js'
import { rankedDeliveryFor } from '../common/modules/seasonal/grab/servedDelivery.js'

const hex = (c) => c.repeat(40)
const rel = (c, group, more = {}) => ({ key: `torrent:${hex(c)}`, hash: hex(c), title: `[${group}] Show - 01 [${c}]`, kind: 'torrent', group, link: `magnet:?xt=urn:btih:${hex(c)}`, crown: null, labels: [], ...more })
const file = () => {
  const raw = [rel('a', 'Alpha', { judged: { extra: true }, wideSection: 'recommended' }), rel('b', 'Alpha'), rel('c', 'Beta'), rel('d', 'Beta', { seeders: 0 }), { key: 'nzb:x:1', title: 'Show - 01 (post)', kind: 'nzb', group: 'Alpha', nzb: { indexer: 'animetosho', id: '1' }, crown: null, labels: [] }]
  return { anilistId: 7, episode: 1, sections: { raw, private: [{ key: `private:${hex('e')}`, hash: hex('e'), title: 'Show - 01 (private)' }] }, builtAt: '2026-11-12T00:00:00.000Z' }
}
const keys = (rows) => rows.map((r) => r.key)
const order = (more = {}) => ({ sections: { recommended: [2, 0], usenet: [4], possible: [1], unseeded: [3] }, rows: { 2: { crown: 'lastUsed', labels: [{ text: 'Last used' }] } }, pick: 2, pickFiles: [{ index: 0, path: 'c.mkv' }], autoplay: 2, resolution: { relaxed: false, matched: 2, wanted: '1080' }, hiddenRevisions: 1, ...more })

// 1. The order laid over the file (strips file-internal `judged` / `wideSection` / `onlyAsPick`).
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
  assert.equal('judged' in list.sections.recommended[1], false, 'file-internal judged field stripped')
  assert.equal('wideSection' in list.sections.recommended[1], false, 'file-internal wideSection field stripped')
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
  const list = listInOrder(file(), order({ pick: 4, pickFiles: [{ index: 0, path: 'ep1.mkv' }] }))
  assert.equal(list.pick.kind, 'nzb')
  assert.equal(list.pick.via, 'usenet')
  assert.deepEqual(list.pick.nzb, { indexer: 'animetosho', id: '1' })
  const taken = rankedDeliveryFor({ body: list, rows: [] })
  assert.equal(taken.decision, 'take')
  assert.equal(taken.item.kind, 'nzb')
  assert.equal(taken.selectedFiles[0].path, 'ep1.mkv')
}

// 5. Bad order rejected cleanly (never half a list).
{
  const f = file()
  for (const bad of [null, {}, { sections: { recommended: [99] } }, { sections: { unknownSection: [0] } }, { sections: { recommended: [0] }, rows: { 99: {} } }, { sections: { recommended: [0] }, pick: 99 }, { sections: { recommended: [0] }, autoplay: 99 }]) {
    assert.equal(listInOrder(f, bad), null, JSON.stringify(bad))
  }
}

// 6. downloadFromChoice & downloadRowsForResolution & defaultListFromFile (v2 `.list.json`).
{
  const r0 = rel('a', 'Alpha', { judged: { j: 1 }, wideSection: 'recommended' })
  const r1 = rel('b', 'Beta', { judged: { j: 2 }, wideSection: 'recommended' })
  const extra720 = rel('c', 'Gamma')
  const v2 = {
    v: 2,
    profile: { resolution: '1080' },
    releases: [r0, r1],
    default: {
      sections: { recommended: [0, 1], usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [0, 1] },
      rows: { 0: { cardType: 'best', crown: 'best' } },
      pick: { btih: hex('a'), pass: true, unknownSwarm: false, reason: null, name: r0.title },
      autoplay: r0.key,
      hiddenRevisions: 0,
      resolution: { relaxed: false, matched: 2, wanted: '1080' }
    },
    downloadRows: [r0, r1],
    resolutions: ['1080', '720'],
    downloadRowsBy: { 720: [1, extra720] }
  }
  const def = defaultListFromFile(v2)
  assert.equal(def.sections.recommended.length, 2)
  assert.equal(def.sections.recommended[0].crown, 'best')
  assert.equal('judged' in def.sections.recommended[0], false)
  assert.equal(def.autoplay, r0.key)
  assert.equal(downloadRowsOf(v2).length, 2)
  assert.deepEqual(downloadRowsForResolution(v2, '720').map((r) => r.hash), [hex('b'), hex('c')])
  assert.equal(downloadRowsForResolution(v2, '480'), null, 'missing resolution variant returns null')
  const chosen = downloadFromChoice(v2, { pick: 1, pickFiles: [{ index: 0, path: 'b.mkv' }] })
  assert.equal(chosen.pick.btih, hex('b'))
  assert.deepEqual(chosen.pick.selectedFiles, [{ index: 0, path: 'b.mkv' }])
  assert.equal(downloadFromChoice(v2, { pick: 99 }), null)
}

console.log('ordered-list selftest: ok')
