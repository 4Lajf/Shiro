import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspectCandidateManifest } from './candidateInspection.js'
import { catalogReferenceTarget, readCatalogReference } from './catalogReference.js'

// Recorded live deliveries whose shared name only Anime Tosho's AniDB filing settled (`catalogReferenceTarget`). The filing of a
// release AniDB holds no file record of is Anime Tosho's own name match against AniDB's titles: it cannot vouch for a name the
// target holds only through an AniDB abbreviation while a work outside the franchise contests the target's names.
const { cases } = JSON.parse(readFileSync(new URL('./fixtures/catalogReferenceAbbreviation.fixtures.json', import.meta.url), 'utf8'))
const blocked = async () => { throw new Error('network blocked') }

for (const c of cases) {
  const proof = readCatalogReference(c.catalogReference, c.item, c.target, c.manifest)
  assert.equal(proof.status, 'matched', `${c.id}: the receipt files the release under the target's own AniDB work`)
  assert.equal(proof.anidbFid, undefined, `${c.id}: AniDB holds no file record of it`)
  const inspection = await inspectCandidateManifest(c.item, c.target, c.manifest, { catalogReference: c.catalogReference, fetchImpl: blocked, untimed: true })
  if (c.expect === 'verified') assert.equal(inspection.verification.verdict, 'verified', `${c.id}: ${c.why}`)
  else assert.notEqual(inspection.verification.verdict, 'verified', `${c.id}: ${c.why}`)
}

// The names that go are the abbreviation and its own spellings; every capitalised name stays.
const koihime = cases.find(c => c.id === 8635)
const resolved = catalogReferenceTarget(koihime.catalogReference, koihime.item, koihime.target, koihime.manifest).target
assert.ok(koihime.target.titles.includes('koihimemusou ova'))
assert.ok(!resolved.titles.includes('koihimemusou ova') && !resolved.mappingTitles.includes('koihimemusou ova'))
assert.ok(resolved.titles.includes('Shin Koihime†Musou: LIVE Revolution'))
assert.deepEqual(resolved.aliasOwners, [])

// A filing AniDB backs with its own file record (an ed2k hash) is AniDB's, not a name match: it keeps the abbreviation.
const filed = { ...koihime.catalogReference, json: JSON.stringify({ ...JSON.parse(koihime.catalogReference.json), anidb_fid: 1234567 }) }
assert.equal(readCatalogReference(filed, koihime.item, koihime.target, koihime.manifest).anidbFid, 1234567)
assert.ok(catalogReferenceTarget(filed, koihime.item, koihime.target, koihime.manifest).target.titles.includes('koihimemusou ova'))

// With the contesting namesakes inside the franchise, the filing settles it as before.
const inFranchise = { ...koihime.target, aliasOwners: koihime.target.aliasOwners.filter(owner => owner.id === 6112) }
assert.ok(catalogReferenceTarget(koihime.catalogReference, koihime.item, inFranchise, koihime.manifest).target.titles.includes('koihimemusou ova'))

console.log(`catalogReferenceAbbreviation selftest: ${cases.length} recorded deliveries ok`)
