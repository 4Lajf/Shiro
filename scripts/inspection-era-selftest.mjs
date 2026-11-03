// The inspection era (inspectionEra.js): the app and the probe apply every file-proof lever; the strict report replays a row with its
// own profile's set, so a row recorded before a lever replays its attempts as recorded. Found by the v93 bundle's replay of the v81
// live check: v80's extra file proof and v82's search past Anime Tosho's row re-decided recorded attempts (462 `[Judas] One Piece -
// Movies 01-06` and the Anime Time One Piece pack, 4155 the same pack, 161923 `[DB] Vinland Saga Season 2 + ONA`), so their receipts
// mismatched. Fixtures: the v80 and v82 selftests' own.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/inspection-era-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { inspectionEra, setInspectionEra } from '../common/modules/seasonal/grab/inspectionEra.js'

const read = (/** @type {string} */ file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const fixtures = {
  ...JSON.parse(read('common/modules/seasonal/grab/fixtures/episodeTitledFile.fixtures.json')),
  ...JSON.parse(read('common/modules/seasonal/grab/fixtures/loneNamedFile.fixtures.json'))
}
const verdict = (/** @type {string} */ name) => {
  const { target, candidate, manifest, catalogReference } = fixtures[name]
  return manifestInspection(candidate, target, manifest, catalogReference ? { catalogReference } : {}).verification.verdict
}

// Every lever by default (the app, the probe).
assert.deepEqual({ ...inspectionEra() }, { extraFileProof: true, catalogPackSearch: true })

// v80: an extra's own episode title (Vinland Saga's ONA), a film's place before its subtitle (Attack on Titan Movie 01).
// v82: the lone named file of a pack Anime Tosho files under another work (Dragon Ball Z's `Movie 11 - Bio Broly`).
const levers = { vinlandDrowning: 'extraFileProof', aotMovie1: 'extraFileProof', atPackBioBroly: 'catalogPackSearch' }
for (const [name, lever] of Object.entries(levers)) {
  assert.equal(verdict(name), 'verified', `${name} with every lever`)
  setInspectionEra({ [lever]: false })
  assert.notEqual(verdict(name), 'verified', `${name} without ${lever}`)
  // The other lever alone changes nothing for it.
  setInspectionEra({ [lever === 'extraFileProof' ? 'catalogPackSearch' : 'extraFileProof']: false })
  assert.equal(verdict(name), 'verified', `${name} without the other lever`)
  setInspectionEra(null)
}
assert.deepEqual({ ...inspectionEra() }, { extraFileProof: true, catalogPackSearch: true }, 'null restores every lever')

// The report: the flags ride on exactly the profiles that recorded with the lever, and each row sets its profile's era.
const report = read('scripts/seasonal-benchmark-report.mjs')
const profiles = [...report.matchAll(/^ {2}(all_content_verified_selection_v\d+): \{([^}]*)\}/gms)]
const withFlag = (/** @type {string} */ flag) => profiles.filter(([, , body]) => body.includes(`${flag}: true`)).map(([, name]) => name.replace('all_content_verified_selection_', ''))
assert.deepEqual(withFlag('extraFileProof'), ['v80', 'v90', 'v93'])
assert.deepEqual(withFlag('catalogPackSearch'), ['v82', 'v89', 'v93'])
assert.ok(report.includes('setInspectionEra({ extraFileProof: eraProfile?.extraFileProof === true, catalogPackSearch: eraProfile?.catalogPackSearch === true })'))
// The probe records under v93, which has both.
assert.ok(read('.local/scripts/library-search-audit.mjs').includes("const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v93'"))

console.log('inspection-era selftest: ok')
