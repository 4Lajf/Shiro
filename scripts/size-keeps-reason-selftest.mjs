// Benchmark profile v85 (`sizeSetAsideMark`; owner 2026-10-31, MUST: size is never a refusal, and no failure page labels it one). Under
// `sizeOrdersOnly` an attempt measured above the size setting keeps its own decision and reason (`delivery_unproven`,
// `availability_unproven`, `delivery_unavailable`); one that passed every check reads `unproven` / `size_set_aside`; a separate
// `sizeSetAside` mark carries what `over_size_band` used to. The final run's 140 walks ending at delivery_attempt_limit held 376
// attempts recorded `rejected / over_size_band` whose files never proved the episode. The walk decides exactly as before: only labels move.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/size-keeps-reason-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { applySelectedFilesSize, selectVerifiedRelease, SIZE_SET_ASIDE_REASON } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { possiblyInaccurateFromWalk, attemptOversized } from '../common/modules/seasonal/grab/possiblyInaccurate.js'

globalThis.fetch = async () => { throw new Error('Offline fixture') }

// --- The shared rule.
const over = { status: 'over_band', pending: false, bytesPerEpisode: 9e9 }
const unmeasured = { status: 'unmeasured', pending: true }
const inBand = { status: 'in_band', pending: false }
assert.equal(SIZE_SET_ASIDE_REASON, 'size_set_aside')
// Before v85 (every recorded profile): above the band reads `over_size_band`, so their runs still replay.
assert.deepEqual(applySelectedFilesSize('unproven', 'delivery_unproven', over, false), { decision: 'rejected', reason: 'over_size_band', sizeRefused: true })
assert.deepEqual(applySelectedFilesSize('accepted', 'verified_delivery', over, false), { decision: 'rejected', reason: 'over_size_band', sizeRefused: true })
// v85: the attempt's own outcome stands; the mark says it was set aside for its size.
for (const [decision, reason] of [['unproven', 'delivery_unproven'], ['unproven', 'availability_unproven'], ['unproven', 'delivery_unavailable']]) {
  assert.deepEqual(applySelectedFilesSize(decision, reason, over, false, true), { decision, reason, sizeRefused: true }, reason)
}
assert.deepEqual(applySelectedFilesSize('accepted', 'verified_delivery', over, false, true), { decision: 'unproven', reason: 'size_set_aside', sizeRefused: true })
// A stronger refusal still stands, a selection nobody measured is no size verdict under `sizeOrdersOnly`, and in band is untouched.
assert.deepEqual(applySelectedFilesSize('rejected', 'dead_swarm', over, false, true), { decision: 'rejected', reason: 'dead_swarm', sizeRefused: false })
assert.deepEqual(applySelectedFilesSize('unproven', 'delivery_unproven', unmeasured, false, true), { decision: 'unproven', reason: 'delivery_unproven', sizeRefused: false })
assert.deepEqual(applySelectedFilesSize('accepted', 'verified_delivery', inBand, false, true), { decision: 'accepted', reason: 'verified_delivery', sizeRefused: false })

// --- The walk: identical decisions with and without the mark; only the attempt labels differ.
const GiB = 1024 ** 3
const hashOf = (/** @type {number} */ n) => n.toString(16).padStart(40, '0')
const rel = (/** @type {number} */ n, { seeders = 5, bytes = GiB, verdict = 'verified', group = 'Grp' } = {}) =>
  ({ title: `[${group}] Show - 01 (${n})`, infoHash: hashOf(n), seeders, bytes: Math.round(bytes), trusted: false, kind: 'torrent', host: 'other',
    parsed: { releaseGroup: group }, fixtureVerdict: verdict })
const inspection = (/** @type {any} */ row) => row.fixtureVerdict === 'unavailable'
  ? { verification: { verdict: 'unavailable' }, fetchReason: 'metadata_timeout' }
  : { manifest: { infoHash: row.infoHash, files: [{ path: `Show - 01 (${row.infoHash.slice(-2)}).mkv`, length: row.bytes }] },
      deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: row.fixtureVerdict } }
const band = { ceiling: 'standard', units: 'megabytes', episodeMinutes: 24, pending: false }
const picker = async (/** @type {any[]} */ pool, _t, _s, /** @type {any} */ ledger) => {
  const over = new Set(ledger?.selectedFilesOverBand || [])
  const next = pool.find(row => !over.has(row.infoHash))
  if (next) return { ok: true, item: next, parsed: next.parsed, pick: { selectedFilesSize: { ...band } } }
  const back = pool.find(row => (ledger?.selectedFilesVerified || []).includes(row.infoHash))
  return back ? { ok: true, item: back, parsed: back.parsed, pick: { sizeFallback: { ceiling: 'standard' } } } : { ok: false, reason: 'no_acceptable_release' }
}
const ORDER = { oversizeWalkProof: true, sizeOrdersOnly: true, holdEveryWeaker: true, uncountedStands: true, healthOverSize: true }
const MARK = { ...ORDER, sizeSetAsideMark: true }
const walk = (/** @type {any[]} */ items, ledger) => selectVerifiedRelease({ items: items.map(row => ({ ...row })), target: {}, settings: { autoGrabSize: 'standard' },
  ledger, picker, inspectCandidate: async row => inspection(row) })
const outcome = (/** @type {any} */ w) => [w.ok, w.reason, w.continuationReason, w.result?.item?.infoHash ?? null, w.finalAttemptIndex, w.attempts.map(a => a.result.item.infoHash)]
const labels = (/** @type {any} */ w) => w.attempts.map(a => [a.decision, a.reason, a.sizeSetAside === true])
const cases = {
  // A big pack whose files do not prove the episode, then an in-band release that does.
  unproven: [rel(1, { bytes: 11 * GiB, verdict: 'ambiguous' }), rel(2, { bytes: 1.2 * GiB })],
  // A proven big release set aside, a weaker in-band one delivered (comparable health: size orders).
  proven: [rel(1, { seeders: 6, bytes: 11 * GiB }), rel(2, { seeders: 5, bytes: 1.2 * GiB })],
  // Oh! Edo Rocket: the proven set-aside release clearly outranks the in-band one and is delivered instead.
  outranks: [rel(1, { seeders: 5, bytes: 11 * GiB }), rel(2, { seeders: 1, bytes: 1.2 * GiB })],
  // Only big releases: the proven one is delivered at the end of the walk, by the oversized tier.
  onlyBig: [rel(1, { bytes: 11 * GiB, verdict: 'ambiguous' }), rel(2, { bytes: 9 * GiB })]
}
const expected = {
  unproven: [['unproven', 'delivery_unproven', true], ['accepted', 'verified_delivery', false]],
  proven: [['unproven', 'size_set_aside', true], ['accepted', 'verified_delivery', false]],
  outranks: [['unproven', 'size_set_aside', true], ['unproven', 'stronger_set_aside', false]]
}
for (const [name, items] of Object.entries(cases)) {
  const before = await walk(items, ORDER)
  const after = await walk(items, MARK)
  assert.deepEqual(outcome(after), outcome(before), `${name}: the walk decides as before`)
  assert.ok(labels(before).every(([, , mark]) => !mark), `${name}: no mark without the flag`)
  assert.ok(labels(after).every(([decision, reason]) => decision !== 'rejected' || reason !== 'over_size_band'), `${name}: no size refusal recorded`)
  if (expected[name]) assert.deepEqual(labels(after), expected[name], name)
  // Each attempt the old walk recorded `over_size_band` now carries the mark, and only those.
  assert.deepEqual(before.attempts.map(a => a.reason === 'over_size_band'), after.attempts.map(a => a.sizeSetAside === true), `${name}: mark = old label`)
}
assert.equal(labels(await walk(cases.unproven, ORDER))[0][1], 'over_size_band', 'control: the old label')

// A transient failure on a big release: no weaker one is held for it, with or without the mark (it set nothing pending before v85).
{
  const flaky = rel(1, { bytes: 11 * GiB, verdict: 'unavailable' })
  const fit = rel(2, { bytes: 1.2 * GiB })
  const before = await walk([flaky, fit], ORDER)
  const after = await walk([flaky, fit], MARK)
  assert.deepEqual(outcome(after), outcome(before))
}

// --- The possibly-inaccurate record reads the mark: an unproven big pack is `oversized_unproven`, as `over_size_band` read before.
{
  const after = await walk(cases.unproven, MARK)
  const failed = { ...after, ok: false, result: null }
  const records = possiblyInaccurateFromWalk(failed, '2026-11-02T00:00:00.000Z')
  assert.equal(records.find(r => r.infoHash === hashOf(1))?.reason, 'oversized_unproven')
  const before = possiblyInaccurateFromWalk({ ...(await walk(cases.unproven, ORDER)), ok: false, result: null }, '2026-11-02T00:00:00.000Z')
  assert.equal(before.find(r => r.infoHash === hashOf(1))?.reason, 'oversized_unproven')
  assert.equal(attemptOversized({ sizeSetAside: true }, null), true)
  assert.equal(attemptOversized({}, { sizeFallback: {} }), true)
  assert.equal(attemptOversized({}, {}), false)
}

// --- Wiring: the app's and the benchmark's walk ledgers carry the flag once; the report replays it under v85 and v86 only.
{
  const read = (/** @type {string} */ file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  assert.equal(read('common/modules/seasonal/grab/client.js').match(/sizeSetAsideMark: true/g)?.length, 1)
  const audit = read('.local/scripts/library-search-audit.mjs')
  assert.equal(audit.match(/sizeSetAsideMark: true/g)?.length, 1)
  assert.ok(audit.includes("const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v98'"))
  assert.ok(audit.includes('...(attempt.sizeSetAside ? { sizeSetAside: true } : {})'))
  const report = read('scripts/seasonal-benchmark-report.mjs')
  const profiles = [...report.matchAll(/^ {2}(all_content_verified_selection_v\d+): \{([^}]*)\}/gms)]
  assert.deepEqual(profiles.filter(([, , body]) => body.includes('sizeSetAsideMark: true')).map(([, name]) => name), ['all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v87', 'all_content_verified_selection_v89', 'all_content_verified_selection_v90', 'all_content_verified_selection_v91', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98', 'all_content_verified_selection_v92'])
  assert.ok(report.includes("return ['delivery_size_set_aside_mismatch']"))
  assert.ok(read('scripts/benchmark-verdict.mjs').includes('oversized: attemptOversized(attempt, attempt?.pick)'))
  assert.ok(read('scripts/strict-usenet-fallback.mjs').includes('...(attempt.sizeSetAside ? { sizeSetAside: true } : {})'))
}
console.log('size-keeps-reason selftest: ok')
