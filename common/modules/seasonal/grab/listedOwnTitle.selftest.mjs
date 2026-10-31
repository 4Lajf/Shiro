// A release listing an own title of the target whole beside the head its first name states (`listedOwnTitle` in benchmarkVerifier.js),
// and the torrent's only video stating that listing's `SxxEyy` slot under the parent's name and year.
//
// Fixture: the full-9a17c728 probe's target for 376 Elfen Lied: Tooriame nite (the OVA; PARENT 226 Elfen Lied, TV 2004), the search row
// and the torrent's own file list. `[JOHNTiTOR] Elfen Lied S00E01 v3 (BD 1080p) | Elfen Lied OVA | Elfen Lied: Just How Did the Young
// Girl Arrive at Those Feelings?` holds `Elfen.Lied.2004.S00E01.In.the.Passing.Rain...mkv`, the OVA (owner case, pass-refusal audit S037).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { verifyBenchmarkCandidate } from './benchmarkVerifier.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/listedOwnTitle.fixtures.json', import.meta.url), 'utf8'))
const elfen = fixtures.elfenLiedJohnTitor
const inspect = ({ target, candidate, manifest, catalogReference }) => {
  const inspection = manifestInspection(candidate, target, manifest, { catalogReference })
  return { inspection, verdict: classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback }) }
}
const lone = (title, path) => inspect({ ...elfen, candidate: { ...elfen.candidate, title },
  manifest: { ...elfen.manifest, name: path, files: [{ path, length: elfen.manifest.files[0].length }] } })
const read = (title) => verifyBenchmarkCandidate({ ...elfen.candidate, title }, elfen.target)
const listing = elfen.candidate.title
const file = elfen.manifest.files[0].path

// 1. The owner case: the listing names the OVA by its English title whole; its only video states the listing's S00E01 under the parent's
// name and premiere year.
const john = inspect(elfen)
assert.equal(john.verdict, 'accepted', JSON.stringify(john.inspection.verification.uncertainties))
assert.equal(john.inspection.verification.verdict, 'verified')
assert.equal(read(listing).verdict, 'verified')
assert.equal(read(listing).listedOwnTitle, 'Elfen Lied: Just How Did the Young Girl Arrive at Those Feelings?')
// The parent's year on a season-0 line is the parent's: no title-year doubt; another year still is one.
assert.ok(!read(file).uncertainties.includes('unproven_title_year'), JSON.stringify(read(file).uncertainties))
assert.ok(read(file.replace('2004', '2006')).uncertainties.includes('unproven_title_year'))
assert.ok(read(file.replace('2004', '1999')).conflicts.includes('release_year_mismatch'))
assert.ok(read('Elfen.Lied.2004.01.1080p.BluRay.mkv').uncertainties.includes('unproven_title_year'), 'no season 0: the year is no parent specials year')

// 2. Listings that do not name the target by an own title whole stay open: a name no own title spells (BlackRose's `In the Passing
// Rain`; AniList's synonym is `In Passing Showers`), the head and a kind word (`| Elfen Lied OVA`), an own title not opening on the
// head, none listed.
for (const title of ['[BlackRose] Elfen Lied S00E01 (BD 1080p HEVC 10-bit Opus) [Dual Audio] | Elfen Lied: In the Passing Rain',
  '[JOHNTiTOR] Elfen Lied S00E01 v3 (BD 1080p) | Elfen Lied OVA', '[JOHNTiTOR] Elfen Song S00E01 (BD 1080p) | Elfen Lied OVA',
  '[JOHNTiTOR] Elfen Lied S00E01 v3 (BD 1080p HEVC 10-bit Opus) [Dual Audio]']) {
  assert.notEqual(read(title).verdict, 'verified', title)
  assert.equal(read(title).listedOwnTitle, undefined, title)
  assert.notEqual(lone(title, file).verdict, 'accepted', title)
}
// A listing joining works holds each it names.
assert.equal(read('[Grp] Elfen Lied S00E01 + Elfen Lied 01-13 | Elfen Lied: Just How Did the Young Girl Arrive at Those Feelings?').listedOwnTitle, undefined)
// A head stating another number than the target's keeps its conflict: the listed title settles which work, never which episode.
assert.notEqual(read('[Grp] Elfen Lied - 05 | Elfen Lied: Just How Did the Young Girl Arrive at Those Feelings?').verdict, 'verified')

// 3. The file must state the listing's own slot: another special's (`S00E02`), a season's episode (`S01E01`), or none leaves it open.
for (const path of ['Elfen.Lied.2004.S00E02.1080p.BluRay.Opus2.0.x265-JOHNTiTOR.mkv', 'Elfen.Lied.2004.S01E01.1080p.BluRay.Opus2.0.x265-JOHNTiTOR.mkv',
  'Elfen.Lied.2004.1080p.BluRay.Opus2.0.x265-JOHNTiTOR.mkv', 'Elfen.Lied.1999.S00E01.1080p.BluRay.Opus2.0.x265-JOHNTiTOR.mkv']) {
  assert.notEqual(lone(listing, path).verdict, 'accepted', path)
}
// Two videos: the listing says nothing of which file is the target's; the files decide by their own names.
const pack = inspect({ ...elfen, manifest: { ...elfen.manifest, name: 'Elfen Lied', files: [{ path: `Elfen Lied/${file}`, length: 543193058 },
  { path: 'Elfen Lied/Elfen.Lied.2004.S00E02.Extra.1080p.BluRay.mkv', length: 343193058 }] } })
assert.notEqual(pack.verdict, 'accepted')

console.log('listedOwnTitle selftest: ok')
