// A modal row never jumps to another section at the moment of an action (owner, 2026-11-01: "there is a ux issue with immedietally
// moving a show thats in a set section to another"). Over time: a fresh render buckets; an action (Check seeders on a row or the
// whole list, a queue that changes the learned group, Find links, the background enrichment) updates rows in place and marks the
// ones that now belong elsewhere; the next fresh render (a new search, reopening, a sort or resolution the user picks) moves them.
import assert from 'node:assert/strict'
import { snapshotView, holdSections, pendingSectionNote, unmeasuredProven } from './modalView.js'

// The modal's own bucketing, reduced to the three sections a seeder count decides (TorrentResults.svelte `sortResults`).
const bucket = (rows) => ({
  results: rows.filter((r) => !unmeasuredProven(r) && (r.seeders == null || r.seeders > 0)),
  unmeasuredResults: rows.filter((r) => unmeasuredProven(r)),
  deadResults: rows.filter((r) => !unmeasuredProven(r) && r.seeders === 0),
  resolution: { relaxed: false }
})
const names = (view, section) => view[section].map((r) => r.title)
// What the ladder does to shared row objects on every re-sort (`arrangeLadder` re-tags them).
const retag = (view, tag) => { for (const r of view.results) r.ladderSection = tag }

const a = { title: 'A', hash: 'a'.repeat(40), kind: 'torrent', seeders: 5 }
const b = { title: 'B', hash: 'b'.repeat(40), kind: 'torrent', proof: 'hash', seeders: null }
const c = { title: 'C', hash: 'c'.repeat(40), kind: 'torrent', seeders: 0 }
const rows = [a, b, c]

// 1. The fresh render.
let view = bucket(rows)
retag(view, 'seadex')
assert.deepEqual([names(view, 'results'), names(view, 'unmeasuredResults'), names(view, 'deadResults')], [['A'], ['B'], ['C']])

// 2. Check seeders on B finds 4: B stays in "Seeders not confirmed", marked; A keeps its badge though the re-sort re-tagged it.
b.seeders = 4
b.seedersCheckedAt = 1000
let snap = snapshotView(view)
let fresh = bucket(rows)
retag(fresh, 'fansub')
view = holdSections(view, fresh, snap)
assert.deepEqual(names(view, 'unmeasuredResults'), ['B'], 'B does not jump to the list')
assert.equal(view.unmeasuredResults[0].seeders, 4, 'its count updated in place')
assert.equal(view.unmeasuredResults[0].pendingSection, 'results')
assert.equal(pendingSectionNote(view.unmeasuredResults[0]), 'Now seeded: moves to the list on the next search')
assert.equal(view.results[0].ladderSection, 'seadex', 'A keeps its section badge')
assert.equal(pendingSectionNote(view.results[0]), '', 'A moves nowhere')

// 3. The modal-wide check: C now has seeders, A has none. Neither moves; both are marked.
c.seeders = 2
a.seeders = 0
snap = snapshotView(view)
view = holdSections(view, bucket(rows), snap)
assert.deepEqual([names(view, 'results'), names(view, 'unmeasuredResults'), names(view, 'deadResults')], [['A'], ['B'], ['C']])
assert.equal(view.deadResults[0].pendingSection, 'results')
assert.equal(view.results[0].pendingSection, 'deadResults')
assert.equal(pendingSectionNote(view.results[0]), 'No seeders found: moves to Unseeded on the next search')

// 4. Find links / the enrichment replace a row object (new links): the new object takes the old place; a new row joins its section.
const a2 = { ...a, toshoUrl: 'https://animetosho.org/view/x' }
const d = { title: 'D', hash: 'd'.repeat(40), kind: 'torrent', seeders: 9 }
snap = snapshotView(view)
view = holdSections(view, bucket([a2, b, c, d]), snap)
assert.equal(view.results[0].toshoUrl, 'https://animetosho.org/view/x', 'the replaced row shows its new links in its old place')
assert.deepEqual(names(view, 'results'), ['A', 'D'], 'a row that was not on screen joins its own section, at its end')

// 5. The next fresh render (a new search, reopening, a sort the user picks): everything moves where it belongs, no marks.
view = bucket([a2, b, c, d])
assert.deepEqual([names(view, 'results'), names(view, 'unmeasuredResults'), names(view, 'deadResults')], [['B', 'C', 'D'], [], ['A']])

// A torrent and its own NZB share the info hash (Anime Tosho): each keeps its own place and neither is marked as moving.
{
  const hash = 'd'.repeat(40)
  const torrent = { title: 'T', hash, kind: 'torrent', seeders: 90 }
  const nzb = { title: 'T', hash, kind: 'nzb', seeders: null }
  const split = (list) => ({ results: list.filter((r) => r.kind !== 'nzb'), usenetResults: list.filter((r) => r.kind === 'nzb'), resolution: {} })
  const first = split([torrent, nzb])
  const held = holdSections(first, split([torrent, nzb]), snapshotView(first))
  assert.deepEqual([names(held, 'results'), names(held, 'usenetResults')], [['T'], ['T']])
  assert.equal(held.results[0].pendingSection, undefined, 'the torrent is not held in its NZB\'s place')
  assert.equal(held.usenetResults[0].pendingSection, undefined)
}

console.log('modalSectionsHold selftest: ok')
