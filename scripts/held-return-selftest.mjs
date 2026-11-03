// verified-selection-v21 (`heldReturn`, benchmark profile v79; owner 2026-11-01: nothing waits on a source that does not answer). The
// mid-walk hold of v19 stands: a verified release weaker than one whose attempt ended transiently is not delivered while the walk
// still has rows. But a walk that would end delivering nothing while it holds proven releases (files verified, swarm counted live)
// delivers the best of them: the picker's comparator first, then v20's clearly-outranks rule. Shape: the final live run's 39 shows
// that ended `stronger_release_pending`, e.g. Papa no Iukoto wo Kikinasai! (11179), whose 20 attempts held a SeaDex [pls] BD (18
// seeders) and a trusted Doki BD (16) behind timed-out single episodes and delivered nothing. An uncounted swarm is no proven
// release and still waits (Ao Haru Ride: unwritten, 20837).
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/held-return-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { selectVerifiedRelease, bestHeldRelease, healthView, rankRow, rankOptions, standingOptions, STRONGER_RELEASE_PENDING,
  MAX_DELIVERY_ATTEMPTS, VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'

assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v21')

globalThis.fetch = async () => { throw new Error('Offline fixture') }
const GiB = 1024 ** 3
const hashOf = (/** @type {number} */ n) => n.toString(16).padStart(40, '0')
/** A release; `seeders` null is a swarm nobody counted. */
const rel = (/** @type {number} */ n, /** @type {string} */ title, { seeders = 5, bytes = GiB, trusted = false, group = 'Grp' } = {}) =>
  ({ title, infoHash: hashOf(n), seeders, bytes: Math.round(bytes), size: `${(bytes / GiB).toFixed(1)} GiB`, trusted, kind: 'torrent', host: 'other',
    parsed: { releaseGroup: group } })
const inspection = (/** @type {any} */ row) => ({ manifest: { infoHash: row.infoHash, files: [{ path: `Show - 01 (${row.infoHash.slice(-2)}).mkv`, length: row.bytes }] },
  deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: 'verified' } })
const band = { ceiling: 'standard', units: 'megabytes', episodeMinutes: 24, pending: false }
// The pool's rows in order, each measured by its selected files; then the set-aside verified ones, as the one pool would.
const picker = async (/** @type {any[]} */ pool, _t, _s, /** @type {any} */ ledger) => {
  const over = new Set(ledger?.selectedFilesOverBand || [])
  const next = pool.find(row => !over.has(row.infoHash))
  if (next) return { ok: true, item: next, parsed: next.parsed, pick: { selectedFilesSize: { ...band } } }
  const back = pool.find(row => (ledger?.selectedFilesVerified || []).includes(row.infoHash))
  return back ? { ok: true, item: back, parsed: back.parsed, pick: { sizeFallback: { ceiling: 'standard' } } } : { ok: false, reason: 'no_acceptable_release' }
}
const settings = { autoGrabSize: 'standard' }
const V20 = { oversizeWalkProof: true, sizeOrdersOnly: true, uncountedStands: true, holdEveryWeaker: true, healthOverSize: true }
const V21 = { ...V20, heldReturn: true }
/** The rows in `timeouts` end transiently (metadata timed out): the stronger release never settles. */
const walk = (/** @type {any[]} */ items, ledger = V21, timeouts = [items[0]]) => selectVerifiedRelease({ items, target: {}, settings, ledger, picker,
  inspectCandidate: async row => timeouts.includes(row) ? { verification: { verdict: 'unavailable' } } : inspection(row) })
const top = rel(1, '[Zxqvw] Show - 01 [1080p][BD]', { seeders: 30, group: 'Zxqvw' })

// --- Papa no Iukoto's shape: the stronger release times out, two proven 720p releases are held below it, the pool runs out.
{
  const healthy = rel(2, '[Qwzx] Show - 01 [720p]', { seeders: 16, group: 'Qwzx' })
  const weak = rel(3, '[Wxqz] Show - 01 [720p]', { seeders: 3, group: 'Wxqz' })
  const off = await walk([top, weak, healthy], V20)
  assert.equal(off.ok, false, 'without the flag the walk waits for the stronger release (the recorded walk)')
  assert.equal(off.reason, STRONGER_RELEASE_PENDING)
  assert.deepEqual(off.attempts.map(attempt => attempt.reason), ['delivery_unavailable', STRONGER_RELEASE_PENDING, STRONGER_RELEASE_PENDING])
  const on = await walk([top, weak, healthy])
  assert.equal(on.ok, true)
  assert.equal(on.reason, 'verified_delivery')
  assert.equal(on.continuationReason, 'candidate_pool_exhausted', 'the ending it replaced')
  assert.equal(on.result.item.infoHash, healthy.infoHash, 'the best held release, not the first')
  assert.equal(on.finalAttemptIndex, 2)
  assert.equal(on.inspection, on.attempts[2].inspection, 'the inspection that held it is the one delivered')
  assert.deepEqual(on.attempts.map(attempt => attempt.reason), off.attempts.map(attempt => attempt.reason), 'the mid-walk hold stands')
}
// The hold itself is unchanged mid-walk: a release the comparator cannot tell from the pending one (a tie) delivers as before.
{
  const first = rel(4, '[Grp] Show - 01 [1080p]', { seeders: 5 })
  const twin = rel(5, '[Grp] Show - 01 [1080p]', { seeders: 5 })
  const on = await walk([first, twin])
  assert.equal(on.result.item.infoHash, twin.infoHash)
  assert.equal(on.continuationReason, null, 'a tie delivers mid-walk, not as a held return')
}
// The attempt limit: the proven release held at the second attempt is delivered when the budget runs out.
{
  const held = rel(6, '[Qwzx] Show - 01 [720p]', { seeders: 4, group: 'Qwzx' })
  const dead = Array.from({ length: MAX_DELIVERY_ATTEMPTS }, (_, i) => rel(10 + i, `[Grp] Show - 01 [480p] (${i})`, { seeders: 2 }))
  const items = [top, held, ...dead]
  const on = await walk(items, V21, [top, ...dead])
  assert.equal(on.attempts.length, MAX_DELIVERY_ATTEMPTS)
  assert.equal(on.ok, true)
  assert.equal(on.result.item.infoHash, held.infoHash)
  assert.equal(on.continuationReason, 'delivery_attempt_limit')
  const off = await walk(items, V20, [top, ...dead])
  assert.equal(off.reason, STRONGER_RELEASE_PENDING)
  assert.equal(off.continuationReason, 'delivery_attempt_limit')
}
// Size never refuses: a proven release over the size setting, held below the stronger one, is delivered by its held attempt.
{
  const big = rel(7, '[Qwzx] Show - 01 [720p]', { seeders: 5, bytes: 9 * GiB, group: 'Qwzx' })
  const on = await walk([top, big])
  assert.deepEqual(on.attempts.map(attempt => attempt.reason), ['delivery_unavailable', 'over_size_band', STRONGER_RELEASE_PENDING])
  assert.equal(on.ok, true)
  assert.equal(on.result.item.infoHash, big.infoHash)
  assert.equal(on.finalAttemptIndex, 2)
  assert.equal((await walk([top, big], V20)).reason, STRONGER_RELEASE_PENDING)
  // v86 (v85's mark and v81's past-count re-picks with the held return): the set-aside attempt keeps its own outcome and
  // carries the mark, and the same release is delivered by its held attempt.
  const all = await walk([top, big], { ...V21, sizeSetAsideMark: true, walkPastCountLast: true })
  assert.deepEqual(all.attempts.map(attempt => attempt.reason), ['delivery_unavailable', 'size_set_aside', STRONGER_RELEASE_PENDING])
  assert.deepEqual(all.attempts.map(attempt => attempt.sizeSetAside === true), [false, true, false])
  assert.equal(all.ok, true)
  assert.equal(all.result.item.infoHash, big.infoHash)
  assert.equal(all.finalAttemptIndex, 2)
  const papa = [top, rel(3, '[Wxqz] Show - 01 [720p]', { seeders: 3, group: 'Wxqz' }), rel(2, '[Qwzx] Show - 01 [720p]', { seeders: 16, group: 'Qwzx' })]
  assert.equal((await walk(papa, { ...V21, sizeSetAsideMark: true, walkPastCountLast: true })).result.item.infoHash, papa[2].infoHash)
}
// The picker's pass order stands: an English release held in the walk comes before a better-ranked one of the RAW / non-English
// pass (the comparator does not read the pass). With only that pass's releases held, the comparator picks among them (Bakumatsu
// Gijinden Roman: a French 720p pack and a raw BD box, every English row timed out or deleted).
{
  const english = rel(9, '[Qwzx] Show - 01 [720p]', { seeders: 4, group: 'Qwzx' })
  const raw = { ...rel(10, '[Wxqz] Show - 01 [1080p]', { seeders: 10, group: 'Wxqz' }), fallbackLanguage: true }
  const raw720 = { ...rel(11, '[Vxqz] Show - 01 [720p] VOSTFR', { seeders: 2, group: 'Vxqz' }), fallbackLanguage: true }
  const on = await walk([top, english, raw])
  assert.deepEqual(on.attempts.map(attempt => attempt.reason), ['delivery_unavailable', STRONGER_RELEASE_PENDING, STRONGER_RELEASE_PENDING])
  assert.equal(on.result.item.infoHash, english.infoHash, 'the English pass first')
  const fallbackOnly = await walk([top, raw720, raw])
  assert.equal(fallbackOnly.result.item.infoHash, raw.infoHash, 'within the fallback pass, the comparator')
}
// An uncounted swarm is no proven release: nothing is delivered, the walk still waits (Ao Haru Ride: unwritten).
{
  const uncounted = rel(8, '[Qwzx] Show - 01 [720p]', { seeders: null, group: 'Qwzx' })
  const on = await walk([top, uncounted])
  assert.equal(on.ok, false)
  assert.equal(on.reason, STRONGER_RELEASE_PENDING)
}

// --- The ordering (`bestHeldRelease`): the picker's comparator, then a clearly healthier, trusted or higher-standing release.
const target = {}
const rankOpts = rankOptions(target, settings)
const standingOpts = standingOptions(target, settings)
const candidate = (/** @type {number} */ index, /** @type {any} */ row) => {
  const result = { item: row, parsed: row.parsed }
  return { index, bytes: row.bytes, view: healthView(result, { status: 'measured_live', seeders: row.seeders }), row: rankRow(result, target) }
}
assert.equal(bestHeldRelease([], rankOpts, standingOpts), null)
{
  // Size orders comparable releases: same group, same resolution, comparable swarms; the smaller one first.
  const big = candidate(0, rel(1, '[Grp] Show - 01 [1080p]', { seeders: 8, bytes: 9 * GiB }))
  const small = candidate(1, rel(2, '[Grp] Show - 01 [1080p]', { seeders: 7, bytes: 1.2 * GiB }))
  assert.equal(bestHeldRelease([big, small], rankOpts, standingOpts)?.index, 1, 'size orders comparable releases')
  // Health wins over size: a clearly healthier swarm (2x and +3) beats the smaller one.
  const healthy = candidate(2, rel(3, '[Grp] Show - 01 [1080p]', { seeders: 40, bytes: 9 * GiB }))
  assert.equal(bestHeldRelease([small, healthy], rankOpts, standingOpts)?.index, 2, 'health beats size')
  // A tie keeps the earliest attempt.
  const twinA = candidate(4, rel(4, '[Grp] Show - 01 [1080p]', { seeders: 7, bytes: GiB }))
  const twinB = candidate(3, rel(5, '[Grp] Show - 01 [1080p]', { seeders: 7, bytes: GiB }))
  assert.equal(bestHeldRelease([twinA, twinB], rankOpts, standingOpts)?.index, 3)
}
{
  // Standing comes first: a known group's release over a no-name one, never the other way round, however healthy.
  const named = candidate(0, rel(1, '[SubsPlease] Show - 01 (1080p)', { seeders: 3, bytes: 1.4 * GiB, group: 'SubsPlease' }))
  const anon = candidate(1, rel(2, 'Show - 01 (1080p)', { seeders: 100, bytes: 1.2 * GiB, group: '' }))
  assert.equal(bestHeldRelease([anon, named], rankOpts, standingOpts)?.index, 0)
}

// The app and the benchmark ask for it; the report's replay calls the walk's own definition.
const read = (/** @type {string} */ file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
assert.equal(read('common/modules/seasonal/grab/client.js').match(/heldReturn: true/g)?.length, 1)
const audit = read('.local/scripts/library-search-audit.mjs')
assert.equal(audit.match(/heldReturn: true/g)?.length, 1)
assert.ok(audit.includes("const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v98'"))
const report = read('scripts/seasonal-benchmark-report.mjs')
assert.ok(/all_content_verified_selection_v79: \{ version: 'verified-selection-v21',[^}]*healthOverSize: true[^}]*heldReturn: true, scrapeTrackerRetirements: 1 \}/.test(report))
// v86 is v85 (v81's past-count re-picks, the size set-aside mark) with the held return.
assert.ok(/all_content_verified_selection_v86: \{ version: 'verified-selection-v21',[^}]*healthOverSize: true[^}]*pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1 \}/.test(report))
// v87: v86 with v78's tracker retirement (two retirements in force).
assert.ok(/all_content_verified_selection_v87: \{ version: 'verified-selection-v21',[^}]*healthOverSize: true[^}]*pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2 \}/.test(report))
// v93 is the bundle: v86 + v87's retirements + v89's, v90's, v91's and v92's levers, the held return included.
assert.ok(/all_content_verified_selection_v93: \{ version: 'verified-selection-v21',[^}]*healthOverSize: true[^}]*pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true \}/.test(report))
// v94 is v93 with the continuity order (`continuityOrder`).
assert.ok(/all_content_verified_selection_v94: \{ version: 'verified-selection-v21',[^}]*heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true \}/.test(report))
// v95 is v94 with the kind word that is no name (`kindWordNoName`).
assert.ok(/all_content_verified_selection_v95: \{ version: 'verified-selection-v21',[^}]*heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true \}/.test(report))
// v96 is v95 with `knownByEvidence`.
assert.ok(/all_content_verified_selection_v96: \{ version: 'verified-selection-v21',[^}]*heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true, knownByEvidence: true \}/.test(report))
// v97 is v96 with `packHoldsTarget`.
assert.ok(/all_content_verified_selection_v97: \{ version: 'verified-selection-v21',[^}]*heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true, knownByEvidence: true, packHoldsTarget: true \}/.test(report))
// v98 is v97 with `viewingFactors`.
assert.ok(/all_content_verified_selection_v98: \{ version: 'verified-selection-v21',[^}]*heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true, knownByEvidence: true, packHoldsTarget: true, viewingFactors: true \}/.test(report))
assert.equal(report.match(/heldReturn: true/g)?.length, 13, 'only v79, v86, v87, v89, v90, v91, v93, v92 replay the held return and v94 and v95 and v96 and v97 and v98')
// v89 is v86 with v82's lone named file past Anime Tosho's row (candidateInspection.js); its walk flags are v86's.
assert.ok(/all_content_verified_selection_v89: \{ version: 'verified-selection-v21',[^}]*healthOverSize: true[^}]*pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1, catalogPackSearch: true \}/.test(report))
// v90 is v86 with v80's file proof (candidateInspection.js `episodeTitledFile`).
assert.ok(/all_content_verified_selection_v90: \{ version: 'verified-selection-v21',[^}]*healthOverSize: true[^}]*pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1, extraFileProof: true \}/.test(report))
// v92 is v86's walk and flags with v83's identity fixes.
assert.ok(/all_content_verified_selection_v92: \{ version: 'verified-selection-v21',[^}]*healthOverSize: true[^}]*pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1, identityFixes: true \}/.test(report))
// The audit's walk ledger carries all three.
assert.ok(/heldReturn: true,[^}]*walkPastCountLast: true,[^}]*sizeSetAsideMark: true,/.test(audit))
assert.ok(report.includes('const heldReturn = holdEveryWeaker && healthOverSize && profile?.heldReturn === true'))
assert.ok(report.includes('bestHeldRelease(provenCompetitorsUpTo(count).map(entry => ({ ...entry, row: rankRow(replayedResults[entry.index], target) })), rankOpts, standingOpts)'))
assert.ok(report.includes('const finalIndex = accepted ?? proven?.index ?? fallback ?? held?.index ?? null'))

console.log('PASS held return: a walk that would end empty delivers the best proven release it held for a stronger one that never settled')
