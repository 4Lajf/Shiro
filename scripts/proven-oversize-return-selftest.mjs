// verified-selection-v16: a release the walk set aside for size, whose files proved the target and whose swarm was measured live,
// is the walk's delivery when it would otherwise end without a counted one (benchmark profile v34, `oversizeProvenReturn`).
// The shapes come from the live run failonly-309abe55: 10805 / 20578 / 102508 spent the walk's 15 inspections before any re-pick
// returned to the proven big release; 21728 / 128369 / 98004 ended on a small release nobody counted seeders for.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { selectVerifiedRelease, setAsideDownloadBytes, provenSetAsideAttempt, MAX_DELIVERY_ATTEMPTS, VERIFIED_SELECTION_VERSION }
  from '../common/modules/seasonal/grab/verifiedSelection.js'

assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v21')
const GiB = 1024 ** 3
// An in-band pick measured by its selected files (pick.js `selectedFilesSize`): Standard is 1.5 GiB per 24 minutes.
const BAND = Object.freeze({ ceiling: 'standard', units: 'binary', episodeMinutes: 24, pending: false })
const hashOf = (/** @type {number} */ n) => n.toString(16).padStart(40, '0')
/** A release; `seeders` null is a swarm nobody counted, 0 a dead one. */
const release = (/** @type {number} */ n, { seeders = 5, bytes = GiB, title = `[Grp] Show - 01 (${n})` } = {}) =>
  ({ title, infoHash: hashOf(n), seeders, bytes: Math.round(bytes), kind: 'torrent', host: 'other' })
/** Its inspection: one episode file of `bytes` plus the verdict. */
const inspection = (/** @type {any} */ item, verdict = 'verified') => ({
  manifest: { infoHash: item.infoHash, files: [{ path: `Show - 01 (${item.infoHash.slice(-2)}).mkv`, length: item.bytes }] },
  deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict }
})
/**
 * The picker, scripted: the pool's rows in order, every pick in band (measured by its selected files), and a release the walk
 * refused for its size never returned to while `holdBand()` says an in-band release is still pending (a strict re-pick).
 * Once the scripted rows run out it refuses as the strict picker does.
 */
const scriptedPicker = (holdBand = () => false) => async (/** @type {any[]} */ pool, _target, _settings, /** @type {any} */ ledger) => {
  const over = new Set(ledger?.selectedFilesOverBand || [])
  const next = pool.find(item => !over.has(item.infoHash))
  if (next) return { ok: true, item: next, pick: { selectedFilesSize: { ...BAND } } }
  const verified = new Set(ledger?.selectedFilesVerified || [])
  const back = !holdBand() && ledger?.oversizeFallback !== false && pool.find(item => verified.has(item.infoHash))
  if (back) return { ok: true, item: back, pick: { sizeFallback: { ceiling: 'standard' } } }
  return { ok: false, reason: 'over_size_band' }
}
const walk = (/** @type {any[]} */ items, /** @type {Record<string, string>} */ verdicts = {}, {
  ledger = { oversizeProvenReturn: true }, picker = scriptedPicker(), confirmExists = null } = {}) => {
  let inspected = 0
  const run = selectVerifiedRelease({ items, target: {}, settings: {}, ledger, picker, ...(confirmExists ? { confirmExists } : {}),
    inspectCandidate: async item => { inspected++; return inspection(item, verdicts[item.infoHash] || 'verified') } })
  return run.then(result => ({ ...result, inspected }))
}

// --- The shared definitions.
assert.equal(setAsideDownloadBytes({ status: 'over_band', bytesPerEpisode: 3 * GiB }, [{ length: 40 * GiB }]), 3 * GiB,
  'a measured selection is what the episode downloads')
assert.equal(setAsideDownloadBytes({ status: 'unmeasured', pending: true }, [{ length: GiB }, { length: 2 * GiB }]), 3 * GiB,
  'an unmeasured pack-tier pick downloads the whole torrent')
assert.equal(setAsideDownloadBytes(null, [{ length: GiB }, { path: 'no length' }]), Infinity)
assert.equal(setAsideDownloadBytes(null, null), Infinity)
{
  const proven = new Map([['a', { index: 0, bytes: 5 }], ['b', { index: 2, bytes: 3 }], ['c', { index: 3, bytes: 3 }]])
  assert.equal(provenSetAsideAttempt(proven, ['a', 'x', 'b', 'c'])?.index, 2, 'the smallest, the earliest of a tie')
  assert.equal(provenSetAsideAttempt(proven, ['a', 'x', 'b', 'c', 'b'])?.index, 3, 'a release a later attempt took up again no longer stands')
  assert.equal(provenSetAsideAttempt(new Map(), ['a']), null)
}

// --- 10805 / 20578 / 102508: the attempt limit. The proven big pack is attempted first and set aside; the band then has
// fourteen in-band releases that read ambiguous, and the walk's last inspection comes before any re-pick returns to the pack.
{
  const big = release(1, { seeders: 1, bytes: 1.93 * GiB })
  const rest = Array.from({ length: MAX_DELIVERY_ATTEMPTS + 2 }, (_, i) => release(10 + i))
  const ambiguous = Object.fromEntries(rest.map(item => [item.infoHash, 'ambiguous']))
  const holdBand = () => true
  const off = await walk([big, ...rest], ambiguous, { ledger: {}, picker: scriptedPicker(holdBand) })
  assert.equal(off.ok, false, 'without the flag the walk ends at its limit (the live outcome)')
  assert.equal(off.reason, 'delivery_attempt_limit')
  const on = await walk([big, ...rest], ambiguous, { picker: scriptedPicker(holdBand) })
  assert.equal(on.ok, true)
  assert.equal(on.reason, 'verified_delivery')
  assert.equal(on.continuationReason, 'delivery_attempt_limit')
  assert.equal(on.finalAttemptIndex, 0)
  assert.equal(on.result.item.infoHash, big.infoHash)
  assert.equal(on.inspection, on.attempts[0].inspection, 'the inspection that refused it is the one delivered')
  assert.equal(on.inspected, MAX_DELIVERY_ATTEMPTS, 'no inspection beyond the budget')
  assert.equal(on.attempts.length, MAX_DELIVERY_ATTEMPTS)
  assert.deepEqual([on.attempts[0].reason, on.attempts[0].availability.status], ['over_size_band', 'measured_live'])
}

// --- 21728 / 128369 / 98004: the walk ends on a small release whose swarm nobody counted while a proven big one had seeders.
{
  const big = release(1, { seeders: 7, bytes: 40 * GiB })
  const small = release(2, { seeders: null, bytes: 0.4 * GiB })
  for (const order of [[big, small], [small, big]]) {
    const off = await walk(order, {}, { ledger: {} })
    assert.equal(off.ok, true)
    assert.equal(off.reason, 'verified_delivery_availability_unknown', 'without the flag the unknown-swarm release is delivered')
    assert.equal(off.result.item.infoHash, small.infoHash)
    const on = await walk(order, {})
    assert.equal(on.reason, 'verified_delivery')
    assert.equal(on.result.item.infoHash, big.infoHash, 'a proven big release with a live swarm beats unknown seeders')
    assert.equal(on.continuationReason, 'over_size_band')
    assert.equal(on.attempts[on.finalAttemptIndex].reason, 'over_size_band')
    assert.equal(on.inspected, 2)
  }
}

// --- The smallest proven release, whatever order the walk met them in.
{
  const huge = release(1, { bytes: 30 * GiB })
  const big = release(2, { bytes: 4 * GiB })
  const bigger = release(3, { bytes: 6 * GiB })
  const unread = release(4)
  const on = await walk([huge, big, bigger, unread], { [unread.infoHash]: 'ambiguous' }, { picker: scriptedPicker(() => true) })
  assert.equal(on.result.item.infoHash, big.infoHash)
  assert.equal(on.finalAttemptIndex, 1)
}

// --- Guards.
{
  // An in-band release that delivers still wins: the big one stays last.
  const big = release(1, { bytes: 3 * GiB })
  const fits = release(2)
  const inBand = await walk([big, fits], {})
  assert.equal(inBand.result.item.infoHash, fits.infoHash)
  assert.equal(inBand.continuationReason, null)
  assert.equal(inBand.finalAttemptIndex, 1)

  // Set aside but not proven: files ambiguous, a swarm nobody counted, or a dead swarm (which outranks the size refusal).
  const ambiguous = await walk([big, release(3, { seeders: null })], { [big.infoHash]: 'ambiguous' })
  assert.equal(ambiguous.reason, 'verified_delivery_availability_unknown')
  assert.notEqual(ambiguous.result.item.infoHash, big.infoHash)
  const uncounted = await walk([release(1, { seeders: null, bytes: 3 * GiB }), release(3, { seeders: null })], {})
  assert.equal(uncounted.reason, 'verified_delivery_availability_unknown', 'a big release with uncounted seeders is no better')
  assert.equal(uncounted.result.item.infoHash, hashOf(3))
  const dead = await walk([release(1, { seeders: 0, bytes: 3 * GiB })], {})
  assert.equal(dead.ok, false)
  assert.equal(dead.attempts[0].reason, 'dead_swarm')
  const nothing = await walk([release(1, { bytes: 3 * GiB }, ), release(3)], { [hashOf(1)]: 'contradicted', [hashOf(3)]: 'ambiguous' })
  assert.equal(nothing.ok, false, 'contradicted files outrank the size refusal and are never delivered')

  // The caller shut the oversized tier: nothing above the ceiling is delivered.
  const shut = await walk([big, release(3, { seeders: null })], {}, { ledger: { oversizeProvenReturn: true, oversizeFallback: false } })
  assert.equal(shut.reason, 'verified_delivery_availability_unknown')
  assert.equal(shut.result.item.infoHash, hashOf(3))

  // nyaa answers on every attempt. A set-aside release the oversized re-pick took up again and nyaa then calls deleted no longer
  // stands; with nothing else proven the walk delivers nothing.
  let asked = 0
  const deletedLater = await walk([big, release(3)], { [hashOf(3)]: 'ambiguous' }, {
    confirmExists: async item => item.infoHash === big.infoHash && asked++ > 0 ? { verdict: 'deleted' } : { verdict: 'exists' } })
  assert.deepEqual(deletedLater.attempts.map(attempt => attempt.reason), ['over_size_band', 'delivery_unproven', 'deleted_on_nyaa'])
  assert.equal(deletedLater.ok, false)

  // nyaa cannot answer for an in-band pick and nothing else would be delivered: the walk waits for the next poll, as before.
  const unconfirmedFits = await walk([big, release(3)], {}, {
    confirmExists: async item => item.infoHash === hashOf(3) ? { verdict: 'unknown' } : { verdict: 'exists' } })
  assert.equal(unconfirmedFits.ok, false)
  assert.equal(unconfirmedFits.reason, 'existence_unconfirmed')
  // ...but where the walk would have delivered an unknown-swarm release instead, the proven big one is delivered.
  const unconfirmedAfterUnknown = await walk([big, release(4, { seeders: null }), release(3)], {}, {
    confirmExists: async item => item.infoHash === hashOf(3) ? { verdict: 'unknown' } : { verdict: 'exists' } })
  assert.equal(unconfirmedAfterUnknown.reason, 'verified_delivery')
  assert.equal(unconfirmedAfterUnknown.result.item.infoHash, big.infoHash)
  assert.equal(unconfirmedAfterUnknown.continuationReason, 'existence_unconfirmed')
}

// --- Wiring: the app and the benchmark harness pass the flag; profile v34 records and replays it; older profiles do not.
{
  const read = (/** @type {string} */ file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  assert.equal(read('common/modules/seasonal/grab/client.js').match(/oversizeProvenReturn: true/g)?.length, 1)
  const audit = read('.local/scripts/library-search-audit.mjs')
  assert.ok(audit.includes("const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v98'"))
  assert.equal(audit.match(/oversizeProvenReturn: true/g)?.length, 1)
  const report = read('scripts/seasonal-benchmark-report.mjs')
  const profiles = [...report.matchAll(/^ {2}(all_content_verified_selection_v\d+): \{([^}]*)\}/gms)]
  const proven = profiles.filter(([, , body]) => body.includes('provenOversizeReturn: true')).map(([, name]) => name)
  // v43 is v34 with v30's NZB fallback; v47 is v46 with v35's delivery selector; v41 is v44 with catalog filing; v52 is v47 with it.
  assert.deepEqual(proven, ['all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v69', 'all_content_verified_selection_v67', 'all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v78', 'all_content_verified_selection_v80', 'all_content_verified_selection_v79', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v87', 'all_content_verified_selection_v82', 'all_content_verified_selection_v89', 'all_content_verified_selection_v90', 'all_content_verified_selection_v84', 'all_content_verified_selection_v91', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98', 'all_content_verified_selection_v83', 'all_content_verified_selection_v92'], 'only v34, v43, v44, v46, v47, v41, v52, v37, v59, v40, v49, v60, v50, v62, v42, v54, v48, v61, v63, v38, v53, v64, v65, v66, v69, v67, v68 and v73 replay the proven-oversize return')
  for (const name of proven) {
    const walk = ['all_content_verified_selection_v79', 'all_content_verified_selection_v86', 'all_content_verified_selection_v87', 'all_content_verified_selection_v89', 'all_content_verified_selection_v90', 'all_content_verified_selection_v91', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98', 'all_content_verified_selection_v92'].includes(name) ? 'verified-selection-v21' : ['all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v78', 'all_content_verified_selection_v80', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v82', 'all_content_verified_selection_v84', 'all_content_verified_selection_v83'].includes(name) ? 'verified-selection-v20' : ['all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v69', 'all_content_verified_selection_v67'].includes(name) ? 'verified-selection-v19' : ['all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v62', 'all_content_verified_selection_v54'].includes(name) ? 'verified-selection-v18' : 'verified-selection-v17'
    assert.ok(profiles.find(([, n]) => n === name)[2].includes(`version: '${walk}'`))
  }
  assert.ok(report.includes('provenSetAsideAttempt(standing, attemptHashes') && report.includes('standingBelowPending(pendingStronger') && report.includes('rankedBelowPending(pendingStronger') && report.includes('setAsideDownloadBytes(sizeVerdict'),
    "the report's replay calls the walk's own definitions")
}

console.log('PASS proven oversize return: a set-aside release whose files and swarm proved it is delivered before the walk ends empty')
