// Size orders, never refuses (pick.js / verifiedSelection.js `sizeOrdersOnly`, benchmark profile v34; the owner's rules of
// 2026-10-31): the size setting only decides the order releases are tried in, below standing, and never lifts a no-name or
// uncounted release above a stronger one. Each case runs the real picker with the flag and, where the old order differs,
// without it, so the old behaviour each rule replaces is on record.
import assert from 'node:assert/strict'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { compareStanding, compareSizeOrder, knownGroupRank } from '../common/modules/seasonal/grab/sortEngine.js'
import { selectVerifiedRelease, applySelectedFilesSize, MAX_DELIVERY_ATTEMPTS } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { sizeBand } from '../common/modules/seasonal/grab/variety.js'

globalThis.fetch = async () => { throw new Error('Offline fixture') }
const target = { anilistId: 20001, titles: ['Cobalt Journey'], rawSearchTitles: ['Cobalt Journey'], format: 'TV',
  nextEpisode: 1, latestAired: 12, episodes: 12, seasonHint: 1, duration: 24, enabled: true }
const settings = { enabled: true, resolution: '1080', autoGrabSize: 'standard',
  allowUntrustedDownloads: true, allowRemake: false, trustedFirst: true, groups: [], perShow: {} }
let id = 1
const item = (title, size, seeders = 20, extra = {}) => ({ title, size, seeders, trusted: true, kind: 'torrent',
  host: 'nyaa', infoHash: (id++).toString(16).padStart(40, '0'), ...extra })
// Every caller that delivers through the verified walk passes `oversizeWalkProof` (client.js, the benchmark harness); the old
// order is the same ledger without `sizeOrdersOnly`.
const WALK = { oversizeWalkProof: true }
const ORDER = { ...WALK, sizeOrdersOnly: true }
const pick = (items, ledger = ORDER) => pickAcceptableRelease(items, target, settings, ledger)
const MB = 1e6

// --- Group standing, the modal's three levels: 2 = fansubdb's list or a named simulcast ripper, 1 = any other named group,
// 0 = no-name. A row may state it.
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'SubsPlease' } }), 2)
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'Erai-raws' } }), 2)
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'Zxqvw' } }), 1, 'a named group nobody lists')
assert.equal(knownGroupRank({ parsed: { releaseGroup: '' } }), 0)
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'No Group' } }), 0)
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'Anonymous' } }), 0)
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'Zxqvw' }, knownGroup: true }), 2, 'the row says so')
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'SubsPlease' }, knownGroup: false }), 0)
assert.equal(knownGroupRank({ parsed: { releaseGroup: 'anon' } }), 0)
// Standing: SeaDex (alive) > pinned group > known group; size never crosses a step of it.
assert.ok(compareStanding({ seadexBest: true, seeders: 5 }, { parsed: { releaseGroup: 'SubsPlease' }, seeders: 5 }) < 0)
assert.ok(compareStanding({ parsed: { releaseGroup: 'Zxqvw' } }, { parsed: { releaseGroup: 'SubsPlease' } }, { preferredGroup: 'Zxqvw' }) < 0)
assert.ok(compareStanding({ parsed: { releaseGroup: 'Zxqvw' } }, { parsed: { releaseGroup: 'SubsPlease' } }) > 0)
assert.ok(compareStanding({ parsed: { releaseGroup: '' } }, { parsed: { releaseGroup: 'Zxqvw' } }) > 0, 'a named group over no name')
// The size order: within the ceiling, unknown, above it least overshoot first; within the ceiling size decides nothing.
const sized = (bytes) => ({ size: bytes, episodesCovered: 1 })
const sizeOpts = { preferredSizeBand: 'standard', sizeBandUnits: 'megabytes', target }
assert.ok(compareSizeOrder(sized(1400 * MB), sized(1600 * MB), sizeOpts) < 0)
assert.ok(compareSizeOrder(sized(null), sized(1600 * MB), sizeOpts) < 0, 'unknown before a measured overshoot')
assert.ok(compareSizeOrder(sized(1400 * MB), sized(null), sizeOpts) < 0)
assert.ok(compareSizeOrder(sized(2000 * MB), sized(3000 * MB), sizeOpts) < 0)
assert.equal(compareSizeOrder(sized(300 * MB), sized(1400 * MB), sizeOpts), 0)
assert.equal(compareSizeOrder(sized(2000 * MB), sized(3000 * MB), { target }), 0, 'inert without a size preference')
// The owner's megabytes: standard is 1500 MB or below.
assert.equal(sizeBand(1500 * MB, 24, 'megabytes'), 'standard')
assert.equal(sizeBand(1500 * MB + 1, 24, 'megabytes'), 'huge')

// --- A no-name small release vs a named big one: the named group wins.
{
  const noName = item('Cobalt Journey - 01 [1080p]', 800 * MB, 30)
  const named = item('[VARYG] Cobalt Journey - 01 [1080p]', 2500 * MB, 30)
  assert.equal((await pick([noName, named])).item.infoHash, named.infoHash)
}

// --- A no-name small release vs a SeaDex big one: SeaDex wins.
{
  const noName = item('[Zxqvw] Cobalt Journey - 01 [1080p]', 800 * MB, 30)
  const seadex = item('[Nanakoe] Cobalt Journey - 01 [1080p]', 2500 * MB, 30, { seadex: true, seadexBest: true })
  assert.equal((await pick([noName, seadex])).item.infoHash, seadex.infoHash)
  assert.equal((await pick([noName, seadex], WALK)).item.infoHash, noName.infoHash, 'before: the size tier put the no-name first')
}

// --- A no-name small release with uncounted seeders vs a known group's big one with counted seeders: the known group wins.
{
  const noName = item('[Zxqvw] Cobalt Journey - 01 [1080p]', 800 * MB, null)
  const known = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 2500 * MB, 40)
  assert.equal((await pick([noName, known])).item.infoHash, known.infoHash)
  assert.equal((await pick([noName, known], WALK)).item.infoHash, noName.infoHash, 'before: the in-band tier was all there was')
}

// --- Two known groups that differ only in size: the smaller one wins, whichever comes first in the pool.
{
  const smaller = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1400 * MB, 40)
  const bigger = item('[Erai-raws] Cobalt Journey - 01 [1080p]', 2600 * MB, 40)
  assert.equal((await pick([bigger, smaller])).item.infoHash, smaller.infoHash)
  assert.equal((await pick([smaller, bigger])).item.infoHash, smaller.infoHash)
  // Both within the ceiling: equal on standing, health and score, so the smaller one, whatever the pool's order.
  const fitsSmall = item('[Erai-raws] Cobalt Journey - 01 [1080p]', 1200 * MB, 40)
  const fitsBig = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1450 * MB, 40)
  assert.equal((await pick([fitsBig, fitsSmall])).item.infoHash, fitsSmall.infoHash)
  assert.equal((await pick([fitsSmall, fitsBig])).item.infoHash, fitsSmall.infoHash)
  // Both above the ceiling: the least overshoot first.
  const over = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 2000 * MB, 40)
  const overMore = item('[Erai-raws] Cobalt Journey - 01 [1080p]', 3500 * MB, 40)
  const both = await pick([overMore, over])
  assert.equal(both.item.infoHash, over.infoHash)
  assert.equal(both.pick.sizeFallback?.ceiling, 'standard', 'a pick above the ceiling still says so')
}

// --- Resolution before size (GTO: a 1080p release set aside for a 480p one): the preferred resolution, then size.
{
  const lowFits = item('[SubsPlease] Cobalt Journey - 01 (720p)', 700 * MB, 40)
  const highBig = item('[Erai-raws] Cobalt Journey - 01 [1080p]', 2600 * MB, 90)
  assert.equal((await pick([lowFits, highBig])).item.infoHash, highBig.infoHash)
  assert.equal((await pick([lowFits, highBig], WALK)).item.infoHash, lowFits.infoHash, 'before: the in-band tier was ranked alone')
}

// --- Health before size: the 6-seeder floor runs over the whole pool, not per size tier.
{
  const thin = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1400 * MB, 2)
  const healthy = item('[Erai-raws] Cobalt Journey - 01 [1080p]', 2600 * MB, 70)
  assert.equal((await pick([thin, healthy])).item.infoHash, healthy.infoHash)
  assert.equal((await pick([thin, healthy], WALK)).item.infoHash, thin.infoHash, 'before: the thin in-band row won its tier')
}

// --- Nothing is refused for its size: an all-oversized pool picks, records no size skip, and never ends over_size_band.
{
  const only = [item('[SubsPlease] Cobalt Journey - 01 (1080p)', 4000 * MB, 40), item('[Zxqvw] Cobalt Journey - 01 [1080p]', 2600 * MB, 40)]
  const picked = await pick(only)
  assert.equal(picked.ok, true)
  assert.equal(picked.item.infoHash, only[0].infoHash, 'the known group, though bigger')
  assert.ok(!picked.skips.some(skip => skip.reason === 'over_size_band'), 'no row is skipped for its size')
  // A row above the ceiling that no proof can admit is skipped for that, not for its size.
  const unproven = await pick([item('Cobalt Journey (2019) BD pack 01-12', 40000 * MB, 40)], ORDER)
  assert.notEqual(unproven.reason, 'over_size_band')
  // The cascade preflight's explicit opt-out (`oversizeFallback: false`) still only asks "is an in-band copy here".
  assert.equal((await pick(only, { ...ORDER, oversizeFallback: false })).ok, false)
}

// --- The walk: no size hold, an unmeasured pack keeps its own outcome, set-aside releases are re-picked past the budget.
{
  assert.deepEqual(applySelectedFilesSize('unproven', 'delivery_unavailable', { status: 'unmeasured', pending: true }, false),
    { decision: 'unproven', reason: 'delivery_unavailable', sizeRefused: false }, 'the file-proof reason, not a size refusal')
  assert.equal(applySelectedFilesSize('unproven', 'delivery_unavailable', { status: 'unmeasured', pending: true }).reason, 'over_size_band',
    'older profiles keep the refusal they were recorded under')
  const GiB = 1024 ** 3
  const hashOf = (n) => n.toString(16).padStart(40, '0')
  const rel = (n, seeders = 5, bytes = GiB) => ({ title: `[Grp] Show - 01 (${n})`, infoHash: hashOf(n), seeders, bytes, kind: 'torrent', host: 'other' })
  const inspection = (row, verdict) => ({ manifest: { infoHash: row.infoHash, files: [{ path: 'Show - 01.mkv', length: row.bytes }] },
    deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict } })
  const band = { ceiling: 'standard', units: 'megabytes', episodeMinutes: 24, pending: false }
  // The scripted picker returns the rows in order (in band), then the set-aside verified ones (as the one pool would).
  const picker = async (pool, _t, _s, ledger) => {
    const over = new Set(ledger?.selectedFilesOverBand || [])
    const next = pool.find(row => !over.has(row.infoHash))
    if (next) return { ok: true, item: next, pick: { selectedFilesSize: { ...band } } }
    if (ledger?.oversizeFallback === false) return { ok: false, reason: 'over_size_band' }
    const back = pool.find(row => (ledger?.selectedFilesVerified || []).includes(row.infoHash))
    return back ? { ok: true, item: back, pick: { sizeFallback: { ceiling: 'standard' } } } : { ok: false, reason: 'no_acceptable_release' }
  }
  // An unknown-swarm verified release no longer holds the band: the big proven one is re-picked and delivered in the walk.
  const big = rel(1, 7, 4 * GiB)
  const small = rel(2, null)
  const walked = await selectVerifiedRelease({ items: [small, big], target: {}, settings: { autoGrabSize: 'standard' }, ledger: ORDER, picker,
    inspectCandidate: async row => inspection(row, 'verified') })
  assert.deepEqual(walked.attempts.map(attempt => attempt.reason), ['availability_unproven', 'over_size_band', 'verified_delivery'])
  assert.equal(walked.result.item.infoHash, big.infoHash)
  assert.equal(walked.sizeBandHold, null)
  // Past the budget: a set-aside release whose files verified (swarm uncounted) is still re-picked, at no inspection.
  const aside = rel(3, null, 4 * GiB)
  const rest = Array.from({ length: MAX_DELIVERY_ATTEMPTS + 2 }, (_, i) => rel(10 + i))
  let inspected = 0
  const late = await selectVerifiedRelease({ items: [aside, ...rest], target: {}, settings: { autoGrabSize: 'standard' }, ledger: ORDER, picker,
    inspectCandidate: async row => { inspected++; return inspection(row, row === aside ? 'verified' : 'ambiguous') } })
  assert.equal(inspected, MAX_DELIVERY_ATTEMPTS)
  assert.equal(late.attempts.at(-1).result.item.infoHash, aside.infoHash, 'the set-aside release is re-picked after the budget')
  assert.equal(late.attempts.length, MAX_DELIVERY_ATTEMPTS + 1)
  assert.equal(late.reason, 'verified_delivery_availability_unknown')
  assert.equal(late.continuationReason, 'delivery_attempt_limit')
}

console.log('PASS size orders only: standing before size, health and resolution before size, nothing refused for its size')

// --- B1: a pinned per-show AutoGrab group is the preferred group (below SeaDex), never the last-played group; a run lock
// naming another group still is the last-played one.
{
  const { groupPreferencesFor } = await import('../common/modules/seasonal/grab/filters.js')
  const pinnedSettings = { perShow: { 77: { autoGrabGroup: 'SubsPlease' } } }
  const pinnedTarget = { anilistId: 77, groupScope: 'autograb', preferredGroup: 'SubsPlease' }
  assert.deepEqual(groupPreferencesFor(pinnedTarget, pinnedSettings), { lastPlayedGroup: '', preferredGroup: 'SubsPlease' })
  assert.deepEqual(groupPreferencesFor({ ...pinnedTarget, preferredGroup: 'Erai-raws' }, pinnedSettings),
    { lastPlayedGroup: 'Erai-raws', preferredGroup: 'SubsPlease' }, 'a run lock on another group')
  assert.deepEqual(groupPreferencesFor({ anilistId: 78, groupScope: 'autograb', preferredGroup: 'ASW' }, { perShow: {} }),
    { lastPlayedGroup: 'ASW', preferredGroup: '' }, 'a run lock with no pin')
  console.log('PASS B1: the pinned group ranks as the preferred group, a run lock as the last-played one')
}

// --- B11: the ladder stops only on a deliverable release (`stopOnDeliverable`): trusted, at the preferred resolution, through
// the user's own filters, even when the caller waives trust for its probe.
{
  const { hasAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
  const waived = { ...settings, allowUntrustedDownloads: true }
  const stop = { stopOnDeliverable: true, userSettings: settings }
  const untrusted = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1400 * MB, 40, { trusted: false })
  const lowRes = item('[SubsPlease] Cobalt Journey - 01 (720p)', 700 * MB, 40)
  const good = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1400 * MB, 40)
  assert.equal(await hasAcceptableRelease([untrusted], target, waived, {}), true, 'before: an untrusted copy ended the ladder')
  assert.equal(await hasAcceptableRelease([lowRes], target, waived, {}), true, 'before: a 720p copy ended the ladder')
  assert.equal(await hasAcceptableRelease([untrusted], target, waived, stop), false)
  assert.equal(await hasAcceptableRelease([lowRes], target, waived, stop), false)
  assert.equal(await hasAcceptableRelease([good], target, waived, stop), true)
  console.log('PASS B11: the ladder stops only on a trusted release at the preferred resolution the user\'s filters accept')
}

// --- A stronger release is never passed over for a transient failure (owner: "never download a weaker release while a better
// one has not been settled"): after a metadata timeout no weaker release delivers this poll; one of the same standing does.
{
  const { STRONGER_RELEASE_PENDING } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
  const hashOf = (n) => n.toString(16).padStart(40, '0')
  const row = (n, group) => ({ title: `${group ? `[${group}] ` : ''}Cobalt Journey - 01 [1080p]`, infoHash: hashOf(n), seeders: 30, kind: 'torrent',
    host: 'other', group })
  const picker = async (pool) => pool[0] ? { ok: true, item: pool[0], parsed: { releaseGroup: pool[0].group || '' }, pick: {} } : { ok: false, reason: 'no_acceptable_release' }
  const inspect = (timedOut) => async (r) => timedOut.includes(r.infoHash)
    ? { verification: { verdict: 'unavailable' }, fetchReason: 'metadata_timeout' }
    : { manifest: { infoHash: r.infoHash, files: [{ path: 'Cobalt Journey - 01.mkv', length: 1e9 }] }, deliverySelectedFileIndexes: [0],
        deliveryWholePackFallback: false, verification: { verdict: 'verified' } }
  const walk = (items, timedOut, ledger = ORDER) => selectVerifiedRelease({ items, target, settings, ledger, picker, inspectCandidate: inspect(timedOut) })
  const known = row(1, 'SubsPlease')
  const weaker = row(2, '')
  const held = await walk([known, weaker], [known.infoHash])
  assert.equal(held.ok, false)
  assert.equal(held.reason, STRONGER_RELEASE_PENDING)
  assert.equal(held.continuationReason, 'candidate_pool_exhausted')
  assert.deepEqual(held.attempts.map(attempt => attempt.reason), ['delivery_unavailable', STRONGER_RELEASE_PENDING])
  const before = await walk([known, weaker], [known.infoHash], WALK)
  assert.equal(before.result?.item?.infoHash, weaker.infoHash, 'before: the weaker release was delivered')
  const peer = row(3, 'Erai-raws')
  const same = await walk([known, peer], [known.infoHash])
  assert.equal(same.result?.item?.infoHash, peer.infoHash, 'a release of the same standing still delivers')
  console.log('PASS (b): no weaker release is delivered while a stronger one is unsettled; the same standing still delivers')
}

// --- B7 MKV over MP4; B8 an earlier revision hidden while its group's later one is alive; B10 an Anime Tosho listing nyaa can
// vouch for counts as trusted in the order.
{
  const { mp4Rank } = await import('../common/modules/seasonal/grab/sortEngine.js')
  assert.equal(mp4Rank({ title: '[Grp] Show - 01 [720p][AAC].mp4' }), 1)
  assert.equal(mp4Rank({ title: '[Grp] Show (BD 1280x720) [MP4 Batch]' }), 1)
  assert.equal(mp4Rank({ title: '[Grp] Show - 01 [1080p].mkv' }), 0)
  assert.equal(mp4Rank({ title: '[Grp] Show - 01 [1080p]' }), 0, 'an unlisted container counts as MKV')
  const mp4 = item('[SubsPlease] Cobalt Journey - 01 (1080p).mp4', 1200 * MB, 40)
  const mkv = item('[Erai-raws] Cobalt Journey - 01 [1080p].mkv', 1300 * MB, 40)
  assert.equal((await pick([mp4, mkv])).item.infoHash, mkv.infoHash, 'MKV before a smaller MP4 of the same standing')
  const v1 = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1300 * MB, 80)
  const v2 = item('[SubsPlease] Cobalt Journey - 01v2 (1080p)', 1400 * MB, 10)
  const bothVersions = await pick([v1, v2])
  assert.equal(bothVersions.item.infoHash, v2.infoHash, 'the later revision, though the earlier has more seeders')
  assert.ok(!bothVersions.pick.ranked.some(row => row.hash === v1.infoHash), 'the earlier revision is hidden')
  const v2dead = item('[SubsPlease] Cobalt Journey - 01v2 (1080p)', 1400 * MB, 0)
  assert.equal((await pick([v1, v2dead])).item.infoHash, v1.infoHash, 'the only live copy stays')
  const listed = item('[Zxqvw] Cobalt Journey - 01 [1080p]', 1200 * MB, 40, { trusted: false, host: 'nyaa',
    animetoshoListed: true, guid: 'https://nyaa.si/view/123', link: 'https://nyaa.si/download/123.torrent' })
  const plain = item('[Qwzxv] Cobalt Journey - 01 [1080p]', 1200 * MB, 40, { trusted: false })
  // One trust rule (owner 2026-11-03): an Anime Tosho listing is no trust signal; a group the user trusts by name is.
  const { setTrustedGroups } = await import('../common/modules/seasonal/grab/listedTrust.js')
  const untrustedRanked = await pick([plain, listed])
  assert.equal(untrustedRanked.pick.ranked.find(row => row.hash === listed.infoHash)?.trusted, false, 'a listing alone is not trusted')
  setTrustedGroups(['Zxqvw'])
  try {
    const trustRanked = await pick([plain, listed])
    assert.equal(trustRanked.pick.ranked.find(row => row.hash === listed.infoHash)?.trusted, true, 'a trusted group counts as trusted in the order')
    assert.equal(trustRanked.pick.ranked.find(row => row.hash === plain.infoHash)?.trusted, false)
  } finally {
    setTrustedGroups([])
  }
  console.log('PASS B7/B8/B10: MKV over MP4, earlier revisions hidden while a live later one exists, trusted groups trusted in the order')
}

// --- A pack measured above the ceiling whose files did not verify is not set aside (it can never be delivered), so it never keeps
// a pass alive that a later release must wait behind (Kyoukai no Kanata #0: two unproven packs over the ceiling kept the RAW pass,
// and its one verified release, out of reach).
{
  const hashOf = (n) => n.toString(16).padStart(40, '0')
  const pack = { title: '[MTBB] Show (BD 1080p)', infoHash: hashOf(1), seeders: 30, kind: 'torrent', host: 'other' }
  const raw = { title: '[BKT] Show #0 [720p ITA]', infoHash: hashOf(2), seeders: 1, kind: 'torrent', host: 'other' }
  const pools = []
  const picker = async (pool, _t, _s, ledger) => {
    pools.push({ hashes: pool.map(row => row.infoHash), over: ledger?.selectedFilesOverBand || [] })
    const next = pool[0]
    return next ? { ok: true, item: next, parsed: { releaseGroup: '' },
      pick: next === pack ? { selectedFilesSize: { ceiling: 'standard', units: 'megabytes', episodeMinutes: 24, pending: false } } : {} }
      : { ok: false, reason: 'no_acceptable_release' }
  }
  const inspect = async (row) => ({ manifest: { infoHash: row.infoHash, files: [{ path: 'Show - 01.mkv', length: row === pack ? 9e9 : 4e8 }] },
    deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: row === pack ? 'ambiguous' : 'verified' } })
  const walked = await selectVerifiedRelease({ items: [pack, raw], target: {}, settings: { autoGrabSize: 'standard' }, ledger: ORDER, picker, inspectCandidate: inspect })
  assert.deepEqual(walked.attempts.map(attempt => attempt.reason), ['over_size_band', 'verified_delivery'])
  assert.deepEqual(pools[1], { hashes: [raw.infoHash], over: [] }, 'the unproven pack leaves the pool and no ledger names it')
  assert.equal(walked.result.item.infoHash, raw.infoHash)
  console.log('PASS: an unverified pack over the ceiling is not set aside, so it never holds a later release back')
}

// --- A5 (walk v19, `holdEveryWeaker`): a transient failure holds back every release the picker's comparator ranks below the
// unsettled one, not only one of lower standing; a release it cannot tell from it still delivers.
{
  const { STRONGER_RELEASE_PENDING } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
  const hashOf = (n) => n.toString(16).padStart(40, '0')
  const row = (n, group, seeders, title = `[${group}] Cobalt Journey - 01 [1080p]`) => ({ title, infoHash: hashOf(n), seeders, kind: 'torrent',
    host: 'other', group, size: 1200 * MB })
  const picker = async (pool) => pool[0] ? { ok: true, item: pool[0], parsed: { releaseGroup: pool[0].group || '' }, pick: {} } : { ok: false, reason: 'no_acceptable_release' }
  const inspect = (timedOut) => async (r) => timedOut.includes(r.infoHash)
    ? { verification: { verdict: 'unavailable' }, fetchReason: 'metadata_timeout' }
    : { manifest: { infoHash: r.infoHash, files: [{ path: 'Cobalt Journey - 01.mkv', length: 1e9 }] }, deliverySelectedFileIndexes: [0],
        deliveryWholePackFallback: false, verification: { verdict: 'verified' } }
  const HOLD = { ...ORDER, holdEveryWeaker: true }
  const walk = (items, timedOut, ledger) => selectVerifiedRelease({ items, target, settings, ledger, picker, inspectCandidate: inspect(timedOut) })
  // Same standing (both known groups, same resolution), but the timed-out release is ranked higher on its swarm.
  const strong = row(1, 'SubsPlease', 200)
  const weakerPeer = row(2, 'Erai-raws', 8)
  const v17 = await walk([strong, weakerPeer], [strong.infoHash], ORDER)
  assert.equal(v17.result?.item?.infoHash, weakerPeer.infoHash, 'v17: the same standing delivered')
  const held = await walk([strong, weakerPeer], [strong.infoHash], HOLD)
  assert.equal(held.ok, false)
  assert.equal(held.reason, STRONGER_RELEASE_PENDING)
  assert.deepEqual(held.attempts.map(attempt => attempt.reason), ['delivery_unavailable', STRONGER_RELEASE_PENDING])
  // A release the comparator cannot tell from the unsettled one (same group standing, same title shape and swarm) still delivers.
  const twin = row(3, 'SubsPlease', 200)
  const tie = await walk([strong, twin], [strong.infoHash], HOLD)
  assert.equal(tie.result?.item?.infoHash, twin.infoHash, 'a tie is no weaker')
  // Nothing timed out: the walk delivers as before.
  const plain = await walk([weakerPeer], [], HOLD)
  assert.equal(plain.result?.item?.infoHash, weakerPeer.infoHash)
  console.log('PASS A5: after a transient failure every weaker release is held; a tie still delivers')
}

// --- B11 (`stopOnLiveInBand`): the ladder stops only on a counted live swarm of known size within the setting.
{
  const { hasAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
  const waived = { ...settings, allowUntrustedDownloads: true }
  const stop = { stopOnDeliverable: true, userSettings: settings }
  const strict = { ...stop, stopOnLiveInBand: true }
  const uncounted = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1400 * MB, null)
  const unknownSize = item('[SubsPlease] Cobalt Journey - 01 (1080p)', null, 40)
  const tooBig = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 2600 * MB, 40)
  const good = item('[SubsPlease] Cobalt Journey - 01 (1080p)', 1400 * MB, 40)
  assert.equal(await hasAcceptableRelease([uncounted], target, waived, stop), true, 'before: an uncounted swarm ended the ladder')
  assert.equal(await hasAcceptableRelease([unknownSize], target, waived, stop), true, 'before: an unknown size ended the ladder')
  assert.equal(await hasAcceptableRelease([uncounted], target, waived, strict), false)
  assert.equal(await hasAcceptableRelease([unknownSize], target, waived, strict), false)
  assert.equal(await hasAcceptableRelease([tooBig], target, waived, strict), false)
  assert.equal(await hasAcceptableRelease([good], target, waived, strict), true)
  console.log('PASS B11 v45: the ladder stops only on a counted live swarm of known size within the setting')
}
