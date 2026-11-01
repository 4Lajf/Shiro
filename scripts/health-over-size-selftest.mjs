// verified-selection-v20 (`healthOverSize`, benchmark profile v68; owner 2026-11-01, asked "Should a proven, well-seeded release beat
// your size limit?": "Yes, health wins"). A release the walk set aside for its size, whose files proved the target and whose swarm
// counted live, is delivered in place of a weaker one it clearly outranks: on standing, on trust, or on a clearly healthier swarm.
// The shapes are the precision audit's (pass-audit-1915c6e5 section 2): Oh! Edo Rocket 5 vs 1 seeder, DBZ Kai 102 vs 7, Immortal
// King S3 27 vs 6, Ooku trusted 7 vs untrusted 13. An uncounted swarm (Houkago no Pleiades) is no proven release and is not this rule.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/health-over-size-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { selectVerifiedRelease, setAsideOutranks, outrankingSetAside, healthView, trustedHashes, HEALTH_OVER_SIZE, STRONGER_SET_ASIDE,
  VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'

assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v20')
assert.deepEqual({ ...HEALTH_OVER_SIZE }, { ratio: 2, gap: 3 })

globalThis.fetch = async () => { throw new Error('Offline fixture') }
const GiB = 1024 ** 3
const hashOf = (/** @type {number} */ n) => n.toString(16).padStart(40, '0')
/** A release; `seeders` null is a swarm nobody counted. `group` is its parsed release group. */
const rel = (/** @type {number} */ n, { seeders = 5, bytes = GiB, trusted = false, group = 'Grp' } = {}) =>
  ({ title: `[${group}] Show - 01 (${n})`, infoHash: hashOf(n), seeders, bytes: Math.round(bytes), trusted, kind: 'torrent', host: 'other',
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
const ORDER = { oversizeWalkProof: true, sizeOrdersOnly: true, holdEveryWeaker: true, uncountedStands: true }
const HEALTH = { ...ORDER, healthOverSize: true }
const walk = (/** @type {any[]} */ items, ledger = HEALTH) => selectVerifiedRelease({ items, target: {}, settings: { autoGrabSize: 'standard' },
  ledger, picker, inspectCandidate: async row => inspection(row) })
const view = (/** @type {any} */ row) => healthView({ item: row, parsed: row.parsed },
  row.seeders == null ? { status: 'unmeasured', seeders: null } : { status: 'measured_live', seeders: row.seeders })

// --- The shared definition.
assert.equal(setAsideOutranks(view(rel(1, { seeders: 5 })), view(rel(2, { seeders: 1 })), {}), 'healthier', 'Oh! Edo Rocket: 5 vs 1')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 102 })), view(rel(2, { seeders: 7 })), {}), 'healthier', 'DBZ Kai: 102 vs 7')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 27 })), view(rel(2, { seeders: 6 })), {}), 'healthier', 'Immortal King S3: 27 vs 6')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 3 })), view(rel(2, { seeders: 1 })), {}), null, 'three times as many, two more: not clearly')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 15 })), view(rel(2, { seeders: 8 })), {}), null, 'fifteen against eight: comparable')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 3 })), view(rel(2, { seeders: 0 })), {}), 'standing', 'alive over dead is the identity prelude')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 4 })), view(rel(2, { seeders: 1 })), {}), 'healthier', 'four against one: twice and three more')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 7, trusted: true })), view(rel(2, { seeders: 13 })), {}), 'trusted', 'Ooku: trusted 7 vs untrusted 13')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 100 })), view(rel(2, { seeders: 5, trusted: true })), {}), null, 'an untrusted release never outranks a trusted one')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 3, group: 'SubsPlease' })), view(rel(2, { seeders: 10, group: '' })), {}), 'standing',
  'a known group over no name')
assert.equal(setAsideOutranks(view(rel(1, { seeders: 100, group: '' })), view(rel(2, { seeders: 5, group: 'SubsPlease' })), {}), null,
  'a release of lower standing never outranks, however healthy')
assert.equal(setAsideOutranks(view(rel(1, { seeders: null })), view(rel(2, { seeders: 1 })), {}), null, 'an uncounted swarm is never compared')
assert.equal(outrankingSetAside([], view(rel(2)), {}), null)
{
  const candidates = [{ index: 0, bytes: 3, view: view(rel(1, { seeders: 20 })) }, { index: 1, bytes: 2, view: view(rel(2, { seeders: 50 })) },
    { index: 2, bytes: 1, view: view(rel(3, { seeders: 50 })) }]
  assert.equal(outrankingSetAside(candidates, view(rel(9, { seeders: 2 })), {})?.index, 2, 'the most seeders, then the fewest bytes')
  assert.equal(outrankingSetAside(candidates, view(rel(9, { seeders: 30 })), {}), null, 'none clearly healthier than 30')
}

// --- The walk. Oh! Edo Rocket: the proven big release is set aside, the weaker in-band one verifies; health wins.
{
  const big = rel(1, { seeders: 5, bytes: 11 * GiB })
  const small = rel(2, { seeders: 1, bytes: 1.2 * GiB })
  const before = await walk([big, small], ORDER)
  assert.equal(before.result.item.infoHash, small.infoHash, 'without the flag the in-band release is delivered (the live outcome)')
  const on = await walk([big, small])
  assert.equal(on.ok, true)
  assert.equal(on.reason, 'verified_delivery')
  assert.equal(on.continuationReason, STRONGER_SET_ASIDE)
  assert.equal(on.finalAttemptIndex, 0)
  assert.equal(on.result.item.infoHash, big.infoHash)
  assert.equal(on.inspection, on.attempts[0].inspection, 'the inspection that set it aside is the one delivered')
  assert.deepEqual(on.attempts.map(attempt => [attempt.decision, attempt.reason]),
    [['rejected', 'over_size_band'], ['unproven', STRONGER_SET_ASIDE]])
}
// Comparable health: size still orders, the in-band release is delivered.
{
  const big = rel(1, { seeders: 6, bytes: 11 * GiB })
  const small = rel(2, { seeders: 5, bytes: 1.2 * GiB })
  const on = await walk([big, small])
  assert.equal(on.result.item.infoHash, small.infoHash)
  assert.equal(on.continuationReason, null)
}
// Ooku: a trusted proven batch over the setting beats an untrusted, healthier in-band one.
{
  const big = rel(1, { seeders: 7, bytes: 11.8 * GiB, trusted: true })
  const small = rel(2, { seeders: 13, bytes: 1.2 * GiB })
  assert.equal((await walk([big, small])).result.item.infoHash, big.infoHash)
  assert.equal((await walk([big, small], ORDER)).result.item.infoHash, small.infoHash)
}
// Standing: a known group's proven release over a no-name one; never the other way round.
{
  const named = rel(1, { seeders: 3, bytes: 8 * GiB, group: 'SubsPlease' })
  const anon = rel(2, { seeders: 10, bytes: 1.2 * GiB, group: '' })
  assert.equal((await walk([named, anon])).result.item.infoHash, named.infoHash)
  const anonBig = rel(3, { seeders: 100, bytes: 8 * GiB, group: '' })
  const namedSmall = rel(4, { seeders: 5, bytes: 1.2 * GiB, group: 'SubsPlease' })
  assert.equal((await walk([anonBig, namedSmall])).result.item.infoHash, namedSmall.infoHash)
}
// Houkago no Pleiades: a big release nobody counted is no proven release, so the counted in-band one is delivered.
{
  const uncounted = rel(1, { seeders: null, bytes: 8 * GiB })
  const counted = rel(2, { seeders: 4, bytes: 1.2 * GiB })
  const on = await walk([uncounted, counted])
  assert.equal(on.result.item.infoHash, counted.infoHash)
  assert.notEqual(on.continuationReason, STRONGER_SET_ASIDE)
}
// The end of a walk with only set-aside releases: a clearly healthier one beats the smallest.
{
  const smallest = rel(1, { seeders: 1, bytes: 2 * GiB })
  const healthy = rel(2, { seeders: 50, bytes: 9 * GiB })
  const off = await walk([smallest, healthy], ORDER)
  assert.equal(off.result.item.infoHash, smallest.infoHash, 'without the flag the smallest')
  const on = await walk([smallest, healthy])
  assert.equal(on.result.item.infoHash, healthy.infoHash)
  assert.equal(on.ok, true)
}

// Ooku: the trusted batch was taken up by its Anime Tosho row; nyaa's trusted row of the same hash makes it trusted.
{
  const nyaaRow = rel(1, { seeders: 7, bytes: 11.8 * GiB, trusted: true, group: 'Erai-raws' })
  const atRow = { ...nyaaRow, trusted: false, host: 'animetosho' }
  // EMBER was admitted on its Anime Tosho listing and nyaa's word that it exists, which is no tracker trust.
  const ember = { ...rel(2, { seeders: 13, bytes: 1.2 * GiB, group: 'EMBER' }), animetoshoListed: true, sourceNyaaUrl: 'https://nyaa.si/view/2' }
  const pool = trustedHashes([nyaaRow, atRow, ember])
  const asView = (/** @type {any} */ row) => healthView({ item: row, parsed: row.parsed }, { status: 'measured_live', seeders: row.seeders }, pool)
  assert.equal(asView(atRow).trusted, true)
  assert.equal(asView(ember).trusted, false)
  assert.equal(setAsideOutranks(asView(atRow), asView(ember), {}), 'trusted')
  const walked = await selectVerifiedRelease({ items: [atRow, ember, nyaaRow], target: {}, settings: { autoGrabSize: 'standard' }, ledger: HEALTH,
    picker: async (/** @type {any[]} */ rows, _t, _s, /** @type {any} */ ledger) => picker(rows.filter(row => row !== nyaaRow), _t, _s, ledger),
    inspectCandidate: async row => inspection(row) })
  assert.equal(walked.result.item.infoHash, atRow.infoHash, 'the trusted batch, by whichever row the walk took it up')
}

// --- "so you should use the proven entries more" (owner 2026-11-01): every proven set-aside release competes, whatever set it aside.
// Resolution as the name states it: a frame size reads as its height.
{
  const opts = { target: { resolution: '1080' }, settings: { resolution: '1080' } }
  const pack = { ...rel(1, { seeders: 13, group: '' }), title: 'Show + OVA + SP [10bit BD 720p]', parsed: { releaseGroup: '' } }
  const doki = { ...rel(2, { seeders: 1, trusted: true, group: 'Doki' }), title: 'Show 3 (2011) [Doki][848x480 h264 BD AAC]' }
  assert.equal(setAsideOutranks(view(pack), view(doki), opts), 'resolution', 'a proven 720p pack outranks a 848x480 release of a known group')
  assert.equal(setAsideOutranks(view(doki), view(pack), opts), null)
}
// Valkyria Chronicles 3's shape (no preferred resolution, as in the benchmark): a named group's 1080p release timed out, a no-name
// proven 720p pack was held below it as `stronger_release_pending`, and a known group's `848x480` release, not below it on standing,
// verified with one seeder. The held proven pack outranks it on resolution and is delivered; with nothing else, the hold still ends
// the walk.
{
  const settings = { autoGrabSize: 'standard' }
  const top = { ...rel(1, { seeders: 30, group: 'Zxqvw' }), title: '[Zxqvw] Show - 01 [1080p][BD]' }
  const pack = { ...rel(2, { seeders: 13, group: '' }), title: 'Show + OVA + SP [10bit BD 720p]' }
  const late = { ...rel(3, { seeders: 1, group: 'SubsPlease' }), title: '[SubsPlease] Show - 01 [848x480 h264 BD AAC]' }
  const inspectTimingOut = async (/** @type {any} */ row) => row === top ? { verification: { verdict: 'unavailable' } } : inspection(row)
  const LEDGER = { oversizeWalkProof: true, sizeOrdersOnly: true, uncountedStands: true }
  const run = (/** @type {any[]} */ items, /** @type {any} */ ledger) => selectVerifiedRelease({ items, target: {}, settings, ledger, picker,
    inspectCandidate: inspectTimingOut })
  const off = await run([top, pack, late], LEDGER)
  assert.deepEqual(off.attempts.map(attempt => attempt.reason), ['delivery_unavailable', 'stronger_release_pending', 'verified_delivery'],
    'without the flag the weaker release is delivered while the proven pack waits (the recorded walk)')
  const on = await run([top, pack, late], { ...LEDGER, healthOverSize: true })
  assert.equal(on.result.item.infoHash, pack.infoHash)
  assert.equal(on.continuationReason, STRONGER_SET_ASIDE)
  assert.deepEqual(on.attempts.map(attempt => attempt.reason), ['delivery_unavailable', 'stronger_release_pending', STRONGER_SET_ASIDE])
  const held = await run([top, pack], { ...LEDGER, healthOverSize: true })
  assert.equal(held.ok, false, 'a walk that delivers nothing still waits for the stronger release')
  assert.equal(held.reason, 'stronger_release_pending')
}

// The app and the benchmark ask for it; the report's replay calls the walk's own definitions.
const read = (/** @type {string} */ file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
assert.equal(read('common/modules/seasonal/grab/client.js').match(/healthOverSize: true/g)?.length, 1)
const audit = read('.local/scripts/library-search-audit.mjs')
assert.equal(audit.match(/healthOverSize: true/g)?.length, 1)
const report = read('scripts/seasonal-benchmark-report.mjs')
assert.ok(/all_content_verified_selection_v68: \{ version: 'verified-selection-v20',[^}]*healthOverSize: true \}/.test(report))
assert.ok(/all_content_verified_selection_v73: \{ version: 'verified-selection-v20',[^}]*healthOverSize: true \}/.test(report))
assert.ok(report.includes("const healthOverSize = sizeOrdersOnly && profile?.healthOverSize === true"))
assert.ok(report.includes('outrankingSetAside(provenCompetitorsUpTo(count), viewAt(smallest.index), standingOpts) || smallest'))
assert.ok(report.includes('provenHeld.set(hash, { index, bytes: setAsideDownloadBytes(sizeVerdict, attempt.selectedFileVerification?.manifest?.files), inspection })'))
assert.ok(report.includes('strongerSetAsideUpTo(index, healthView(result, availabilityReadings[index], poolTrusted))'))
assert.ok(report.includes('const poolTrusted = healthOverSize ? trustedHashes(replay.cascade.candidatePool) : null'))
assert.ok(report.includes("return ['delivery_continued_after_set_aside_outranked']"))

console.log('PASS health over size: a proven set-aside release clearly healthier, trusted or of higher standing beats a weaker delivery; comparable releases keep the size order')
