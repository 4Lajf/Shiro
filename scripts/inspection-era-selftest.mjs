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
import { resolveReleaseToTarget } from '../common/modules/seasonal/grab/resolve.js'
import { verifyBenchmarkCandidate } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { seasonPartPriorEpisodes } from '../common/modules/seasonal/grab/aliasOwnership.js'
import { parseReleaseTitle } from '../common/modules/anime/anitomyParse.js'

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
assert.deepEqual({ ...inspectionEra() }, { extraFileProof: true, catalogPackSearch: true, identityFixes: true, kindWordNoName: true })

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
assert.deepEqual({ ...inspectionEra() }, { extraFileProof: true, catalogPackSearch: true, identityFixes: true, kindWordNoName: true }, 'null restores every lever')

// v83's identity fixes (v92's live check), in the picker (resolve.js) and the listing verifier: a later part's numbers within its
// season, an own title then another own title's closing words, an own title's `&` word, a film no numbered special, a numbered
// film's index. Fixtures: v83's selftests' own (grab/selftest.mjs, benchmarkVerifier.selftest.mjs). A fresh target per call, since
// the resolver caches per target object.
const beastars = () => ({ anilistId: 187267, enabled: true, progress: 0, behind: 0, searchQueries: [], title: 'BEASTARS FINAL SEASON Part 2',
  english: 'BEASTARS Final Season Part 2', rawSearchTitles: ['BEASTARS FINAL SEASON Part 2', 'BEASTARS Final Season Part 2'],
  titles: ['BEASTARS FINAL SEASON Part 2', 'beastars final season part 2'], format: 'ONA', episodes: 12, nextEpisode: 1, latestAired: 12,
  absoluteEpisode: 37, chainEpisodes: 36, allowedEpisodes: [1, 37], year: 2026,
  relatedTitles: [{ id: 178755, relationType: 'PREQUEL', format: 'ONA', episodes: 12, year: 2024, titles: ['BEASTARS FINAL SEASON Part 1', 'BEASTARS Final Season Part 1'] }] })
const deadZone = () => ({ anilistId: 894, enabled: true, progress: 0, behind: 0, searchQueries: [], title: 'Dragon Ball Z: Ora no Gohan wo Kaese!!',
  english: 'Dragon Ball Z: Dead Zone', rawSearchTitles: ['Dragon Ball Z: Ora no Gohan wo Kaese!!', 'Dragon Ball Z: Dead Zone'],
  titles: ['Dragon Ball Z: Ora no Gohan wo Kaese!!', 'Dragon Ball Z: Dead Zone', 'Dragon Ball Z'], format: 'MOVIE', episodes: 1, nextEpisode: 1,
  latestAired: 1, absoluteEpisode: 1, mappedEpisode: 1, allowedEpisodes: [1], year: 1989 })
const tri3 = () => ({ anilistId: 21596, enabled: true, progress: 0, behind: 0, searchQueries: [], title: 'Digimon Adventure tri. 3: Kokuhaku',
  english: 'Digimon Adventure tri. Chapter 3: Confession', rawSearchTitles: ['Digimon Adventure tri. 3: Kokuhaku', 'Digimon Adventure tri. Chapter 3: Confession', 'Digimon tri. 3'],
  titles: ['Digimon Adventure tri. 3: Kokuhaku', 'Digimon Adventure tri. Chapter 3: Confession', 'Digimon tri. 3', 'Digimon tri. Vol. 3'],
  format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, absoluteEpisode: 3, year: 2016 })
const deadEnd = { anilistId: 462, title: 'ONE PIECE THE MOVIE: Dead End no Bouken', english: 'One Piece The Movie: The Dead End Adventure',
  rawSearchTitles: ['ONE PIECE THE MOVIE: Dead End no Bouken', 'One Piece The Movie: The Dead End Adventure', 'One Piece Movie 04', 'One Piece: Dead End'],
  titles: ['ONE PIECE THE MOVIE: Dead End no Bouken', 'One Piece The Movie: The Dead End Adventure', 'One Piece Movie 04'], format: 'MOVIE', episodes: 1,
  nextEpisode: 1, latestAired: 1, mappedEpisode: 8, chainEpisodes: 3, allowedEpisodes: [1, 8], year: 2003,
  relatedTitles: [{ id: 21, relationType: 'PARENT', format: 'TV', year: 1999, titles: ['ONE PIECE'] },
    { id: 459, relationType: 'PREQUEL', format: 'MOVIE', episodes: 1, year: 2002, titles: ['ONE PIECE: Chinjuu-jima no Chopper Oukoku'] },
    { id: 464, relationType: 'SEQUEL', format: 'MOVIE', episodes: 1, year: 2004, titles: ['ONE PIECE: Norowareta Seiken', 'One Piece: The Cursed Holy Sword'] }] }
const xyz = { anilistId: 21356, title: 'Pocket Monsters XY&Z', english: 'Pokémon the Series: XYZ',
  rawSearchTitles: ['Pocket Monsters XY&Z', 'Pokémon the Series: XYZ', 'Pokémon Seria XYZ', 'Pokemon the Series: XYZ', 'Pokémon XYZ'],
  titles: ['Pokémon the Series: XYZ', 'pokemon the series xyz', 'Pocket Monsters XY&Z', 'pocket monsters xy and z', 'Pokémon XYZ', 'pokemon xyz'],
  format: 'TV', episodes: 47, nextEpisode: 1, seasonHint: 17, mappedSeason: 17, mappedEpisode: 1, absoluteEpisode: 897, chainEpisodes: 93,
  allowedEpisodes: [1, 897], year: 2015, aliasOwners: [],
  relatedTitles: [{ id: 19291, relationType: 'PREQUEL', format: 'TV', episodes: 93, year: 2013, titles: ['Pocket Monsters XY', 'Pokémon the Series: XY', 'Pokemon XY'] },
    { id: 21651, relationType: 'SIDE_STORY', format: 'MOVIE', episodes: 1, year: 2016, titles: ['Pokémon The Movie XY&Z: Volcanion to Karakuri no Magearna'] }] }
const resolves = async (/** @type {string} */ title, /** @type {any} */ target) =>
  (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })).ok
const identity = async () => ({
  partRun: await resolves('[Dough-Fansubs] Beastars Final Season - 13 [1080p NF WEB-DL AVC EAC3][English].mkv', beastars()),
  partPrior: seasonPartPriorEpisodes(beastars()),
  filmSpecial: await resolves('Dragon Ball Z - SP1 - Bardock The Father Of Goku (High Quality)(Multi Audio) [1080p] Blu-Ray Rip', deadZone()),
  filmIndex: await resolves('[Kametsu] Digimon Tri - 01 (BD 1080p Hi10 FLAC) [FC82E2AE].mkv', tri3()),
  ownSubtitle: verifyBenchmarkCandidate({ title: '[Kaitou]_One_Piece_Movie_04_-_Dead_End_Adventure_[BD_1080p][10bit][FLAC_5.1][4F7BCD17].mkv' }, deadEnd).verdict,
  ampersand: verifyBenchmarkCandidate({ title: '(Hi10) Pokemon XY&Z - 01 (720p) (PM) (1BC8E799).mkv' }, xyz).verdict
})
assert.deepEqual(await identity(), { partRun: true, partPrior: 12, filmSpecial: false, filmIndex: false, ownSubtitle: 'verified', ampersand: 'verified' })
setInspectionEra({ identityFixes: false })
const before = await identity()
assert.deepEqual({ ...before, ownSubtitle: before.ownSubtitle === 'verified', ampersand: before.ampersand === 'verified' },
  { partRun: false, partPrior: null, filmSpecial: true, filmIndex: true, ownSubtitle: false, ampersand: false }, 'a row recorded before v83')
// Without v83's fixes the file-proof levers' fixtures still verify.
for (const name of Object.keys(levers)) assert.equal(verdict(name), 'verified', `${name} without identityFixes`)
setInspectionEra(null)

// The report: the flags ride on exactly the profiles that recorded with the lever, and each row sets its profile's era.
const report = read('scripts/seasonal-benchmark-report.mjs')
const profiles = [...report.matchAll(/^ {2}(all_content_verified_selection_v\d+): \{([^}]*)\}/gms)]
const withFlag = (/** @type {string} */ flag) => profiles.filter(([, , body]) => body.includes(`${flag}: true`)).map(([, name]) => name.replace('all_content_verified_selection_', ''))
assert.deepEqual(withFlag('extraFileProof'), ['v80', 'v90', 'v93', 'v94', 'v95', 'v96', 'v97', 'v98'])
assert.deepEqual(withFlag('catalogPackSearch'), ['v82', 'v89', 'v93', 'v94', 'v95', 'v96', 'v97', 'v98'])
assert.deepEqual(withFlag('identityFixes').sort(), ['v83', 'v92', 'v93', 'v94', 'v95', 'v96', 'v97', 'v98'])
assert.deepEqual(withFlag('kindWordNoName'), ['v95', 'v96', 'v97', 'v98'])
assert.ok(report.includes('setInspectionEra({ extraFileProof: eraProfile?.extraFileProof === true, catalogPackSearch: eraProfile?.catalogPackSearch === true,\n' +
  '      identityFixes: eraProfile?.identityFixes === true, kindWordNoName: eraProfile?.kindWordNoName === true })'))
// The probe records under v95 (v94 with the kind word that is no name), which has all four.
assert.ok(read('.local/scripts/library-search-audit.mjs').includes("const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v98'"))

console.log('inspection-era selftest: ok')
