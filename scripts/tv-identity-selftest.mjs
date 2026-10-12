import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const workspaceIndex = process.argv.indexOf('--workspace')
const workspace = path.resolve(workspaceIndex >= 0 ? process.argv[workspaceIndex + 1] : '.')
const moduleAt = relative => import(pathToFileURL(path.join(workspace, relative)).href)
await moduleAt('scripts/shiru-node-hooks.mjs')
const { episodesFromFileName, explicitEpisodesFromTitle } = await moduleAt('common/modules/anime/episodeFromName.js')
const { seasonalManifestDeliverySelection } = await moduleAt('common/modules/seasonal/grab/deliveryPlan.js')
const { verifyBenchmarkTorrentManifest } = await moduleAt('common/modules/seasonal/grab/benchmarkVerifier.js')
const { ANIMETOSHO_CATALOG_REFERENCE_VERSION, animetoshoCatalogReferenceUrl, needsCatalogReference } = await moduleAt('common/modules/seasonal/grab/catalogReference.js')
const hash = '0123456789abcdef0123456789abcdef01234567'
const rows = []
function check (name, expected, actual) {
  try { assert.deepEqual(actual, expected); rows.push({ name, pass: true }) } catch {
    rows.push({ name, pass: false, expected, actual })
  }
}
// Labels are literal episode/path readings fixed before implementation. Joined E markers
// enumerate files, while hyphenated runs include their intermediate episodes.
for (const [name, expected] of [
  ['Example Chronicle S01E02-04.mkv', [2, 3, 4]],
  ['Example Chronicle S01E02-E04.mkv', [2, 3, 4]],
  ['Example Chronicle S01E02E04.mkv', [2, 4]],
  ['Example Chronicle 01x02-04.mkv', [2, 3, 4]],
  ['Example Chronicle S01E02-720p.mkv', [2]],
  ['Example Chronicle S01E05-02.mkv', [5]],
  ['Example Chronicle S01E02-99.mkv', [2]],
  ['Example Chronicle - 02-04 [BD].mkv', [2, 3, 4]],
  ['[0x539] Example Chronicle S01E07.mkv', [7]],
  ['Example Chronicle S01E01-E12/Example Chronicle S01E07.mkv', [7]],
  ['Example Chronicle S01E01-E12/07.mkv', [7]],
  ['Example Chronicle S01E01-E12/07 - The Seventh Day.mkv', [7]],
  ['Example Chronicle - 167 - 100 Against 1.mkv', [167]],
  ['86 - 01 - The First Chapter.mkv', [1]],
  ['Example Chronicle S01/01 - The Final Chapter 2.mkv', [1]],
  ['Example Chronicle S01/12 - 100 Against 1.mkv', [12]],
  ['Example Chronicle S01/Episode 07 - Day 2.mkv', [7]],
  ['Example Chronicle S01/NCOP 01.mkv', []],
  ['Example Chronicle S01/Special 01.mkv', []],
  ['Example Chronicle S01/S00E01.mkv', []],
  ['Example Chronicle [1080p][x265][10bit].mkv', []]
]) check(`filename: ${name}`, expected, episodesFromFileName(name))
check('explicit chained enumeration remains discrete', [2, 4], explicitEpisodesFromTitle('Example Chronicle S01E02E04'))

const target = { anilistId: 1, titles: ['Example Chronicle'], rawSearchTitles: ['Example Chronicle'],
  format: 'TV', seasonHint: 1, nextEpisode: 7, episodes: 24 }
for (const [name, root, filenames, indexes, overrides = {}] of [
  ['folder identity later episode', 'Example Chronicle S01', ['01.mkv', '07.mkv', '24.mkv'], [1]],
  ['final episode stays selectable', 'Example Chronicle S01', ['01.mkv', '23.mkv', '24.mkv'], [2], { nextEpisode: 24 }],
  ['middle episode in one ranged video', 'Example Chronicle S01', ['Example Chronicle S01E02-04.mkv', 'Example Chronicle S01E05.mkv'], [0], { nextEpisode: 3 }],
  ['second explicit episode in one video', 'Example Chronicle S01', ['Example Chronicle S01E02E03.mkv', 'Example Chronicle S01E05.mkv'], [0], { nextEpisode: 3 }],
  ['noncontiguous explicitly enumerated episode', 'Example Chronicle S01', ['Example Chronicle S01E02E04.mkv', 'Example Chronicle S01E05.mkv'], [0], { nextEpisode: 4 }],
  ['generic explicit enumeration inherits exact folder identity', 'Example Chronicle S01', ['S01E02E03.mkv'], [0], { nextEpisode: 3 }],
  ['x notation range includes middle episode', 'Example Chronicle S01', ['Example Chronicle 01x02-04.mkv'], [0], { nextEpisode: 3 }],
  ['range includes its last stated episode', 'Example Chronicle S01', ['Example Chronicle S01E02-04.mkv'], [0], { nextEpisode: 4 }],
  ['enumeration does not invent intermediate episode', 'Example Chronicle S01', ['Example Chronicle S01E02E04.mkv'], [], { nextEpisode: 3 }],
  ['range does not cover next episode', 'Example Chronicle S01', ['Example Chronicle S01E02-04.mkv'], [], { nextEpisode: 5 }],
  ['combined episode cannot borrow another season', 'Example Chronicle S01', ['Example Chronicle S02E02E03.mkv'], [], { nextEpisode: 3 }],
  ['combined episode cannot borrow another work', 'Example Chronicle S01', ['Another Chronicle S01E02E03.mkv'], [], { nextEpisode: 3 }],
  ['descending enumeration cannot claim an earlier episode', 'Example Chronicle S01', ['Example Chronicle S01E05E02.mkv'], [], { nextEpisode: 2 }],
  ['wide range cannot claim an unbounded intermediate episode', 'Example Chronicle S01', ['Example Chronicle S01E02-99.mkv'], [], { nextEpisode: 50, episodes: 100 }],
  ['neutral nested directories', 'Example Chronicle S01', ['Video/Disc 1/01.mkv', 'Video/Disc 1/07.mkv'], [1]],
  ['numbered subtitles retain episode lead', 'Example Chronicle S01', ['01 - Day 7.mkv', '07 - Day 2.mkv'], [1]],
  ['subtitle digit cannot certify wrong episode', 'Example Chronicle S01', ['Example Chronicle S01E01.mkv', 'Example Chronicle - 05 - Article 1.mkv'], [0], { nextEpisode: 1 }],
  ['range root explicit basenames', 'Example Chronicle S01E01-E12', ['Example Chronicle S01E01.mkv', 'Example Chronicle S01E07.mkv'], [1]],
  ['range root generic basenames', 'Example Chronicle S01E01-E12', ['01.mkv', '07.mkv'], [1]],
  ['multi-season root exact season', 'Example Chronicle S01-S02', ['Example Chronicle S01E07.mkv', 'Example Chronicle S02E07.mkv'], [0]],
  ['collection episode season owner', 'Example Chronicle S01-S02', ['S01/07.mkv', 'S02/07.mkv'], [0]],
  ['wrong season refused', 'Example Chronicle S02', ['Example Chronicle S02E07.mkv'], []],
  ['wrong work refused', 'Another Chronicle S01', ['Another Chronicle S01E07.mkv'], []],
  ['extras and credits omitted', 'Example Chronicle S01', ['Example Chronicle S01E07.mkv', 'OVA/07.mkv', 'NCOP/07.mkv'], [0]],
  ['next season episode one', 'Example Chronicle S01-S02', ['Example Chronicle S01E01.mkv', 'Example Chronicle S02E01.mkv'], [1],
    { titles: ['Example Chronicle Season 2'], rawSearchTitles: ['Example Chronicle Season 2'], seasonHint: 2, nextEpisode: 1, absoluteEpisode: 25 }],
  ['next season continuous episode 25', 'Example Chronicle S02', ['Example Chronicle S01E01.mkv', 'Example Chronicle - 25.mkv'], [1],
    { titles: ['Example Chronicle Season 2'], rawSearchTitles: ['Example Chronicle Season 2'], seasonHint: 2, nextEpisode: 1, absoluteEpisode: 25 }],
  // A split cour's own count (12) ends before its continuous numbers; one counting as far (24) leaves `S01E13`
  // to its own key 13 as well (round 11: unproven_scene_numbering).
  ['split cour episode one maps to 13', 'Example Chronicle S01', ['Example Chronicle S01E01.mkv', 'Example Chronicle S01E13.mkv'], [1],
    { titles: ['Example Chronicle Part 2'], rawSearchTitles: ['Example Chronicle Part 2'], nextEpisode: 1, partHint: 2, mappedEpisode: 13, absoluteEpisode: 13, episodes: 12 }],
  ['split cour own part restarts at one', 'Example Chronicle Part 2 S01', ['Example Chronicle Part 2 S01E01.mkv', 'Example Chronicle Part 2 S01E02.mkv'], [0],
    { titles: ['Example Chronicle Part 2'], rawSearchTitles: ['Example Chronicle Part 2'], nextEpisode: 1, partHint: 2, mappedEpisode: 13, absoluteEpisode: 13, episodes: 12 }],
  ['split cour continuous later episode', 'Example Chronicle S01', ['Example Chronicle S01E07.mkv', 'Example Chronicle S01E19.mkv'], [1],
    { titles: ['Example Chronicle Part 2'], rawSearchTitles: ['Example Chronicle Part 2'], partHint: 2, mappedEpisode: 19, absoluteEpisode: 19, episodes: 12 }]
]) {
  const wanted = { ...target, ...overrides }
  const candidate = { title: root, infoHash: hash, isPack: true }
  const manifest = { name: root, infoHash: hash, files: filenames.map(filename => ({ path: `${root}/${filename}`, length: 500000000 })) }
  const selection = seasonalManifestDeliverySelection(wanted, root, manifest, { resolvedEpisode: wanted.nextEpisode })
  const proof = verifyBenchmarkTorrentManifest(candidate, wanted, manifest, selection)
  if (indexes.length) check(`${name}: exact indexes`, indexes, selection.selectedFileIndexes)
  check(`${name}: verdict`, indexes.length > 0, proof.verdict === 'verified')
  for (const [index] of manifest.files.entries()) {
    if (indexes.includes(index)) continue
    check(`${name}: refusal of index ${index}`, false,
      verifyBenchmarkTorrentManifest(candidate, wanted, manifest, { selectedFileIndexes: [index] }).verdict === 'verified')
  }
}
for (const [name, release, overrides, expected] of [
  ['group substring is not a sibling word', '[Exam] Example Chronicle S01',
    { relatedTitles: [{ id: 2, titles: ['Example Chronicle Tomorrow'] }] }, true],
  ['complete sibling group word remains material', '[Tomorrow] Example Chronicle S01',
    { relatedTitles: [{ id: 2, titles: ['Example Chronicle Tomorrow'] }] }, false],
  ['dual audio is a complete technical phrase', '[Group] Example Chronicle S01 [Dual Audio]',
    { relatedTitles: [{ id: 2, titles: ['Dual', 'Dual Parallel Adventure'] }] }, true],
  ['pipe-separated codec metadata remains technical', '[Group] Example Chronicle S01 [10-bit x265 HEVC | Opus]', {}, true],
  ['catalog sibling owning dual audio remains material', '[Group] Example Chronicle S01 [Dual Audio]',
    { relatedTitles: [{ id: 2, titles: ['Example Chronicle Dual Audio'] }] }, false],
  ['known bilingual alias list', '[Group] Example Chronicle S01 (Example Chronicle | 例物語)',
    { nativeTitles: ['例物語'] }, true],
  // Bracketed text names another work only when a known work answers to it.
  ['unknown bilingual title is not another work', '[Group] Example Chronicle S01 (Example Chronicle | 別物語)',
    { nativeTitles: ['例物語'] }, true],
  ['unknown bracketed title is not another work', '[Group] Example Chronicle S01 (Example Chronicle | Another Story)', {}, true],
  ['related work owning the bracketed title remains material', '[Group] Example Chronicle S01 (Example Chronicle | Another Story)',
    { relatedTitles: [{ id: 2, titles: ['Another Story'] }] }, false]
]) {
  const wanted = { ...target, ...overrides }
  const candidate = { title: release, infoHash: hash, isPack: true }
  const manifest = { name: 'Example Chronicle S01', infoHash: hash,
    files: [{ path: 'Example Chronicle S01/Example Chronicle S01E07.mkv', length: 500000000 }] }
  check(name, expected, verifyBenchmarkTorrentManifest(candidate, wanted, manifest, { selectedFileIndexes: [0] }).verdict === 'verified')
}
for (const [name, rootGroup, fileGroup, relatedTitles, expected] of [
  ['trailing group agrees with immutable root and filename', 'Group', 'Group', [], true],
  // A release group's tag is not identity: root and file disagreeing on it prove nothing.
  ['disagreeing trailing groups are not identity', 'Other', 'Group', [], true],
  ['trailing known sibling remains identity', 'Tomorrow', 'Tomorrow', [{ id: 2, titles: ['Example Chronicle Tomorrow'] }], false]
]) {
  const wanted = { ...target, relatedTitles }
  const candidate = { title: `Example Chronicle S01 [1080p HEVC] [${fileGroup}]`, infoHash: hash, isPack: true }
  const root = `Example Chronicle S01 [1080p HEVC] [${rootGroup}]`
  const manifest = { name: root, infoHash: hash,
    files: [{ path: `${root}/[${fileGroup}] S01E07.mkv`, length: 500000000 }] }
  check(name, expected, verifyBenchmarkTorrentManifest(candidate, wanted, manifest, { selectedFileIndexes: [0] }).verdict === 'verified')
}
{
  const ownTitle = 'Example Chronicle: The Final Season Part 2'
  const wanted = { ...target, anidbAid: 42, nextEpisode: 1, seasonHint: 4, partHint: 2,
    mappedEpisode: 17, absoluteEpisode: 76, titles: [ownTitle], rawSearchTitles: [ownTitle],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', titles: ['Example Chronicle: The Final Season'] }] }
  const candidate = { title: `[Group] ${ownTitle} | Example Chronicle Final Season Part 2 [BD 1080p]`, infoHash: hash, isPack: true }
  const reference = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION, url: animetoshoCatalogReferenceUrl(candidate),
    status: 'fetched', json: JSON.stringify({ info_hash: hash, anidb_aid: 42 }) }
  const manifest = { name: ownTitle, infoHash: hash,
    files: [{ path: `${ownTitle}/[Group] ${ownTitle} - 01.mkv`, length: 500000000 }] }
  const proof = (input = manifest, catalog = reference, override = {}) => verifyBenchmarkTorrentManifest(candidate,
    { ...wanted, ...override }, input, { selectedFileIndexes: [0], catalogReference: catalog })
  check('catalog-bound own part resolves missing listing season', true, proof().verdict === 'verified')
  // The exact own title states its part; the prequel's name states part 1.
  check('own part title proves itself without catalog binding', true, proof(manifest, null).verdict === 'verified')
  check('prequel name cannot borrow the own part', false, proof({ ...manifest,
    files: [{ path: `${ownTitle}/[Group] Example Chronicle: The Final Season - 01.mkv`, length: 500000000 }] }, null).verdict === 'verified')
  check('own part cannot borrow wrong catalog work', false, proof(manifest,
    { ...reference, json: JSON.stringify({ info_hash: hash, anidb_aid: 99 }) }).verdict === 'verified')
  for (const file of [`${ownTitle}/[Group] ${ownTitle} - 02.mkv`, 'Example Chronicle - 01.mkv',
    `Season 3/${ownTitle} - 01.mkv`, `${ownTitle}/OVA/${ownTitle} - 01.mkv`]) {
    check(`own part rejects contradictory file: ${file}`, false,
      proof({ ...manifest, files: [{ path: file, length: 500000000 }] }).verdict === 'verified')
  }
}
{
  // Independent catalog facts: two TV adaptations own the same name, and their
  // actual release years differ. A shared spelling and episode one do not choose
  // between them, even when a range happens to cover the requested episode.
  const wanted = { ...target, nextEpisode: 1, episodes: 62, year: 1999, anidbAid: 42,
    relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', format: 'TV', year: 2011, episodes: 148,
      titles: ['Example Chronicle (2011)'] }] }
  // Review round 1: the packs number through this entry's own 62 episodes. A `01~148` pack is
  // the remake's packaging and stays unproven whatever year or catalog binding it carries
  // (`unproven_pack_beyond_own_count`, asserted below).
  const proof = (year = '', fileYear = year, catalog = null, relation = wanted.relatedTitles, last = 62) => {
    const root = `Example Chronicle ${year} - 01~${last} [1080p]`.trim()
    const candidate = { title: root, infoHash: hash, isPack: true }
    const manifest = { name: root, infoHash: hash,
      files: [{ path: `${root}/Example Chronicle ${fileYear} - 01.mkv`, length: 500000000 }] }
    return verifyBenchmarkTorrentManifest(candidate, { ...wanted, relatedTitles: relation }, manifest,
      { selectedFileIndexes: [0], catalogReference: catalog })
  }
  const reference = aid => ({ version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: animetoshoCatalogReferenceUrl({ infoHash: hash }), status: 'fetched',
    json: JSON.stringify({ info_hash: hash, anidb_aid: aid }) })
  check('yearless shared remake alias cannot certify episode one', false, proof().verdict === 'verified')
  check('literal target year disambiguates remake', true, proof('(1999)').verdict === 'verified')
  check('immutable parent year disambiguates yearless basename', true, proof('(1999)', '').verdict === 'verified')
  check('remake year cannot borrow target identity', false, proof('(2011)').verdict === 'verified')
  check('wrong basename year vetoes correct parent year', false, proof('(1999)', '(2011)').verdict === 'verified')
  check('native target identity disambiguates yearless remake alias', true, proof('', '', reference(42)).verdict === 'verified')
  check('native alternative identity vetoes yearless remake alias', false, proof('', '', reference(99)).verdict === 'verified')
  check('native alternative identity vetoes claimed target year', false, proof('(1999)', '(1999)', reference(99)).verdict === 'verified')
  check('same-year alternative cannot be disambiguated by year alone', false,
    proof('(1999)', '(1999)', null, [{ ...wanted.relatedTitles[0], year: 1999, titles: ['Example Chronicle (1999)'] }]).verdict === 'verified')
  check('long multi-season collection is not a remake collision', true,
    proof('', '', null, [{ ...wanted.relatedTitles[0], relationType: 'SEQUEL', titles: ['Example Chronicle Season 2'] }]).verdict === 'verified')
  for (const [label, args] of [['target year', ['(1999)']], ['native binding', ['', '', reference(42)]],
    ['sequel collection', ['', '', null, [{ ...wanted.relatedTitles[0], relationType: 'SEQUEL', titles: ['Example Chronicle Season 2'] }]]]]) {
    const pack = proof(...[0, 1, 2, 3].map((index) => args[index] ?? [undefined, undefined, null, wanted.relatedTitles][index]), 148)
    check(`a 148-episode pack for a 62-episode entry stays unproven (${label})`, true,
      pack.verdict !== 'verified' && pack.uncertainties.some((token) => token.endsWith('pack_beyond_own_count')))
  }
  const candidate = { title: 'Example Chronicle - 01~148 [1080p]', infoHash: hash, isPack: true }
  const manifest = { name: candidate.title, infoHash: hash,
    files: [{ path: `${candidate.title}/Example Chronicle - 01.mkv`, length: 500000000 }] }
  check('unproven remake requests bounded native catalog evidence', true,
    needsCatalogReference(candidate, wanted, manifest, verifyBenchmarkTorrentManifest(candidate, wanted, manifest, { selectedFileIndexes: [0] })))
  check('listing year alone cannot label yearless immutable files', false,
    verifyBenchmarkTorrentManifest({ ...candidate, title: 'Example Chronicle (1999) - 01~148 [1080p]' }, wanted,
      manifest, { selectedFileIndexes: [0] }).verdict === 'verified')
  const symbolic = { ...wanted, titles: ['Example x Chronicle'], rawSearchTitles: ['Example x Chronicle'],
    relatedTitles: [{ ...wanted.relatedTitles[0], titles: ['Example × Chronicle (2011)'] }] }
  const symbolicCandidate = { ...candidate, title: 'Example x Chronicle - 01~148 [1080p]' }
  check('multiplication-sign typography cannot hide remake alias ownership', false,
    verifyBenchmarkTorrentManifest(symbolicCandidate, symbolic,
      { ...manifest, name: symbolicCandidate.title, files: [{ path: 'Example x Chronicle - 01.mkv', length: 500000000 }] },
      { selectedFileIndexes: [0] }).verdict === 'verified')
}
const failures = rows.filter(row => !row.pass)
const result = { suite: 'tv-identity-independent-v1', workspace, assertions: rows.length, passed: rows.length - failures.length, failed: failures.length, rows }
const reportIndex = process.argv.indexOf('--report')
if (reportIndex >= 0) fs.writeFileSync(path.resolve(process.argv[reportIndex + 1]), JSON.stringify(result, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ assertions: rows.length, passed: result.passed, failures }, null, 2))
if (failures.length) process.exitCode = 1
