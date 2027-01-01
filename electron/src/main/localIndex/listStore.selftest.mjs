/**
 * The release lists on this device (listStore.js): which of two is kept, what stays in memory, what is remembered of a look in vain.
 * Run: node --experimental-default-type=module electron/src/main/localIndex/listStore.selftest.mjs
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createListStore, isList, countReleases, resolutionOf, ANY } from './listStore.js'

const MINUTE = 60_000
// Lists of the same releases, told apart by the title of the first one.
const list = (title, count = 1, builtAt) => ({ builtAt, sections: { recommended: Array.from({ length: count }, (_, i) => ({ hash: String(i), title: `${title} ${i}` })), raw: [] } })
const hashesIn = (json) => JSON.parse(json || '{"sections":{"recommended":[]}}').sections.recommended.map((one) => one.hash)
const titleOf = (entry) => JSON.parse(entry.json).sections.recommended[0]?.title

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-list-store-'))
let number = 0
function make ({ snapshot = null, memoryMb = undefined } = {}) {
  // Some time ago: a list is never younger than its file, and that has the real time.
  const o = { now: Date.now() - 60 * 24 * 60 * MINUTE, logs: [], dir: path.join(tmp, String(number++)) }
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
  { // which of two is kept, and what of the other is put in
    const HOUR = 60 * MINUTE
    const of = (hashes, builtAt) => ({ builtAt, sections: { recommended: [...hashes].map((hash) => ({ hash, title: hash })), raw: [] } })
    // Each step: hours later, who found it ("server" or "here"), what, how many hours ago the server built it, and what is saved then.
    const cases = {
      'a later list of the server takes the place of its own': [[0, 'server', 'ABC', 0, 'ABC'], [2, 'server', 'AB', 1, 'AB']],
      'an older one does not': [[0, 'server', 'ABC', 0, 'ABC'], [1, 'server', 'AB', 5, 'ABC']],
      'nor when it is longer': [[0, 'server', 'AB', 0, 'AB'], [1, 'server', 'ABCD', 5, 'AB']],
      'what the server has as well stays when a look here finds less': [[0, 'here', 'ABx', 0, 'ABx'], [1, 'server', 'A', 5, 'ABx'], [1, 'here', 'n', 0, 'nABx']],
      'what is found here is added to it': [[0, 'server', 'ABCD', 0, 'ABCD'], [5, 'here', 'AnD', 0, 'AnBCD'], [1, 'here', 'ma', 0, 'manBCD'], [1, 'here', 'C', 0, 'manBCD']],
      'also when there is as much or more of it': [[0, 'server', 'ABC', 0, 'ABC'], [1, 'here', 'xy', 0, 'xyABC'], [0, 'server', 'ABC', 0, 'xyABC'], [1, 'here', 'xyzwvu', 0, 'xyABCzwvu']],
      'however old the list was when the server gave it': [[0, 'server', 'ABCD', 45 * 24, 'ABCD'], [24, 'here', 'n', 0, 'nABCD'], [24, 'here', 'A', 0, 'nABCD'], [6 * 24, 'here', 'n', 0, 'n']],
      'and stays when the server is back with an older, longer list': [[0, 'here', 'nx', 0, 'nx'], [1, 'server', 'ABCx', 2, 'nABCx']],
      'or a shorter one': [[0, 'here', 'nx', 0, 'nx'], [1, 'server', 'A', 2, 'Anx']],
      'or a later one': [[0, 'here', 'nx', 0, 'nx'], [3, 'server', 'ABx', 1, 'nABx'], [1, 'server', 'ABCx', 0, 'nABCx'], [1, 'server', 'nAB', 0, 'nABx']],
      'the server drops what it had found, not what this device has': [[0, 'server', 'ABC', 0, 'ABC'], [1, 'here', 'An', 0, 'AnBC'], [1, 'server', 'B', 0, 'AnB']],
      'also when both had it at first': [[0, 'server', 'ABC', 0, 'ABC'], [1, 'here', 'B', 0, 'ABC'], [1, 'server', 'D', 0, 'BD']],
      'whoever was first': [[0, 'here', 'A', 0, 'A'], [1, 'server', 'AB', 0, 'AB'], [1, 'server', 'C', 0, 'AC']],
      'after a week without a word nothing is kept of either': [[0, 'server', 'ABC', 0, 'ABC'], [8 * 24, 'here', 'x', 0, 'x'], [8 * 24, 'server', 'AB', 0, 'AB']],
      'a list from here takes the place of one from here': [[0, 'here', 'xyz', 0, 'xyz'], [1, 'here', 'y', 0, 'y']]
    }
    for (const [name, steps] of Object.entries(cases)) {
      const o = make()
      for (const [later, who, hashes, ago, saved] of steps) {
        o.now += later * HOUR
        if (who === 'server') o.store.keepNewer(7, 1, of(hashes, new Date(o.now - ago * HOUR).toISOString()))
        else o.store.keepBuilt(7, 1, of(hashes))
        assert.equal(JSON.parse(o.store.read(7, 1).json).sections.recommended.map((one) => one.hash).join(''), saved, name)
      }
    }
    // Some of a lost search does not pass for the server's list, however old that is.
    const lost = make()
    lost.store.keepBuilt(7, 1, of('nx'))
    lost.now += HOUR
    lost.store.addPart(7, 1, of('S'))
    lost.store.keepNewer(7, 1, of('ABCD', new Date(lost.now - 30 * 24 * HOUR).toISOString()))
    assert.equal(hashesIn(lost.store.read(7, 1).json).sort().join(''), 'ABCDnx')
    // A list without a date gets one with what is found here, and is no longer replaced by a shorter one from before.
    const o = make()
    o.store.keepNewer(7, 1, of('ABC'))
    assert.equal(JSON.parse(o.store.read(7, 1).json).undated, true)
    o.now += HOUR
    o.store.keepBuilt(7, 1, of('n'))
    assert.equal(JSON.parse(o.store.read(7, 1).json).undated, undefined)
    assert.equal(o.store.keepNewer(7, 1, of('AB', new Date(o.now - 5 * HOUR).toISOString())).kept, true)
    // One the server built since then does, also when it is shorter.
    o.now += HOUR
    o.store.keepNewer(7, 1, of('AB', new Date(o.now - HOUR / 2).toISOString()))
    assert.equal(hashesIn(o.store.read(7, 1).json).sort().join(''), 'ABn')
    // Of a release both have, the later look knows better.
    const fresh = make()
    const shared = (seeders, extra, builtAt) => ({ builtAt, sections: { recommended: [{ hash: 'A', seeders }, ...extra] } })
    const seedersOf = () => JSON.parse(fresh.store.read(7, 1).json).sections.recommended.find((one) => one.hash === 'A').seeders
    fresh.store.keepNewer(7, 1, shared(5, [{ hash: 'B' }, { hash: 'C' }], new Date(fresh.now - HOUR).toISOString()))
    for (const [seeders, extra] of [[900, [{ hash: 'n' }]], [800, []]]) {
      fresh.now += HOUR
      fresh.store.keepBuilt(7, 1, shared(seeders, extra))
      assert.equal(seedersOf(), seeders)
    }
    fresh.store.keepNewer(7, 1, shared(7, [], new Date(fresh.now - HOUR / 2).toISOString()))
    assert.equal(seedersOf(), 800, 'what was found here half an hour later')
    fresh.now += HOUR
    fresh.store.keepNewer(7, 1, shared(9, [], new Date(fresh.now).toISOString()))
    assert.equal(seedersOf(), 9)
    // The same list again is not new: not to this device, nor to one that asks for what has changed.
    const again = make()
    const same = () => of('ABC', new Date(o.now - 900 * HOUR).toISOString())
    const timeOf = () => fs.statSync(path.join(again.dir, 'anilist', '7', '1.rank.json.gz')).mtimeMs
    again.store.keepNewer(7, 1, same())
    const file = path.join(again.dir, 'anilist', '7', '1.rank.json.gz')
    fs.utimesSync(file, new Date(again.now), new Date(again.now))
    const before = timeOf()
    for (let day = 0; day < 9; day++) {
      again.now += 24 * HOUR
      assert.equal(again.store.keepNewer(7, 1, same()).kept, true)
      assert.equal(timeOf(), before)
    }
    again.store.keepBuilt(7, 1, of('n'))
    assert.equal(hashesIn(again.store.read(7, 1).json).join(''), 'nABC', 'but the server has said so till now')
    // A server that dates nothing is heard again after an outage.
    const without = make()
    without.store.keepNewer(7, 1, of('AB'))
    without.now += HOUR
    without.store.keepBuilt(7, 1, of('Ax'))
    without.now += HOUR
    without.store.keepNewer(7, 1, of('ABCD'))
    assert.equal(hashesIn(without.store.read(7, 1).json).sort().join(''), 'ABCDx')
    without.now += 24 * HOUR
    without.store.keepNewer(7, 1, of('CD'))
    assert.equal(hashesIn(without.store.read(7, 1).json).sort().join(''), 'ACDx')
    // Nothing new: nothing is written, but it was looked for.
    const { builtAt } = o.store.read(7, 1)
    o.now += HOUR
    o.store.keepBuilt(7, 1, of('B'))
    assert.deepEqual([o.store.read(7, 1).builtAt, o.store.sinceLookedFor(7, 1)], [builtAt, 0])
  }
  const readOwn = (o, ep, resolution) => {
    const wanted = resolutionOf(resolution)
    try { return zlib.gunzipSync(fs.readFileSync(path.join(o.dir, 'anilist', '7', `${ep}.rank.${wanted === '1080' ? '' : `${wanted}.`}json.gz`))).toString() } catch { return '' }
  }
  { // whatever comes in whatever order: nothing twice, and nothing lost of what the server found last or this device since it knows the server's
    const HOUR = 60 * MINUTE
    let seed = 9
    const random = (below) => (seed = (seed * 48271) % 2147483647) % below
    const o = make()
    o.now -= 20 * 24 * HOUR
    for (let ep = 1; ep <= 400; ep++) {
      const resolution = ['', '1080', '720', ANY][ep % 4]
      const steps = []
      let here = new Set()
      let server = null
      for (let step = 0; step < 6; step++) {
        o.now += (1 + random(20)) * HOUR
        const hashes = [...new Set(Array.from({ length: random(6) }, () => 'abcdefgh'[random(8)]))]
        const found = (builtAt) => ({ builtAt, sections: { recommended: hashes.map((hash) => ({ hash })), raw: [] } })
        const before = hashesIn(readOwn(o, ep, resolution))
        if (hashes.length && random(5) === 0) {
          // Some of a search that was lost: all of it is there, nothing goes, and it stays till the server or this device says more.
          o.store.addPart(7, ep, found(), { resolution })
          const after = hashesIn(readOwn(o, ep, resolution))
          steps.push(`part ${hashes.join('')}`)
          for (const hash of [...before, ...hashes]) assert.ok(after.includes(hash), `${hash} of ${steps.join(', ')} is not in ${after.join('')}`)
        } else if (random(2)) {
          o.store.keepBuilt(7, ep, found(), { resolution })
          if (!server && hashes.length) here = new Set()
          for (const hash of hashes) here.add(hash)
          steps.push(`here ${hashes.join('')}`)
        } else if (hashes.length) {
          const built = o.now - random(random(3) ? 12 : 1100) * HOUR - random(3000) * 1000
          o.store.keepNewer(7, ep, found(new Date(built).toISOString()), { resolution })
          if (!server || built > server.built) server = { built, hashes }
          steps.push(`server ${hashes.join('')} ${Math.round((o.now - built) / MINUTE)} min ago`)
        }
        // A longer usual list can stand in for this one meanwhile.
        if (ep % 3 === 0) o.store.write(7, ep, { sections: { recommended: Array.from({ length: 9 }, (_, i) => ({ hash: `usual ${i}` })) } }, { resolution: ep % 4 > 1 ? '' : '480' })
        o.store.forget()
        const saved = hashesIn(readOwn(o, ep, resolution))
        assert.equal(new Set(saved).size, saved.length, steps.join(', '))
        if (server) for (const hash of [...server.hashes, ...here]) assert.ok(saved.includes(hash), `${hash} of ${steps.join(', ')} is not in ${saved.join('')}`)
      }
      o.now -= 6 * 11 * HOUR
    }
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
  { // a clock that is behind the server's: the same list is still the same, and a later one is still later
    const o = make()
    const at = (minutes) => new Date(o.now + minutes * MINUTE).toISOString()
    const first = list('first', 2, at(10))
    assert.deepEqual([1, 2, 3].map(() => { o.now += 1000; return !!o.store.keepNewer(7, 1, first).kept }), [false, true, true])
    o.now += MINUTE
    assert.equal(titleOf(o.store.keepNewer(7, 1, list('later', 2, at(10)))), 'later 0')
    // One the server dated years ahead does not stay for years once its clock is right.
    o.store.keepNewer(7, 2, list('from 2099', 2, '2099-01-01T00:00:00.000Z'))
    o.now += MINUTE
    assert.equal(titleOf(o.store.keepNewer(7, 2, list('right', 2, at(0)))), 'right 0')
  }
  { // some of a search from another server than the list that is here
    const o = make()
    let since = 0
    const store = createListStore({ dataDir: o.dir, seedStore: { ready: false }, nowFn: () => o.now, getTrackers: () => [], log: () => {}, getServerSince: () => since })
    const at = (ms) => new Date(o.now + ms).toISOString()
    store.keepNewer(7, 1, list('A', 3, at(-MINUTE)))
    o.now += MINUTE
    since = o.now
    const part = { ...list('B', 5), sections: { recommended: [{ hash: 'new' }], raw: [] } }
    assert.deepEqual([JSON.parse(store.addPart(7, 1, part).json).sections.recommended.length, store.read(7, 1).isPart], [4, true])
    assert.equal(titleOf(store.keepNewer(7, 1, list('B', 2, at(-9 * 24 * 60 * MINUTE)))), 'B 0', 'and any whole list of that one is better')
    assert.equal(store.keepNewer(7, 1, list('B, before', 9, at(-10 * 24 * 60 * MINUTE))).kept, true, 'of the same one the later stays')
  }
  { // a release one has only among all of them is shown when the other shows it
    const o = make()
    const of = (shown, all) => ({ builtAt: new Date(o.now).toISOString(), sections: { recommended: [...shown].map((hash) => ({ hash })), raw: [...all].map((hash) => ({ hash })) } })
    o.store.keepNewer(7, 1, of('ab', 'abc'))
    o.now += MINUTE
    const { sections } = JSON.parse(o.store.keepBuilt(7, 1, of('ac', 'abcd')).json)
    assert.deepEqual([sections.recommended, sections.raw].map((some) => some.map((one) => one.hash).sort().join('')), ['abc', 'abcd'])
  }
  { // of a release this device did not find itself, what the server says now counts, dated or not; of one it did, what it found later
    const o = make()
    const of = (releases, builtAt) => ({ builtAt, sections: { recommended: Object.entries(releases).map(([hash, seeders]) => ({ hash, seeders })), raw: [] } })
    const at = (days) => new Date(o.now + days * 24 * 60 * MINUTE).toISOString()
    const seedersOf = (entry) => Object.fromEntries(JSON.parse(entry.json).sections.recommended.map((one) => [one.hash, one.seeders]))
    for (const [ep, builtAt] of [[1, undefined], [2, at(1.5)]]) {
      const from = o.now
      o.store.keepNewer(7, ep, of({ a: 10 }, at(0)))
      o.now += 2 * 24 * 60 * MINUTE
      o.store.keepBuilt(7, ep, of({ b: 5 }))
      o.now += 24 * 60 * MINUTE
      assert.deepEqual(seedersOf(o.store.keepNewer(7, ep, of({ a: 99, b: 7 }, builtAt))), { a: 99, b: 5 }, String(builtAt))
      o.now = from
    }
  }
  { // a list without a date does not become one with a date by standing beside what was found here
    for (const order of [['here', 'undated'], ['undated', 'here']]) {
      const o = make()
      const at = (minutes) => new Date(o.now + minutes * MINUTE).toISOString()
      for (const what of order) { if (what === 'here') o.store.keepBuilt(7, 1, list('here', 3)); else o.store.keepNewer(7, 1, list('undated', 2)); o.now += 5 * MINUTE }
      const late = { builtAt: at(-20), sections: { recommended: Array.from({ length: 10 }, (_, i) => ({ hash: `late ${i}` })), raw: [] } }
      const { kept, json } = o.store.keepNewer(7, 1, late)
      assert.ok(!kept && late.sections.recommended.every((one) => hashesIn(json).includes(one.hash)), order.join())
    }
  }
  { // an earlier and shorter one with a date does not take the place of one without, whatever was found here in between
    const shape = (names, raw, builtAt) => ({ builtAt, sections: { recommended: [...names].map((hash) => ({ hash })), raw: [...raw].map((hash) => ({ hash })) } })
    for (const [server, here, older] of [[['ABC', 'ABCXYZ'], ['n', 'n1234'], 'A'], [['ABCDE', ''], ['ABn', ''], 'ABC'], [['ABC', 'ABC'], null, 'A'], [['ABC', 'ABC'], ['A', 'A'], 'A']]) {
      const o = make()
      o.store.keepNewer(7, 1, shape(...server))
      o.now += 60 * MINUTE
      if (here) o.store.keepBuilt(7, 1, shape(...here))
      const { kept, json } = o.store.keepNewer(7, 1, shape(older, older, new Date(o.now - 300 * MINUTE).toISOString()))
      assert.ok(kept && [...server[0]].every((hash) => JSON.parse(json).sections.recommended.some((one) => one.hash === hash)), older)
    }
  }
  { // with a clock that is behind, an earlier list of the server is still the earlier one
    const o = make()
    const at = (minutes) => new Date(o.now + minutes * MINUTE).toISOString()
    const [later, earlier] = [list('later', 2, at(60)), list('earlier', 1, at(30))]
    o.store.keepNewer(7, 1, later)
    o.now += 5 * MINUTE
    assert.deepEqual([o.store.keepNewer(7, 1, earlier).kept, titleOf(o.store.read(7, 1))], [true, 'later 0'])
  }
  { // a date that is none is not written down as one
    const o = make()
    o.store.keepBuilt(7, 1, list('here', 2))
    for (const builtAt of ['not a date', undefined]) assert.ok(Date.parse(JSON.parse(o.store.keepNewer(7, 1, list('theirs', 1, builtAt)).json).serverBuiltAt) >= 0)
  }
  { // that the server still has a list is noted, but no news
    const o = make()
    const same = list('same', 2, new Date(o.now).toISOString())
    for (let day = 0; day < 4; day++) { o.store.keepNewer(7, 1, same); o.now += 25 * 60 * MINUTE }
    assert.deepEqual([o.store.recentEvents.length, o.store.stats.builtCount], [1, 1])
    o.store.keepNewer(7, 1, list('later', 3, new Date(o.now).toISOString()))
    o.store.keepBuilt(7, 1, list('here', 2))
    assert.deepEqual([o.store.recentEvents.length, o.store.stats.builtCount], [2, 2], 'nor that this device found some of the same')
  }
  { // room is made on the disk
    const DAY = 24 * 60 * MINUTE
    const snapshot = { at: 0, has: [] }
    const dir = path.join(tmp, 'room')
    const store = createListStore({ dataDir: dir, seedStore: { ready: true, has: (id, ep) => snapshot.has.includes(`${id}:${ep}`), get meta () { return { generatedAt: new Date(snapshot.at).toISOString() } }, getRankPayload: () => null }, nowFn: () => Date.now(), getTrackers: () => [], log: () => {}, diskMb: 0.000001 })
    const fileOf = (id, ep, res = '') => path.join(dir, 'anilist', String(id), `${ep}.rank.${res}json.gz`)
    const save = (id, ep, days, resolution = '') => {
      store.write(id, ep, list('x'), { resolution })
      const at = new Date(Date.now() - days * DAY)
      fs.utimesSync(fileOf(id, ep, resolution && `${resolution}.`), at, at)
    }
    const left = () => fs.readdirSync(path.join(dir, 'anilist')).flatMap((id) => fs.readdirSync(path.join(dir, 'anilist', id)).map((name) => `${id}/${name.replace(/rank\.|json\.gz/g, '')}`)).sort()
    const trim = (o = {}) => store.trim({ isNeeded: (id) => id === 1, neededForMs: 180 * DAY, ...o })
    save(1, 1, 400) // asked for
    save(2, 1, 400)
    save(2, 2, 5) // new
    save(3, 1, 100)
    save(3, 1, 100, '720') // only a viewer asks for one of these
    save(4, 1, 100) // the snapshot has something older, and nothing would look for a newer one
    save(5, 1, 100) // the snapshot has something later
    snapshot.has = ['4:1']
    snapshot.at = Date.now() - 200 * DAY
    fs.writeFileSync(`${fileOf(2, 9)}.tmp.123`, 'x')
    fs.utimesSync(`${fileOf(2, 9)}.tmp.123`, 1, 1)
    assert.ok(store.read(2, 1))
    assert.equal(await trim({ isOver: () => true }), 0)
    assert.equal(await trim(), 2)
    assert.deepEqual(left(), ['1/1.', '2/2.', '3/1.', '3/1.720.', '4/1.'])
    assert.deepEqual([store.read(2, 1), store.stats.cachedFiles, fs.existsSync(path.join(dir, 'anilist', '5'))], [null, 5, false])
    assert.equal(await trim({ hasServer: true }), 1, 'a private server answers before the snapshot')
    assert.deepEqual(left(), ['1/1.', '2/2.', '3/1.', '3/1.720.'])

    // Only as many as there is no room for, the oldest first; one that is saved again meanwhile is another one.
    const roomy = createListStore({ dataDir: path.join(tmp, 'roomy'), seedStore: { ready: false }, nowFn: () => Date.now(), getTrackers: () => [], log: () => {}, diskMb: 0.0015 })
    const noise = () => ({ sections: { recommended: Array.from({ length: 10 }, () => ({ hash: crypto.randomBytes(20).toString('hex') })) } })
    for (let ep = 1; ep <= 5; ep++) {
      roomy.write(9, ep, noise())
      const at = new Date(Date.now() - (100 - ep) * DAY)
      fs.utimesSync(path.join(tmp, 'roomy', 'anilist', '9', `${ep}.rank.json.gz`), at, at)
    }
    const room = () => roomy.trim({ isNeeded: () => false, neededForMs: 1 })
    const removed = await room()
    assert.ok(removed > 0 && removed < 5)
    assert.deepEqual([1, 2, 3, 4, 5].filter((ep) => roomy.read(9, ep)), [1, 2, 3, 4, 5].slice(removed))
    assert.equal(await room(), 0)
  }
  { // thousands of releases on both sides
    const o = make()
    const many = (from) => ({ sections: { recommended: [{ hash: 'first' }], raw: Array.from({ length: 20_000 }, (_, i) => ({ hash: String(from + i) })) } })
    o.store.write(7, 1, many(0), { fromUpstream: true })
    const { user } = process.cpuUsage()
    const { raw } = JSON.parse(o.store.keepBuilt(7, 1, many(10_000)).json).sections
    assert.ok(process.cpuUsage().user - user < 4_000_000, 'each is found without going through the others')
    assert.deepEqual([raw.length, new Set(raw.map((one) => one.hash)).size], [30_000, 30_000])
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
