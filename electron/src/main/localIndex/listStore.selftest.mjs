/**
 * The release lists on this device (listStore.js): which of two is kept, what stays in memory, what is remembered of a look in vain.
 * Run: node --experimental-default-type=module electron/src/main/localIndex/listStore.selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createListStore, isList, countReleases, resolutionOf, ANY } from './listStore.js'

const MINUTE = 60_000
// Lists of the same releases, told apart by the title of the first one.
const list = (title, count = 1, builtAt) => ({ builtAt, sections: { recommended: Array.from({ length: count }, (_, i) => ({ hash: String(i), title: `${title} ${i}` })), raw: [] } })
const titleOf = (entry) => JSON.parse(entry.json).sections.recommended[0]?.title

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-list-store-'))
let number = 0
function make ({ snapshot = null, memoryMb = undefined } = {}) {
  const o = { now: Date.now(), logs: [], dir: path.join(tmp, String(number++)) }
  o.open = () => createListStore({ dataDir: o.dir, seedStore: { ready: !!snapshot, getRankPayload: () => snapshot }, nowFn: () => o.now, getTrackers: () => [], log: (...args) => o.logs.push(args.join(' ')), memoryMb })
  o.store = o.open()
  return o
}

try {
  assert.deepEqual([resolutionOf('720p'), resolutionOf(''), resolutionOf(undefined), resolutionOf(ANY), resolutionOf('x')], ['720', '1080', '1080', ANY, '1080'])
  for (const bad of [null, {}, { sections: null }, { sections: [] }, { sections: {} }, { sections: { a: 'x' } }, { sections: { a: [null] } }, { sections: { a: null } }]) assert.equal(isList(bad), false, JSON.stringify(bad))
  const odd = { sections: { recommended: [], batch: null } }
  assert.deepEqual([isList(odd), odd.sections, countReleases({ sections: { raw: [1, 2], usenet: [1] } })], [true, { recommended: [] }, 1])

  { // no more in memory than there is room for, however they get there
    const { store } = make()
    for (let ep = 1; ep <= 700; ep++) store.write(7, ep, list('x'))
    const { memHits } = store.stats
    for (let ep = 1; ep <= 700; ep++) store.read(7, ep)
    assert.ok(store.stats.memHits - memHits <= 500, 'those from before are read from their files')
    for (let round = 0; round < 2; round++) for (let ep = 201; ep <= 700; ep++) store.read(7, ep)
    const before = store.stats.diskHits
    for (let ep = 201; ep <= 700; ep++) store.read(7, ep)
    assert.equal(store.stats.diskHits, before, 'and five hundred fit')
    store.read(7, 1)
    store.read(7, 201)
    assert.equal(store.stats.diskHits, before + 2, 'the one used longest ago makes room')
  }
  { // nor more than there is room for
    const { store } = make({ memoryMb: 1 })
    const big = { sections: { recommended: Array.from({ length: 20 }, () => ({ title: 'x'.repeat(10_000) })) } }
    for (let ep = 1; ep <= 20; ep++) store.write(7, ep, big)
    const { diskHits, memHits } = store.stats
    store.read(7, 20)
    store.read(7, 1)
    assert.deepEqual([store.stats.memHits - memHits, store.stats.diskHits - diskHits], [1, 1])
    store.forget()
    for (let i = 0; i < 3; i++) store.read(7, 5)
    assert.equal(store.stats.memHits - memHits, 3, 'and all of the room is there again')
  }
  { // which of two is kept
    const o = make()
    const at = (minutesAgo) => new Date(o.now - minutesAgo * MINUTE).toISOString()
    o.store.keepNewer(7, 1, list('theirs', 3, at(60)))
    o.store.keepBuilt(7, 1, list('ours', 5))
    assert.equal(titleOf(o.store.keepNewer(7, 1, list('older', 4, at(30)))), 'ours 0')
    o.now += MINUTE
    assert.equal(titleOf(o.store.keepNewer(7, 1, list('newer', 2, at(0)))), 'newer 0')
    assert.equal(titleOf(o.store.keepBuilt(7, 1, list('few here', 1))), 'newer 0', 'the server knows more')
    assert.ok(o.store.sinceLookedFor(7, 1) < MINUTE)
    assert.equal(titleOf(o.store.keepBuilt(7, 1, list('as many here', 2))), 'as many here 0')
    assert.equal(titleOf(o.store.keepBuilt(7, 1, list('few here', 1))), 'few here 0', 'one from here is replaced by a later one')
    o.store.keepNewer(7, 2, list('theirs', 40, at(8 * 24 * 60)))
    assert.equal(titleOf(o.store.keepBuilt(7, 2, list('few here', 1))), 'few here 0', 'after a week without the server as well')
    o.now += MINUTE
    assert.equal(titleOf(o.store.keepNewer(7, 1, list('more there', 4, at(30)))), 'more there 0', 'little found here is not better')
  }
  { // what is new here is added to what the server found
    const o = make()
    const of = (...hashes) => ({ sections: { recommended: hashes.map((hash) => ({ hash, title: hash })), raw: [] } })
    const saved = () => JSON.parse(o.store.read(7, 1).json).sections.recommended.map((one) => one.hash).join('')
    o.store.keepNewer(7, 1, of('A', 'B', 'C', 'D'))
    o.now += 5 * 60 * MINUTE
    o.store.keepBuilt(7, 1, of('A', 'n', 'D'))
    assert.equal(saved(), 'AnBCD')
    o.store.keepBuilt(7, 1, of('m', 'a'))
    assert.equal(saved(), 'mAnBCD', 'however it writes a hash')
    const { builtAt } = o.store.read(7, 1)
    o.now += MINUTE
    o.store.keepBuilt(7, 1, of('C'))
    assert.deepEqual([saved(), o.store.read(7, 1).builtAt], ['mAnBCD', builtAt], 'nothing new, nothing written')
    o.now += 8 * 24 * 60 * MINUTE
    o.store.keepBuilt(7, 1, of('x'))
    assert.equal(saved(), 'x', 'the week counts from what the server said')
  }
  { // nothing found
    const o = make()
    assert.equal(o.store.sinceLookedFor(7, 1), null)
    o.store.keepBuilt(7, 1, list('', 0))
    assert.equal(o.store.isEmpty(o.store.read(7, 1)), true, 'is an answer where there was none')
    o.store.write(7, 1, list('ours', 2))
    o.now += 90 * MINUTE
    assert.ok(o.store.sinceLookedFor(7, 1) >= 90 * MINUTE)
    assert.equal(titleOf(o.store.keepBuilt(7, 1, list('', 0))), 'ours 0')
    assert.ok(o.store.sinceLookedFor(7, 1) < MINUTE, 'but it has been looked for')
    assert.equal(o.store.read(7, 1).triedAt, o.now)
    o.store.forget()
    assert.equal(o.store.read(7, 1).triedAt, o.now, 'also when it is read from its file')
    o.store.write(7, 1, list('found', 3))
    assert.equal(o.store.read(7, 1).triedAt, undefined)
    const seeded = make({ snapshot: { sections: { recommended: [{ title: 'snapshot 0' }] } } })
    assert.equal(seeded.store.sinceLookedFor(7, 1), null)
    assert.equal(titleOf(seeded.store.keepBuilt(7, 1, list('', 0))), 'snapshot 0', 'nor does it hide the snapshot')
    seeded.now += MINUTE
    assert.equal(seeded.store.sinceLookedFor(7, 1), MINUTE, 'and this was a look as well')
  }
  { // resolutions
    const o = make()
    o.store.write(7, 1, list('usual', 5))
    assert.deepEqual([titleOf(o.store.read(7, 1, '720')), o.store.read(7, 1, '720').outdated], ['usual 0', true])
    o.now += MINUTE
    o.store.write(7, 1, list('few 720', 2), { resolution: '720' })
    o.now += MINUTE
    o.store.write(7, 1, list('usual again', 5))
    assert.equal(titleOf(o.store.read(7, 1, '720')), 'few 720 0')
    o.now += MINUTE
    o.store.write(7, 1, list('usual, more', 6))
    assert.deepEqual([titleOf(o.store.read(7, 1, '720')), o.store.read(7, 1, '720').outdated], ['usual, more 0', true])
    assert.equal(o.open().stats.cachedFiles, 2)
  }
  { // cleared meanwhile, and a folder that cannot be written to
    const o = make()
    const asked = o.store.turn()
    o.store.write(7, 1, list('x'))
    o.store.clear({ files: true })
    assert.deepEqual([o.store.read(7, 1), o.store.stats.cachedFiles], [null, 0])
    assert.equal(o.store.keepNewer(7, 1, list('late'), { asked }).kept, true)
    assert.equal(o.store.keepBuilt(7, 1, list('late'), { asked }).kept, true)
    assert.equal(o.store.read(7, 1), null)
    fs.mkdirSync(o.dir, { recursive: true })
    fs.writeFileSync(path.join(o.dir, 'anilist'), 'in the way')
    assert.equal(titleOf(o.store.keepBuilt(7, 1, list('given'))), 'given 0')
    assert.equal(o.logs.length, 1)
    assert.throws(() => o.store.keepNewer(7, 1, list('x'), { mustSave: true }))
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log('listStore selftest passed')
