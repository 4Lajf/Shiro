// Releases above the size setting are ranked last, not shut out (verified-selection-v15 / benchmark profile
// all_content_verified_selection_v23). Ported from the duplicate branch claude/auto-oversized-walk-2b240b (9a509703) to this
// branch's rule: the flag is `oversizeWalkProof`, doubted rows are a last tier, and the RAW-pass opt-out shuts nothing under it. Owner, 2026-10-29: "big releases should be de-prioritized based on the user settings
// but not excluded completely".
//
// Under the verified walk (`oversizeWalkProof`) the picker ranks a torrent the listing verifier only doubts in a last tier,
// after the listing-verified oversized rows, and the walk's manifest check proves or refuses it as it does an in-band row. A caller that delivers without that
// check keeps the listing-verified gate.
//
// Every target, candidate and file list below is real, from the full-9a17c728 live run (scripts/oversized-walk.fixture.json):
// - Issho ni H Shiyo: the walk verified the [Abysswalker] pack, refused it only because its selected file `01-03` is three
//   episodes in one 2 GiB file, tried the in-band RAW rows, then ended `over_size_band` without going back to it: the RAW pass
//   kept the oversized tier shut (`fallbackLanguageOversize: false`) although the walk had reached that pack in band in that pass.
// - Megazone 23: the [MrManager] (1985) BDRemux, an oversized pack the listing verifier doubts and whose files read ambiguous.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pickAcceptableRelease, listingVerified, listingRefusal, adultTrackerRow, ADULT_TRACKER_UNPROVEN } from '../common/modules/seasonal/grab/pick.js'
import { selectVerifiedRelease, VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { judgeModalResults } from '../common/modules/seasonal/grab/modalJudge.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'

const fixture = JSON.parse(readFileSync(new URL('./oversized-walk.fixture.json', import.meta.url), 'utf8'))
const settings = (patch = {}) => ({ ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: true, autoGrabSize: 'standard',
  usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false }, ...patch })
// AutoGrab's delivery ledger with streamed download on, and the same ledger as profile v18 recorded it.
const WALK = { packSizeBySelectedFiles: true, oversizeWalkProof: true }
const V18 = { packSizeBySelectedFiles: true }

const show = id => {
  const { target, rows } = fixture.shows[id]
  return { target, rows: rows.map(row => ({ ...row, item: { ...row.item } })) }
}
// The real manifest inspection over the real file list, as the walk's inspector returns it.
const inspector = (target, rows, log = []) => async item => {
  log.push(item.infoHash)
  const row = rows.find(row => row.item.infoHash === item.infoHash)
  // The torrent's own name, where the fixture records it (a one-file torrent is judged by it).
  const manifest = { infoHash: item.infoHash, ...(row.name ? { name: row.name } : {}), files: row.files }
  const inspected = manifestInspection({ ...item }, target, manifest)
  return { manifest, deliveryPlan: inspected.delivery.deliveryPlan, deliverySelectedFileIndexes: inspected.delivery.selectedFileIndexes,
    deliveryWholePackFallback: inspected.delivery.wholePackFallback, verification: inspected.verification }
}
const walkOf = (target, rows, ledger, patch = {}, log = []) => selectVerifiedRelease({ items: rows.map(row => ({ ...row.item })), target,
  settings: settings(patch), ledger, inspectCandidate: inspector(target, rows, log) })
const reasons = walk => walk.attempts.map(attempt => [attempt.result.item.title.slice(0, 24), attempt.reason])

assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v21')

// --- The real files decide as they did live: only the [Abysswalker] pack verifies, and the listing verifier proves none
// of the RAW rows (its own pack included).
const issho = show('7730')
const abyss = issho.rows.find(row => row.item.title.startsWith('[Abysswalker]'))
{
  for (const row of issho.rows) {
    const inspected = await inspector(issho.target, issho.rows)(row.item)
    assert.equal(inspected.verification.verdict, row.recorded.verdict, row.item.title)
  }
  assert.equal(listingVerified(abyss.item, issho.target), false, 'the listing verifier only doubts the pack its files prove')
  assert.equal(abyss.item.fallbackLanguage, true, 'a RAW-pass row')
}

// --- Issho ni H Shiyo: the verified oversized delivery wins once the in-band options are gone.
{
  const log = []
  const walk = await walkOf(issho.target, issho.rows, WALK, {}, log)
  assert.equal(walk.ok, true, walk.reason)
  assert.equal(walk.reason, 'verified_delivery')
  assert.equal(walk.result.item.infoHash, abyss.item.infoHash)
  const abyssAttempts = walk.attempts.filter(attempt => attempt.result.item.infoHash === abyss.item.infoHash)
  assert.deepEqual(abyssAttempts.map(attempt => attempt.reason), ['over_size_band', 'verified_delivery'],
    'refused for its selected file in band, then taken as the oversized fallback')
  assert.equal(abyssAttempts[0].selectedFilesSize.status, 'over_band')
  assert.equal(walk.attempts.at(-1), abyssAttempts[1], 'the last option, after every in-band row')
  assert.equal(new Set(walk.attempts.slice(0, -1).map(attempt => attempt.result.item.infoHash)).size, issho.rows.length,
    'every in-band row was tried first')
  assert.equal(walk.result.pick.sizeFallback.bytesPerEpisode, abyss.files[0].length, 'ordered and reported by its measured download')
  assert.equal(log.filter(hash => hash === abyss.item.infoHash).length, 1, 'no second inspection of the pack')

  // The live outcome, replayed under profile v18's ledger: the RAW pass kept the tier shut and the walk ended over_size_band.
  const v18 = await walkOf(issho.target, issho.rows, V18)
  assert.equal(v18.ok, false)
  assert.equal(v18.reason, 'over_size_band')
  assert.deepEqual(v18.attempts.filter(attempt => attempt.result.item.infoHash === abyss.item.infoHash).map(attempt => attempt.reason),
    ['over_size_band'])
}

// --- An ambiguous oversized pack proven by its manifest: the same [Abysswalker] pack under Mini (396 MiB per 19-minute
// episode), streamed download off, so the whole 4.8 GiB torrent is the measure and no pack tier runs.
{
  const target = issho.target
  const alone = [abyss]
  const picked = await pickAcceptableRelease(alone.map(row => ({ ...row.item })), target, settings({ autoGrabSize: 'mini' }),
    { oversizeWalkProof: true })
  assert.equal(picked.ok, true, picked.reason)
  assert.ok(picked.pick.sizeFallback, 'admitted for the walk to prove')
  assert.equal(picked.pick.selectedFilesSize, undefined)
  const walk = await walkOf(target, alone, { oversizeWalkProof: true }, { autoGrabSize: 'mini' })
  assert.deepEqual(reasons(walk), [['[Abysswalker] Issho ni H', 'verified_delivery']])
  assert.equal(walk.ok, true)
  assert.ok(walk.result.pick.sizeFallback, 'delivered as the oversized fallback, with its evidence')
  // Without the walk's proof the listing gate stands: refused, never inspected.
  const strict = await selectVerifiedRelease({ items: alone.map(row => ({ ...row.item })), target, settings: settings({ autoGrabSize: 'mini' }),
    ledger: {}, inspectCandidate: async () => { throw new Error('an unverified oversized row is never inspected without the walk flag') } })
  assert.equal(strict.ok, false)
  assert.equal(strict.reason, 'over_size_band')
}

// --- An ambiguous oversized pack refused by its manifest: Megazone 23's [MrManager] (1985) BDRemux (12.4 GiB, 81 minutes).
const megazone = show('1935')
{
  const { target, rows } = megazone
  const [mrManager] = rows
  assert.equal(listingVerified(mrManager.item, target), false)
  for (const ledger of [WALK, { oversizeWalkProof: true }]) {
    const log = []
    const walk = await walkOf(target, rows, ledger, {}, log)
    assert.equal(walk.ok, false, JSON.stringify(ledger))
    assert.equal(walk.result, null, 'nothing delivered')
    assert.deepEqual(log, [mrManager.item.infoHash], 'inspected once, and only because the walk proves what it picks')
    assert.ok(walk.attempts.every(attempt => attempt.decision !== 'accepted'))
    assert.ok(walk.attempts.some(attempt => attempt.inspection?.verification?.verdict === 'ambiguous'), 'its files read ambiguous')
  }
}

// --- Guards: who may take an unverified oversized row, and which rows never qualify.
{
  const { target, rows } = megazone
  const row = { ...rows[0].item }
  const pick = (items, ledger, patch = {}) => pickAcceptableRelease(items, target, settings(patch), ledger)
  // A caller that delivers without the walk's manifest check (no flag): the listing-verified gate, unchanged. (With
  // `packSizeBySelectedFiles` the pack is a pack-tier row instead, which the walk measures by its files as before.)
  for (const ledger of [{}, { oversizeFallback: true }, { sizeBandUnits: 'binary' }]) {
    const strict = await pick([{ ...row }], ledger)
    assert.equal(strict.ok, false, JSON.stringify(ledger))
    assert.equal(strict.reason, 'over_size_band')
    assert.ok(strict.skips.some(skip => skip.reason === 'over_size_band' && skip.hash === row.infoHash))
  }
  // Under the walk flag: an NZB downloads every file unchecked, and a hashless torrent cannot be inspected.
  // (Usenet on and `nzbFilesPending`, as production ranks an NZB the screen has yet to read: the same post in band is taken.)
  const usenet = { usenet: { enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'fixture', preferDelivery: 'auto' } }
  const nzb = size => [{ ...row, kind: 'nzb', size, link: 'http://indexer.invalid/nzb/1' }]
  assert.equal((await pick(nzb('4.0 GiB'), { oversizeWalkProof: true, nzbFilesPending: true }, usenet)).item?.kind, 'nzb')
  assert.equal((await pick(nzb(row.size), { oversizeWalkProof: true, nzbFilesPending: true }, usenet)).reason, 'over_size_band')
  assert.equal((await pick([{ ...row, infoHash: '' }], { oversizeWalkProof: true })).reason, 'over_size_band')
  // A held band (or the per-call opt-out) still shuts the whole tier.
  assert.equal((await pick([{ ...row }], { oversizeWalkProof: true, oversizeFallback: false })).reason, 'over_size_band')
  const taken = await pick([{ ...row }], { oversizeWalkProof: true })
  assert.equal(taken.ok, true)
  assert.ok(taken.pick.sizeFallback)
  // A release the walk measured above the ceiling whose manifest did NOT verify was read already: never pending again.
  const hash = row.infoHash
  const measuredUnproven = await pick([{ ...row }], { ...WALK, selectedFilesOverBand: [hash], selectedFilesBytesPerEpisode: { [hash]: 12861153961 } })
  assert.equal(measuredUnproven.reason, 'over_size_band')
}

// --- The RAW-pass opt-out shuts nothing under walk proof: the RAW pass ranks as any pass does, in band (and the pack tier,
// measured by its selected files) before the oversized rows.
{
  const { target } = issho
  const hash = abyss.item.infoHash
  const measured = { selectedFilesOverBand: [hash], selectedFilesVerified: [hash], selectedFilesBytesPerEpisode: { [hash]: abyss.files[0].length } }
  // A bigger RAW pack nobody proved (the Suzuran row, at 9.9 GiB for its six episodes): smaller per episode than the measured download.
  const otherRaw = { ...issho.rows.find(row => row.item.title.includes('Suzuran')).item, infoHash: 'ab'.repeat(20), size: '9.9 GiB' }
  const pool = () => [{ ...abyss.item }, { ...otherRaw }]
  const v18 = await pickAcceptableRelease(pool(), target, settings(), { ...V18, ...measured, fallbackLanguageOversize: false })
  assert.equal(v18.reason, 'over_size_band', 'profile v18 replays its recorded refusal')
  // The unproven pack is offered first by the pack tier, ahead of the oversized fallback, for the walk to measure by its
  // selected files; with or without the opt-out.
  for (const ledger of [{ ...WALK, ...measured, fallbackLanguageOversize: false }, { ...WALK, ...measured }]) {
    const open = await pickAcceptableRelease(pool(), target, settings(), ledger)
    assert.equal(open.item.infoHash, otherRaw.infoHash, JSON.stringify(Object.keys(ledger)))
    assert.equal(open.pick.selectedFilesSize.pending, true)
    assert.equal(open.pick.sizeFallback, undefined)
  }
  // Without it, the walk-verified release is the oversized fallback.
  const alone = await pickAcceptableRelease([{ ...abyss.item }], target, settings(), { ...WALK, ...measured, fallbackLanguageOversize: false })
  assert.equal(alone.item.infoHash, hash)
  assert.ok(alone.pick.sizeFallback)
  // Streamed download off (no pack tier, and the [Abysswalker] pack in band by its listing): alone, it joins the oversized tier
  // for the walk to check.
  const whole = await pickAcceptableRelease([{ ...otherRaw }], target, settings(), { oversizeWalkProof: true })
  assert.equal(whole.item.infoHash, otherRaw.infoHash)
  assert.ok(whole.pick.sizeFallback)
}

// --- The adult tracker for a work AniList does not mark adult: the listing must prove it, the files cannot. Kokuhaku (AniList
// 101086, a one-minute horror ONA, `mediaIsAdult: false`) was delivered `[SakuraCircle] Kokuhaku...... - 01`, a 141 MiB adult DVD
// of another work, from the walk-proof tier: its listing only doubted, its one file named `Kokuhaku...... - 01` verified.
const kokuhaku = show('101086')
{
  const { target, rows } = kokuhaku
  const [row] = rows
  assert.equal(target.mediaIsAdult, false)
  assert.equal(row.item.host, 'sukebei')
  assert.equal(adultTrackerRow(row.item), true)
  assert.equal(listingVerified(row.item, target), false)
  // Why the files could not refuse it: the torrent's own name drops the listing's native subtitle, and the real inspection
  // verifies its one file on `Kokuhaku` plus `- 01`.
  assert.equal((await inspector(target, rows)(row.item)).verification.verdict, 'verified')
  assert.equal(listingRefusal(row.item, target), ADULT_TRACKER_UNPROVEN)
  for (const ledger of [WALK, { oversizeWalkProof: true }, {}]) {
    const log = []
    const walk = await walkOf(target, rows, ledger, {}, log)
    assert.equal(walk.ok, false, JSON.stringify(ledger))
    assert.equal(walk.result, null)
    assert.deepEqual(log, [], 'never inspected')
  }
  const picked = await pickAcceptableRelease(rows.map(r => ({ ...r.item })), target, settings({ autoGrabSize: '' }), {})
  assert.equal(picked.ok, false, 'refused in band too, without a size ceiling')
  // Guards. The same row for a work AniList marks adult (or Hentai) is delivered as before, on its files.
  for (const adult of [{ mediaIsAdult: true }, { mediaGenres: ['Hentai'] }]) {
    const walk = await walkOf({ ...target, ...adult }, rows, WALK)
    assert.equal(walk.ok, true, JSON.stringify(adult))
    assert.equal(walk.result.item.infoHash, row.item.infoHash)
  }
  // A target that does not state the flag (older callers) is not judged by it.
  const { mediaIsAdult, ...unflagged } = target
  assert.equal(listingRefusal(row.item, unflagged), null)
  // A sukebei row whose listing proves the target is taken for a non-adult work (the escalation's own purpose).
  const saga = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0,
    latestAired: 12, episodes: 12, behind: 0, seasonHint: 1, format: 'TV', duration: 24, mediaIsAdult: false, mediaGenres: ['Action'] }
  const proven = { title: '[Over] Example Saga - 01 (1080p)', seeders: 9, trusted: true, size: 2500e6, infoHash: 'cd'.repeat(20), host: 'sukebei',
    guid: 'https://sukebei.nyaa.si/view/2', link: '' }
  assert.equal(listingVerified(proven, saga), true)
  assert.equal(listingRefusal(proven, saga), null)
  const mz = megazone.target
  assert.equal(mz.mediaIsAdult, false)
  assert.equal(listingRefusal({ ...megazone.rows[0].item, host: 'sukebei' }, mz), ADULT_TRACKER_UNPROVEN, 'a doubted pack on sukebei is not')
  assert.equal(listingRefusal({ ...megazone.rows[0].item }, mz), null, 'the same doubted pack on nyaa is settled by its files, as before')
  assert.equal(adultTrackerRow({ host: 'nyaa', guid: 'https://sukebei.nyaa.si/view/1' }), true, 'a sukebei listing however the row was found')
  assert.equal(adultTrackerRow({ host: 'nyaa', guid: 'https://nyaa.si/view/1' }), false)
}

// --- The search modal judges Kokuhaku at the picker's strictness (owner audit I1/I2): the row is not ranked there, it is shown in
// "Possibly inaccurate" (`MODAL_IDENTITY_UNPROVEN`), never hidden; for a work AniList marks adult it is listed.
{
  const { target, rows } = kokuhaku
  const modalSettings = { trustedFirst: true, allowRemake: true, groups: [], blacklistGroups: [], resolution: '' }
  const modalRows = async (t) => judgeModalResults(rows.map(r => ({ ...r.item })), t, modalSettings, { usenetOn: false })
  const shown = (await modalRows(target)).find(r => r.hash === rows[0].item.infoHash)
  assert.ok(shown, 'shown, not hidden')
  assert.equal(shown.possibleMatch, true, 'in "Possibly inaccurate", not the ranked list')
  assert.equal(shown.rejectReason, ADULT_TRACKER_UNPROVEN)
  const adult = (await modalRows({ ...target, mediaIsAdult: true })).find(r => r.hash === rows[0].item.infoHash)
  assert.ok(adult && !adult.possibleMatch, 'listed for an adult work')
}

// --- Production and the benchmark pass the flag on every ledger that feeds the walk; no preflight pick opens the tier (the Wave E
// preflight went with the extended sources).
{
  const client = readFileSync(new URL('../common/modules/seasonal/grab/client.js', import.meta.url), 'utf8')
  assert.equal(client.match(/oversizeWalkProof: true/g)?.length, 3, 'cascade, probe retry and delivery ledgers')
  const audit = readFileSync(new URL('../.local/scripts/library-search-audit.mjs', import.meta.url), 'utf8')
  assert.equal(audit.match(/oversizeWalkProof: true/g)?.length, 2, 'the probe cascade and the walk ledger')
  assert.ok(audit.includes("const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v97'"))
  const cascade = readFileSync(new URL('../common/modules/seasonal/grab/cascadeSearch.js', import.meta.url), 'utf8')
  // The cascade runs one pick, the final one; the Wave E preflight (its oversize opt-out) is gone with TsukiHime and Torrentio.
  assert.ok(!/oversizeFallback: false/.test(cascade) && !/waveEGateEvidence|cloneItemsForPickPreflight/.test(cascade))
  assert.equal(cascade.match(/await pickAcceptableRelease\(/g)?.length, 1, 'one pick in the cascade')
}

console.log('PASS oversized walk: releases above the size setting ranked last, proven by the walk\'s manifest check')
