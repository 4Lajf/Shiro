// What counts as trusted, per level (listedTrust.js). Four kinds of release, both levels (owner 2026-11-02: "For things that are
// only on animetosho they should be level 2 trusted since they are on animetosho"):
//   A  Nyaa marks it trusted                                    -> trusted at level 1 and 2
//   B  Anime Tosho lists it and names its Nyaa listing          -> level 2, once Nyaa still has it and its files are safe
//   C  Anime Tosho lists it, no Nyaa listing (Anime Tosho only) -> level 2, once Anime Tosho's record names another tracker and
//                                                                  its files are safe; a record naming a Nyaa listing is checked
//                                                                  against Nyaa, and no record or no answer is not trusted
//   D  Nyaa, not trusted, Anime Tosho does not list it          -> untrusted at both levels
// Each is asked through the gate (acceptCandidate, 'never' and 'last' policies), the ordering flag (mayBeTrusted), the manual
// search's rule (listingTrusted) and the delivery walk (selectVerifiedRelease).
import assert from 'node:assert/strict'
import { listingStands, listingTrusted, mayBeTrusted, setTrustLevel, currentTrustLevel } from '../common/modules/seasonal/grab/listedTrust.js'
import { acceptCandidate } from '../common/modules/seasonal/grab/filters.js'
import { selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { createNyaaExistenceChecker } from '../common/modules/seasonal/grab/nyaaExistence.js'

let passed = 0
const ok = async (name, fn) => {
  try {
    await fn()
    passed++
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`not ok - ${name}`)
    throw error
  } finally {
    setTrustLevel('verified')
  }
}

const hash = (c) => c.repeat(40)
const A = { title: '[Grp] Example - 01 [1080p]', seeders: 10, kind: 'torrent', host: 'nyaa', trusted: true, infoHash: hash('a'),
  guid: 'https://nyaa.si/view/101', link: 'https://nyaa.si/download/101.torrent' }
const B = { title: '[Grp] Example - 01 [1080p]', seeders: 10, kind: 'torrent', host: 'animetosho', trusted: false, animetoshoListed: true,
  infoHash: hash('b'), guid: 'at-102', link: `magnet:?xt=urn:btih:${hash('b')}`, nyaaUrl: 'https://nyaa.si/view/102' }
const C = { title: '[Grp] Example - 01 [1080p]', seeders: 10, kind: 'torrent', host: 'animetosho', trusted: false, animetoshoListed: true,
  infoHash: hash('c'), guid: 'at-103', link: `magnet:?xt=urn:btih:${hash('c')}` }
const D = { title: '[Grp] Example - 01 [1080p]', seeders: 10, kind: 'torrent', host: 'nyaa', trusted: false, infoHash: hash('d'),
  guid: 'https://nyaa.si/view/104', link: 'https://nyaa.si/download/104.torrent' }

const target = { anilistId: 4242, airing: true, nextEpisode: 1, format: 'TV', title: 'Example', titles: ['Example'] }
const never = { allowUntrustedDownloads: false, untrustedDownloads: 'never', allowRemake: true }
const last = { allowUntrustedDownloads: false, allowRemake: true }
const gate = (item, settings) => acceptCandidate(item, { episodeNumber: 1 }, target, settings, { episodeResolved: true })

const SAFE = ['Example - 01.mkv']
const files = (paths, safety = 'accepted') => ({ manifest: { files: paths.map(path => ({ path })) }, deliverySelectedFileIndexes: [0],
  deliveryWholePackFallback: false, verification: { verdict: 'verified', torrentSafety: { verdict: safety, dangerousFiles: [] } } })

/** Nyaa answers by view id; Anime Tosho answers each hash with its record (`toshoByHash`'s JSON), or as `records` says. */
const checker = ({ nyaa = {}, records = {} } = {}) => createNyaaExistenceChecker({
  request: async (url) => {
    const status = nyaa[url.split('/').pop()]
    if (status instanceof Error) throw status
    return { status: status ?? 200 }
  },
  lookupByHash: async (url) => {
    const h = url.split('hash=').pop()
    const answer = records[h]
    if (answer instanceof Error) throw answer
    if (answer === 404) return { status: 404 }
    return { status: 200, json: JSON.stringify(answer ?? { id: 9, info_hash: h, source: 'tokyotosho', nyaa_id: null }) }
  }
})
const walk = async (item, { settings = never, confirmExists = checker(), paths = SAFE, safety } = {}) => {
  let inspected = 0
  const result = await selectVerifiedRelease({ items: [item], target, settings, confirmExists,
    picker: async (pool) => pool.length ? { ok: true, item: pool[0] } : { ok: false, reason: 'no_result' },
    inspectCandidate: async () => { inspected++; return files(paths, safety) } })
  return { ok: result.ok, reason: result.reason, attempts: result.attempts.map(a => a.reason), inspected }
}

await ok('the level defaults to 2 and reads back what was set', async () => {
  assert.equal(currentTrustLevel(), 'verified')
  setTrustLevel('nyaa')
  assert.equal(currentTrustLevel(), 'nyaa')
  setTrustLevel('anything else')
  assert.equal(currentTrustLevel(), 'verified')
})

await ok('A, Nyaa-trusted: trusted at both levels, delivered without a listing check', async () => {
  for (const level of ['nyaa', 'verified']) {
    setTrustLevel(level)
    assert.equal(mayBeTrusted(A), true, level)
    assert.deepEqual(gate(A, never), { ok: true }, level)
    assert.deepEqual(await walk(A), { ok: true, reason: 'verified_delivery', attempts: ['verified_delivery'], inspected: 1 }, level)
  }
})

await ok('B, on Anime Tosho with its Nyaa listing: trusted at level 2 once Nyaa still has it and its files are safe', async () => {
  setTrustLevel('verified')
  assert.equal(mayBeTrusted(B), true)
  assert.deepEqual(gate(B, never), { ok: true })
  assert.equal(listingTrusted(B, { verdict: 'exists' }, SAFE), true)
  assert.deepEqual(await walk(B), { ok: true, reason: 'verified_delivery', attempts: ['verified_delivery'], inspected: 1 })
  // Nyaa deleted it, or cannot answer: never trusted (the malware guard), never inspected.
  assert.deepEqual(await walk(B, { confirmExists: checker({ nyaa: { 102: 404 } }) }),
    { ok: false, reason: 'candidate_pool_exhausted', attempts: ['deleted_on_nyaa'], inspected: 0 })
  assert.deepEqual(await walk(B, { confirmExists: checker({ nyaa: { 102: new Error('timeout') } }) }),
    { ok: false, reason: 'existence_unconfirmed', attempts: ['existence_unconfirmed'], inspected: 0 })
  // A dangerous file blocks it.
  assert.equal(listingTrusted(B, { verdict: 'exists' }, [...SAFE, 'setup.exe']), false)
  assert.equal((await walk(B, { paths: [...SAFE, 'setup.exe'], safety: 'rejected' })).attempts[0], 'unsafe_torrent')
  // Its Nyaa listing is never bypassed by an Anime Tosho record: a receipt saying "never on Nyaa" does not stand for it.
  assert.equal(listingStands(B, { verdict: 'unlisted', lookup: 'unlisted' }), false)
})

await ok('B at level 1: not trusted', async () => {
  setTrustLevel('nyaa')
  assert.equal(mayBeTrusted(B), false)
  assert.deepEqual(gate(B, never), { ok: false, reason: 'not_trusted' })
  assert.deepEqual(gate(B, last), { ok: true, untrustedLast: true })
  assert.equal(listingTrusted(B, { verdict: 'exists' }, SAFE), false)
  assert.equal(listingTrusted(B, { verdict: 'exists' }, SAFE, 'verified'), true, 'the level can be asked directly')
})

await ok('C, Anime Tosho only: trusted at level 2 when its record names another tracker and its files are safe', async () => {
  setTrustLevel('verified')
  assert.equal(mayBeTrusted(C), true)
  assert.deepEqual(gate(C, never), { ok: true })
  for (const source of ['tokyotosho', 'anidex', 'nekobt']) {
    const confirmExists = checker({ records: { [hash('c')]: { id: 9, info_hash: hash('c'), source, nyaa_id: null } } })
    const receipt = await confirmExists(C)
    assert.equal(receipt.verdict, 'unlisted', source)
    assert.equal(listingTrusted(C, receipt, SAFE), true, source)
    assert.deepEqual(await walk(C, { confirmExists }), { ok: true, reason: 'verified_delivery', attempts: ['verified_delivery'], inspected: 1 }, source)
  }
  // A dangerous file blocks it, as for any listing.
  assert.equal(listingTrusted(C, { verdict: 'unlisted', lookup: 'unlisted' }, [...SAFE, 'setup.exe']), false)
  assert.equal(listingTrusted(C, { verdict: 'unlisted', lookup: 'unlisted' }, []), false, 'an unknown file list is not trusted')
  assert.equal((await walk(C, { paths: [...SAFE, 'setup.exe'], safety: 'rejected' })).attempts[0], 'unsafe_torrent')
})

await ok('C whose record names a Nyaa listing: Nyaa decides, a deleted one stays untrusted', async () => {
  setTrustLevel('verified')
  const onNyaa = { records: { [hash('c')]: { id: 9, info_hash: hash('c'), source: 'nyaa', nyaa_id: 777 } } }
  assert.deepEqual(await walk(C, { confirmExists: checker(onNyaa) }),
    { ok: true, reason: 'verified_delivery', attempts: ['verified_delivery'], inspected: 1 })
  assert.deepEqual(await walk(C, { confirmExists: checker({ ...onNyaa, nyaa: { 777: 410 } }) }),
    { ok: false, reason: 'candidate_pool_exhausted', attempts: ['deleted_on_nyaa'], inspected: 0 })
})

await ok('C with no record or no answer from Anime Tosho: not trusted (fail closed)', async () => {
  setTrustLevel('verified')
  // A hash Anime Tosho itself listed but has no record of is no answer.
  const noRecord = checker({ records: { [hash('c')]: {} } })
  const receipt = await noRecord(C)
  assert.equal(receipt.lookup, 'not_indexed')
  assert.equal(receipt.verdict, 'unknown')
  assert.equal(listingTrusted(C, receipt, SAFE), false)
  assert.deepEqual(await walk(C, { confirmExists: noRecord }),
    { ok: false, reason: 'existence_unconfirmed', attempts: ['existence_unconfirmed'], inspected: 0 })
  assert.deepEqual(await walk(C, { confirmExists: checker({ records: { [hash('c')]: new Error('timeout') } }) }),
    { ok: false, reason: 'existence_unconfirmed', attempts: ['existence_unconfirmed'], inspected: 0 })
  assert.deepEqual(await walk(C, { confirmExists: checker({ records: { [hash('c')]: 404 } }) }),
    { ok: false, reason: 'existence_unconfirmed', attempts: ['existence_unconfirmed'], inspected: 0 })
  // "Never on Nyaa" read from a missing record (a row Anime Tosho did not list) does not stand for a listing.
  assert.equal(listingStands(C, { verdict: 'unlisted', lookup: 'not_indexed' }), false)
  assert.equal(listingTrusted(C, null, SAFE), false)
  // No checker at all: nothing vouches for it, nothing is fetched.
  const unchecked = await selectVerifiedRelease({ items: [C], target, settings: never,
    picker: async (pool) => pool.length ? { ok: true, item: pool[0] } : { ok: false, reason: 'no_result' },
    inspectCandidate: async () => { throw new Error('inspected') } })
  assert.deepEqual(unchecked.attempts.map(a => [a.decision, a.reason]), [['rejected', 'not_trusted']])
})

await ok('C at level 1: not trusted, and the gate refuses it as before', async () => {
  setTrustLevel('nyaa')
  assert.equal(mayBeTrusted(C), false)
  assert.deepEqual(gate(C, never), { ok: false, reason: 'not_trusted' })
  assert.deepEqual(gate(C, last), { ok: true, untrustedLast: true })
  assert.equal(listingStands(C, { verdict: 'unlisted', lookup: 'unlisted' }), false)
  assert.equal(listingTrusted(C, { verdict: 'unlisted', lookup: 'unlisted' }, SAFE), false)
  // Taken last, it is still never delivered on its listing at level 1 (the listing is what level 1 does not count).
  const taken = await walk(C, { settings: last })
  assert.equal(taken.ok, false)
  assert.deepEqual(taken.attempts, ['not_trusted'])
  assert.equal(taken.inspected, 0)
})

await ok('D, Nyaa without trust or a listing: untrusted at both levels, taken last by default', async () => {
  for (const level of ['nyaa', 'verified']) {
    setTrustLevel(level)
    assert.equal(mayBeTrusted(D), false, level)
    assert.equal(listingTrusted(D, { verdict: 'exists' }, SAFE), false, level)
    assert.deepEqual(gate(D, never), { ok: false, reason: 'not_trusted' }, level)
    assert.deepEqual(gate(D, last), { ok: true, untrustedLast: true }, level)
    assert.equal((await walk(D, { settings: last })).ok, true, level)
  }
})

await ok('an NZB is never the listed torrent', async () => {
  for (const level of ['nyaa', 'verified']) {
    setTrustLevel(level)
    assert.equal(mayBeTrusted({ ...C, kind: 'nzb' }), false, level)
    assert.equal(listingTrusted({ ...C, kind: 'nzb' }, { verdict: 'unlisted', lookup: 'unlisted' }, SAFE), false, level)
  }
})

console.log(`trust-levels-selftest: ${passed} passed`)
