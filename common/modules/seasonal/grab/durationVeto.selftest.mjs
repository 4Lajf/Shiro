// The duration veto (durationVeto.js) over recorded full-9a17c728 PASS deliveries, measured 2026-11-01 (session file-content-evidence).
//
// Fixtures: the target's AniList length, count and format, the torrent's file list, the selected file, and AnimeTosho's exact-hash
// record of that torrent reduced to each file's name, size and MediaInfo Duration line.
// - Vetoed (each a wrong delivery, model-judged): 10177 DD Hokuto no Ken (2011, 3-minute shorts) <- the 2013 series' 24-minute batch
//   file 01 (W4 of the PASS precision audit); 159730 COLORs (a 4-minute music film) <- `[ASW] Opus.COLORs - 01`; 121043 Hensuki▽
//   (1-minute shorts) <- the TV series' S01E01; 11663 Hakuouki OVA (2011, 6 minutes) <- Erai-raws' 2021 OVA 01; 111137 WAVE!! Surfing
//   Yappe!! (the films) <- the TV series' S01E01.
// - Kept: compilations of the target's own episodes (Saiki K. S1E01 = five 5-minute shorts; Pleiades ONA `01-04`; Tamayura `E01 +
//   E02`; AniKuri15 in one file; Hanoka DVD 01), a film file holding two films (Date A Bullet), catalog lengths that disagree with
//   the file by under 3x (Gargantia OVA, Mewtwo Returns, Amagami SS short animations, Parasite Dolls, Abashiri Ikka), the only
//   surviving 16-minute fragment of the 2007 JoJo Phantom Blood film (its name numbers no episode), and ten random deliveries whose
//   length fits.
// - Unread: Spider Riders 01v2.avi, whose header states 6,000 minutes for 337 MB (8 kb/s): a broken length, not the file's.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  DURATION_CONFLICT, DURATION_REFERENCE_VERSION, applyDurationVeto, fetchDurationReference, mediainfoDurationMinutes,
  needsDurationReference, readDurationVeto
} from './durationVeto.js'
import { ANIMETOSHO_CATALOG_REFERENCE_VERSION } from './catalogReference.js'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/durationVeto.fixtures.json', import.meta.url), 'utf8'))
const url = hash => `https://feed.animetosho.net/json?show=torrent&hash=${hash}`
const receipt = (hash, record) => ({ version: DURATION_REFERENCE_VERSION, url: url(hash), status: 'fetched', json: JSON.stringify(record), sha256: '0'.repeat(64) })

// MediaInfo states lengths in several spellings; `23mn 54s` (older MediaInfo) is 17% of recorded files.
assert.equal(mediainfoDurationMinutes('General\nDuration                                 : 23mn 54s'), 23.9)
assert.equal(mediainfoDurationMinutes('General\nDuration : 24 min 10 s\n\nVideo\nDuration : 3 min'), 24 + 10 / 60)
assert.equal(mediainfoDurationMinutes('General\nDuration : 1 h 30 min'), 90)
assert.equal(mediainfoDurationMinutes('General\nDuration : 54 s 500 ms'), 54.5 / 60)
assert.equal(mediainfoDurationMinutes('General\nDuration : 00:23:54.000'), 23.9)
assert.equal(mediainfoDurationMinutes('General\nFormat : Matroska\n\nVideo\nDuration : 24 min'), null, 'only the General section')
assert.equal(mediainfoDurationMinutes(null), null)

for (const fixture of fixtures) {
  const { target, manifest, selected, record, infoHash, expect, id, title } = fixture
  const candidate = { infoHash }
  assert.equal(needsDurationReference(candidate, target, manifest, { verdict: 'verified' }, selected), true, `${id} ${title}: asks`)
  const veto = readDurationVeto(receipt(infoHash, record), candidate, target, manifest, selected)
  const kept = expect === 'consistent' || expect === 'unavailable'
  if (kept) assert.equal(veto.status, expect, `${id} ${title}: kept (${JSON.stringify(veto)})`)
  else assert.deepEqual([veto.status, veto.kind], ['contradicted', expect], `${id} ${title}: vetoed (${JSON.stringify(veto)})`)
  const verification = applyDurationVeto({ verdict: 'verified', conflicts: [], uncertainties: [] }, receipt(infoHash, record), candidate, target, manifest, selected)
  assert.equal(verification.verdict, kept ? 'verified' : 'contradicted', `${id}: verdict`)
  if (!kept) assert.deepEqual(verification.conflicts, [DURATION_CONFLICT], `${id}: conflict`)
}

// Every doubt leaves the delivery as it was.
const [w4] = fixtures.filter(fixture => fixture.id === 10177)
const w4Candidate = { infoHash: w4.infoHash }
const w4Read = (reference, overrides = {}) => readDurationVeto(reference, w4Candidate, { ...w4.target, ...overrides.target },
  overrides.manifest || w4.manifest, overrides.selected || w4.selected).status
assert.equal(w4Read(receipt(w4.infoHash, w4.record)), 'contradicted')
assert.equal(w4Read(receipt(w4.infoHash, { ...w4.record, info_hash: 'f'.repeat(40) })), 'unavailable', 'another torrent\'s record')
assert.equal(w4Read(receipt(w4.infoHash, { ...w4.record, deleted: true })), 'unavailable', 'a deleted record')
assert.equal(w4Read({ ...receipt(w4.infoHash, w4.record), status: 'unavailable', reason: 'http_404', json: undefined }), 'unavailable')
assert.equal(w4Read({ ...receipt(w4.infoHash, w4.record), json: '{' }), 'unavailable', 'malformed body')
assert.equal(w4Read({ ...receipt(w4.infoHash, w4.record), version: ANIMETOSHO_CATALOG_REFERENCE_VERSION }), 'unavailable', 'another receipt kind')
assert.equal(w4Read({ ...receipt(w4.infoHash, w4.record), url: url('f'.repeat(40)) }), 'unavailable', 'another torrent\'s URL')
assert.equal(w4Read(receipt(w4.infoHash, { ...w4.record, files: w4.record.files.map(file => ({ ...file, size: file.size + 1 })) })), 'unavailable',
  'no listed file of the selected file\'s size')
assert.equal(w4Read(receipt(w4.infoHash, { ...w4.record, files: w4.record.files.map(file => ({ ...file, info: { mediainfo: 'General' } })) })), 'unavailable',
  'no stated length')
assert.equal(w4Read(receipt(w4.infoHash, w4.record), { target: { duration: undefined } }), 'unavailable', 'no AniList length')
assert.equal(w4Read(receipt(w4.infoHash, w4.record), { target: { episodes: null } }), 'consistent', 'an unknown count bounds no compilation')
assert.equal(w4Read(receipt(w4.infoHash, w4.record), { selected: [w4.selected[0], w4.selected[0] + 1] }), 'unavailable', 'two selected files')
const w4Ask = (verification, selected = w4.selected, target = w4.target, manifest = w4.manifest) =>
  needsDurationReference(w4Candidate, target, manifest, verification, selected)
assert.equal(w4Ask({ verdict: 'ambiguous' }), false, 'only a verified delivery')
assert.equal(w4Ask({ verdict: 'verified' }, [0, 1]), false, 'only one selected file')
assert.equal(w4Ask({ verdict: 'verified' }, w4.selected, { ...w4.target, duration: 0 }), false, 'only a target with a length')
assert.equal(w4Ask({ verdict: 'verified' }, w4.selected, w4.target, { ...w4.manifest, infoHash: 'f'.repeat(40) }), false, 'only the candidate\'s torrent')
const ambiguous = { verdict: 'ambiguous', conflicts: [], uncertainties: ['delivery_selected_no_files'] }
assert.equal(applyDurationVeto(ambiguous, receipt(w4.infoHash, w4.record), w4Candidate, w4.target, w4.manifest, w4.selected), ambiguous,
  'a veto never touches an unproven delivery')

// The catalog reference's own AnimeTosho record stands in; otherwise one GET of the same URL, its failure a visible receipt.
const catalog = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION, url: url(w4.infoHash), status: 'fetched', json: JSON.stringify(w4.record), sha256: 'a'.repeat(64) }
const reused = await fetchDurationReference(w4Candidate, catalog, { fetchImpl: () => { throw new Error('must not fetch') } })
assert.deepEqual(reused, { version: DURATION_REFERENCE_VERSION, url: url(w4.infoHash), status: 'fetched', json: catalog.json, sha256: catalog.sha256 })
const body = new TextEncoder().encode(JSON.stringify(w4.record))
const serve = async (asked) => {
  assert.equal(asked, url(w4.infoHash))
  return { status: 200, url: asked, body: new Blob([body]).stream() }
}
const fetched = await fetchDurationReference(w4Candidate, null, { fetchImpl: serve })
assert.equal(fetched.status, 'fetched')
assert.equal(fetched.version, DURATION_REFERENCE_VERSION)
assert.match(fetched.sha256, /^[a-f\d]{64}$/)
assert.equal(readDurationVeto(fetched, w4Candidate, w4.target, w4.manifest, w4.selected).status, 'contradicted')
const failed = await fetchDurationReference(w4Candidate, null, { fetchImpl: async (asked) => ({ status: 404, url: asked, body: null }) })
assert.deepEqual(failed, { version: DURATION_REFERENCE_VERSION, url: url(w4.infoHash), status: 'unavailable', reason: 'http_404' })
assert.equal(await fetchDurationReference({ infoHash: 'nope' }, null, { fetchImpl: () => { throw new Error('must not fetch') } }), null)

// Through the inspection: the 2013 DD Hokuto no Ken entry keeps its own batch file; the same file read for an entry of 3-minute
// episodes is contradicted and refused.
const guards = JSON.parse(fs.readFileSync(new URL('./fixtures/sharedFileGuards.fixtures.json', import.meta.url), 'utf8'))
const owner = guards.ddHokuto2013
const ownerFiles = owner.manifest.files.map(file => ({
  filename: file.path,
  size: file.length,
  info: { mediainfo: 'General\nDuration : 23 min 54 s' }
}))
const ownerRecord = { info_hash: owner.manifest.infoHash, deleted: false, files: ownerFiles }
const ownerReceipt = receipt(owner.manifest.infoHash, ownerRecord)
const inspect = (target) => {
  const plain = manifestInspection(owner.candidate, target, owner.manifest, { catalogReference: owner.catalogReference })
  assert.equal(plain.verification.verdict, 'verified', 'the owner verifies by its name')
  assert.equal(needsDurationReference(owner.candidate, target, owner.manifest, plain.verification, plain.delivery.selectedFileIndexes), true)
  const options = { catalogReference: owner.catalogReference, durationReference: ownerReceipt }
  const inspection = manifestInspection(owner.candidate, target, owner.manifest, options)
  const classified = {
    manifest: owner.manifest,
    verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes,
    deliveryWholePackFallback: inspection.delivery.wholePackFallback
  }
  return { inspection, verdict: classifyDeliveryInspection(classified) }
}
assert.equal(inspect({ ...owner.target, duration: 24 }).verdict, 'accepted', 'a fitting length changes nothing')
const shorts = inspect({ ...owner.target, duration: 3, episodes: 12 })
assert.equal(shorts.verdict, 'rejected')
const batchMinutes = Math.round(23.9 * ownerFiles.filter(file => /\.mkv$/.test(file.filename)).length)
const expected = { status: 'contradicted', kind: 'long', minutes: 23.9, length: 3, folderMinutes: batchMinutes }
assert.deepEqual(shorts.inspection.verification.durationVeto, expected)

console.log(`durationVeto selftest: ok (${fixtures.length} recorded deliveries)`)
