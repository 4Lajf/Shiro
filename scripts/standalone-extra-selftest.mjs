// The relation-proven standalone-extra rule and its corpus alias index are retired. The app,
// the probe runner and the strict report verify one-entry extras the same way, by alias
// ownership (identity-audit step 2): the extra's own name proves it when no related or listed
// work that could hold the episode answers to that name, and its own format word (`OVA`) sets
// aside owners of another format. This selftest pins that behaviour and the record/replay
// parity it buys.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/standalone-extra-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Targets shaped like the retired rule's positives: OVA/ONA/Special entries with no PARENT
// relation and names nothing else in the corpus owns.
const target = (id, format, title, overrides = {}) => ({
  anilistId: id,
  format,
  episodes: 2,
  nextEpisode: 1,
  latestAired: 2,
  title,
  titles: [title],
  rawSearchTitles: [title],
  seasonHint: null,
  extrasParentSeasonHint: null,
  relatedTitles: [],
  aliasOwners: [],
  year: 2001,
  ...overrides
})
const foobar = target(1, 'OVA', 'Foobar Kanojo')
const zephyr = target(2, 'OVA', 'Zephyr Academy OVA', {
  titles: ['Zephyr Academy OVA', 'Zephyr Academy: Night Class'], rawSearchTitles: ['Zephyr Academy OVA', 'Zephyr Academy: Night Class'],
  relatedTitles: [{ id: 101, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', episodes: null, year: null, titles: ['Zephyr Academy'] }]
})
const tidal = target(21, 'ONA', 'Tidal Arcade Kanojo', { episodes: 1, latestAired: 1 })
const ember = target(22, 'SPECIAL', 'Ember Quay Specials')
const riddle = target(31, 'SPECIAL', 'Riddle Hollow Special', {
  titles: ['Riddle Hollow Special', 'Riddle Hollow: Lantern Night'], rawSearchTitles: ['Riddle Hollow Special', 'Riddle Hollow: Lantern Night'],
  episodes: 1,
  latestAired: 1,
  relatedTitles: [{ id: 160, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', episodes: null, year: null, titles: ['Riddle Hollow'] }]
})
const tobira = target(32, 'OVA', 'Kaimon Tobira (1995)', {
  episodes: 1, latestAired: 1, year: 1995, titles: ['Kaimon Tobira (1995)', 'Kaimon Tobira', 'Open the Gate'], rawSearchTitles: ['Kaimon Tobira (1995)', 'Kaimon Tobira', 'Open the Gate']
})

const verdict = (title, t) => verifyBenchmarkCandidate({ title }, t)
const notVerified = (title, t, flag) => {
  const v = verdict(title, t)
  assert.notEqual(v.verdict, 'verified', `${title} must stay unproven: ${JSON.stringify(v)}`)
  if (flag) assert.ok(v.uncertainties.includes(flag) || v.conflicts.includes(flag), `${title}: expected ${flag}, got ${JSON.stringify(v)}`)
  return v
}

// ---- an extra's own name proves it when nothing else answers to it, dated or not ----------
for (const [title, t] of [
  ['[Grp] Foobar Kanojo OVA - 01.mkv', foobar],
  ['[Grp] Foobar Kanojo OVA - 01 (2001).mkv', foobar],
  ['[Grp] Foobar Kanojo OVA [01] [DVD] (2001).mkv', target(1, 'OVA', 'Foobar Kanojo', { episodes: 1, latestAired: 1 })],
  ['[Grp] Zephyr Academy - Night Class OVA - 01 (2001).mkv', zephyr],
  ['[Grp] Tidal Arcade Kanojo ONA [1080p] (2001).mkv', tidal],
  ['[Grp] Ember Quay Specials - 01 (2001).mkv', ember],
  ['[Grp] Riddle Hollow - Lantern Night Special [BD 1080p] (2001).mkv', riddle],
  ['[Grp] Kaimon Tobira (1995) OVA [VHS].mkv', tobira],
  ['[Grp] Open the Gate (1995) - OVA [DVD].mkv', tobira]
]) assert.equal(verdict(title, t).verdict, 'verified', title)

// ---- identity negatives ---------------------------------------------------------------------
// The parent series answering to the name keeps its episode 01; a listed work of the same name
// does too.
notVerified('[Grp] Zephyr Academy - 01.mkv', zephyr, 'unproven_alias_ownership')
// The parent's name and a format word is every extra of that kind the franchise has (round 6:
// `Hakuouki OVA` of 2011 and of 2021): only the extra's own name proves it.
notVerified('[Grp] Zephyr Academy OVA - 01 (2001).mkv', zephyr, 'unproven_extra_identity')
notVerified('[Grp] Riddle Hollow Special [BD 1080p] (2001).mkv', riddle, 'unproven_extra_identity')
// Ledger keys read a romanized word by its short spelling (`Foobar` keys as `fobar`).
notVerified('[Grp] Foobar Kanojo - 01 [1080p].mkv', { ...foobar, aliasOwners: [{ key: 'fobarkanojo|1|1', id: 9, episodes: 12, year: 2001, format: 'TV', spellings: ['0'] }] },
  'unproven_alias_ownership')
notVerified('[Grp] Riddle Hollow - NCOP [BD 1080p].mkv', riddle, 'unproven_alias_ownership')
notVerified('[Grp] Foobar Kanojo (TV) - 01.mkv', foobar, 'tv_for_non_tv_target')
notVerified('[Grp] Foobar Kanojo The Movie.mkv', target(1, 'OVA', 'Foobar Kanojo', { episodes: 1, latestAired: 1 }), 'unproven_extra_identity')
notVerified('[Grp] Foobar Kanojo OVA - 05.mkv', foobar, 'wrong_episode')
notVerified('[Grp] Foobar Kanojo S2 - 01.mkv', foobar, 'unproven_season_for_unsuffixed_target')
notVerified('[Grp] Foobar Kanojo Next - 01.mkv', foobar)
notVerified('[Grp] Kaimon Tobira (1986) OVA [VHS].mkv', tobira, 'release_year_mismatch')
notVerified('[Grp] Kaimon Tobira (1993) OVA [VHS].mkv', tobira, 'unproven_title_year')

// ---- selected-file chain ------------------------------------------------------------------
const hash = 'a'.repeat(40)
const pack = (t, name, files, selected = 0) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: files.length > 1 }, t,
  { infoHash: hash, name, files: files.map((file) => ({ path: file, length: 500_000_000 })) }, { selectedFileIndexes: [selected] })
const single = pack(riddle, '[Grp] Riddle Hollow - Lantern Night Special (2001) [BD 1080p].mkv', ['[Grp] Riddle Hollow - Lantern Night Special (2001) [BD 1080p].mkv'])
assert.equal(single.verdict, 'verified', JSON.stringify(single.uncertainties))
const parentRun = pack(zephyr, 'Zephyr Academy (2001)', Array.from({ length: 26 }, (_, i) =>
  `Zephyr Academy (2001)/[Grp] Zephyr Academy - ${String(i + 1).padStart(2, '0')} [1080p].mkv`))
assert.notEqual(parentRun.verdict, 'verified', 'the parent series\' run is not the OVA')
assert.ok(parentRun.uncertainties.includes('selected_file_unproven_alias_ownership'))
assert.ok(!parentRun.uncertainties.includes('manifest_standalone_extra_episode_overrun'), 'the retired overrun flag is never emitted')
const markerless = pack(zephyr, '[Grp] Zephyr Academy (2001) [1080p]', ['Zephyr Academy/[Grp] Zephyr Academy - 01 (2001).mkv', 'Zephyr Academy/[Grp] Zephyr Academy - 02 (2001).mkv'])
assert.notEqual(markerless.verdict, 'verified')
assert.ok(markerless.uncertainties.includes('selected_file_unproven_alias_ownership'))

// ---- record/replay parity -----------------------------------------------------------------
// Verification depends only on the recorded candidate, target and manifest: no process-wide
// index or cache can make a replay differ from the record. The same inputs, round-tripped
// through JSON (as a probe stores them) and verified in a different order after unrelated
// verifications, give byte-identical results.
const cases = [
  ['[Grp] Foobar Kanojo OVA - 01 (2001).mkv', foobar],
  ['[Grp] Riddle Hollow - Lantern Night Special [BD 1080p] (2001).mkv', riddle],
  ['[Grp] Kaimon Tobira (1995) OVA [VHS].mkv', tobira],
  ['[Grp] Zephyr Academy - Night Class OVA - 01 (2001).mkv', zephyr]
]
const recorded = cases.map(([title, t]) => JSON.stringify(verdict(title, t)))
const recordedPack = JSON.stringify(single)
const thaw = (value) => JSON.parse(JSON.stringify(value))
const replayed = [...cases].reverse().map(([title, t]) => JSON.stringify(verifyBenchmarkCandidate(thaw({ title }), thaw(t)))).reverse()
assert.deepEqual(replayed, recorded, 'candidate replay equals the record')
assert.equal(JSON.stringify(pack(thaw(riddle), '[Grp] Riddle Hollow - Lantern Night Special (2001) [BD 1080p].mkv', ['[Grp] Riddle Hollow - Lantern Night Special (2001) [BD 1080p].mkv'])),
  recordedPack, 'manifest replay equals the record')

// ---- the retired surfaces are gone, and refuse loudly where a caller could still ask -------
assert.ok(!fs.existsSync(path.join(root, 'common/modules/seasonal/grab/standaloneExtraIndex.js')), 'index module removed')
assert.ok(!fs.existsSync(path.join(root, 'scripts/standalone-extra-index.mjs')), 'index builder removed')
assert.ok(!fs.existsSync(path.join(root, 'scripts/standalone-extra-index.pin.json')), 'index pin removed')
const verifierSource = fs.readFileSync(path.join(root, 'common/modules/seasonal/grab/benchmarkVerifier.js'), 'utf8')
assert.ok(!/standaloneExtraIndex|standaloneExtraProof/.test(verifierSource), 'the verifier reads no corpus index')
const reportSource = fs.readFileSync(path.join(root, 'scripts/seasonal-benchmark-report.mjs'), 'utf8')
assert.ok(reportSource.includes("Object.hasOwn(row, 'standaloneExtraIndexSha256')) policyIssues.push('standalone_extra_index_retired')"),
  'the strict report rejects a probe recorded under the retired index')
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-extra-retired-'))
try {
  const roster = path.join(scratch, 'roster.json')
  fs.writeFileSync(roster, JSON.stringify({ rows: [] }))
  const output = path.join(scratch, 'out.json')
  const run = spawnSync(process.execPath, ['--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module',
    'scripts/tv-selection-replay.mjs', root, roster, output, `--standalone-extra-index=${path.join(scratch, 'index.json')}`], { cwd: root, encoding: 'utf8' })
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /standalone_extra_index_retired/)
  assert.ok(!fs.existsSync(output + '.rows.ndjson'), 'the refused replay writes no journal')
} finally { fs.rmSync(scratch, { recursive: true, force: true }) }

console.log('standalone extra selftest: ok')
