// "Seeders not confirmed — check manually" (owner, 2026-11-01: "output them but in a different section for user to check manually
// maybe they have seeds"; 2026-10-31: "expose a check seeders button that will do that and save the new seeders").
// A release AutoGrab's walk verified with nobody able to count its swarm (`verified_delivery_availability_unknown`), or one a proof
// stands behind, with no seeder count, goes to its own modal section instead of the list (unknown) or "Unseeded" (zero). The
// section shows rows and proves nothing: an unproven dead row stays "Unseeded", and a hand check above zero puts the row back
// in the list. AutoGrab's choice is untouched.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { possiblyInaccurateFromWalk, sanitizePossiblyInaccurate, SEEDERS_UNMEASURED } from './possiblyInaccurate.js'
import { judgeModalResults } from './modalJudge.js'
import { unmeasuredProven, splitUnmeasuredProven, readSeederChecks, saveSeederChecks, applySeederCheck, SEEDER_CHECK_TTL_MS } from './modalView.js'
import { seadexTorrentsFromResponse } from '../../anime/seadex.js'

// Real rows: Gintama. (AniList 97889), the SeaDex fixture's CBT season pack (proven by SeaDex's listing of the target's id).
const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/seadexProof.fixtures.json', import.meta.url), 'utf8'))
const { target, seadexResponse, rows } = fixtures.gintama
const listing = seadexTorrentsFromResponse(seadexResponse, target.anilistId)[0].listing
const cbt = rows.find((r) => r.infoHash.startsWith('d1a495f46245'))
const item = (overrides = {}) => ({ title: cbt.title, infoHash: cbt.infoHash, size: cbt.size, trusted: true, seadex: true,
  sourceAnilistId: target.anilistId, sourceFiles: listing, ...overrides })
const settings = { trustedFirst: true, allowRemake: true, groups: [], blacklistGroups: [], resolution: '' }
const shown = async (items, unproven = []) => judgeModalResults(items, target, settings, { usenetOn: false, unproven })

// 1. The walk's verified-but-uncounted delivery is recorded (first, beside its refusals) and survives the ledger's re-read.
const walk = { reason: 'verified_delivery_availability_unknown', result: { item: item({ seeders: null }) }, attempts: [] }
const records = possiblyInaccurateFromWalk(walk, '2026-11-01T00:00:00.000Z')
assert.deepEqual(records.map((r) => [r.infoHash, r.reason]), [[cbt.infoHash.toLowerCase(), SEEDERS_UNMEASURED]])
assert.deepEqual(sanitizePossiblyInaccurate(records), records, 'the ledger keeps it')
assert.deepEqual(possiblyInaccurateFromWalk({ ...walk, reason: 'verified_delivery' }), [], 'a counted delivery is no record')

// 2. The modal marks it (never "possibly inaccurate"), and a proof rides on the row too.
{
  const [row] = (await shown([item({ seeders: null })], records)).filter((r) => r.hash === cbt.infoHash)
  assert.equal(row.verifiedUnmeasured, true)
  assert.equal(row.possibleMatch, false, 'not "Possibly inaccurate": its files were verified')
  assert.equal(row.proof, 'seadex')
  assert.equal(unmeasuredProven(row), true)
  // The search did not return it this time: shown from the walk's record.
  const fromRecord = (await shown([], records)).find((r) => r.hash === cbt.infoHash.toLowerCase())
  assert.ok(fromRecord?.verifiedUnmeasured && !fromRecord.possibleMatch, 'listed from the record')
}

// 3. The bucketing: proven or verified, and no count (none or zero), only.
const base = { kind: 'torrent', hash: 'a'.repeat(40) }
assert.equal(unmeasuredProven({ ...base, proof: 'hash', seeders: null }), true, 'proven, unmeasured')
assert.equal(unmeasuredProven({ ...base, verifiedUnmeasured: true, seeders: 0 }), true, 'verified, nyaa says zero')
assert.equal(unmeasuredProven({ ...base, proof: 'seadex', seeders: 4 }), false, 'counted: in the list')
assert.equal(unmeasuredProven({ ...base, seeders: 0 }), false, 'dead with nothing behind it: stays Unseeded')
assert.equal(unmeasuredProven({ ...base, seeders: null }), false, 'unknown with nothing behind it: stays in the list (B5)')
assert.equal(unmeasuredProven({ ...base, kind: 'nzb', proof: 'hash', seeders: null }), false, 'an NZB has no swarm')
assert.equal(unmeasuredProven({ ...base, proof: 'hash', seeders: null, possibleMatch: true }), false, 'possibly inaccurate stays there')
const split = splitUnmeasuredProven([{ ...base, proof: 'hash', seeders: null }, { ...base, seeders: 0 }, { ...base, seeders: 9 }])
assert.deepEqual([split.unmeasured.length, split.rows.length], [1, 2])

// 4. A hand check is saved with its time and put back on the row; above zero, the row returns to the list.
{
  const hash = 'b'.repeat(40)
  saveSeederChecks({ [hash]: 3, nothex: 5 }, 1000)
  assert.deepEqual(readSeederChecks()[hash], { seeders: 3, at: 1000 })
  assert.equal(readSeederChecks().nothex, undefined)
  const row = applySeederCheck({ ...base, hash, proof: 'hash', seeders: null }, readSeederChecks(), 2000)
  assert.deepEqual([row.seeders, row.seedersCheckedAt], [3, 1000])
  assert.equal(unmeasuredProven(row), false, 'counted: back in the list')
  assert.equal(applySeederCheck({ ...base, hash, seeders: null }, readSeederChecks(), 1000 + SEEDER_CHECK_TTL_MS + 1).seeders, null, 'a stale check is ignored')
  assert.equal(applySeederCheck({ ...base, hash, seeders: 7 }, readSeederChecks(), 2000).seeders, 7, 'a measured count is never replaced')
  saveSeederChecks({ [hash]: 0 }, 3000)
  assert.equal(unmeasuredProven(applySeederCheck({ ...base, hash, proof: 'hash', seeders: null }, readSeederChecks(), 3500)), true, 'checked zero stays in the section')
}

console.log('unmeasuredSeeders selftest: ok')
