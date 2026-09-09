// Literal labels fixed independently of the release resolver and file verifier.
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const wi = process.argv.indexOf('--workspace')
const workspace = path.resolve(wi < 0 ? '.' : process.argv[wi + 1])
const at = file => import(pathToFileURL(path.join(workspace, file)).href)
await at('scripts/shiru-node-hooks.mjs')
const { acceptCandidate } = await at('common/modules/seasonal/grab/filters.js')
const { resolveReleaseToTarget } = await at('common/modules/seasonal/grab/resolve.js')
const { seasonalManifestDeliverySelection } = await at('common/modules/seasonal/grab/deliveryPlan.js')
const { verifyBenchmarkTorrentManifest } = await at('common/modules/seasonal/grab/benchmarkVerifier.js')
const { ANIMETOSHO_CATALOG_REFERENCE_VERSION, animetoshoCatalogReferenceUrl } = await at('common/modules/seasonal/grab/catalogReference.js')
const rows = []
function check (name, expected, actual) {
  try { assert.deepEqual(actual, expected); rows.push({ name, pass: true }) }
  catch { rows.push({ name, pass: false, expected, actual }) }
}
const hash = '0123456789abcdef0123456789abcdef01234567'
const targetFor = title => ({ anilistId: 999, titles: [title], rawSearchTitles: [title],
  displayTitle: title, format: 'TV', seasonHint: 1, episodes: 24, latestAired: 24,
  nextEpisode: 1, allowedEpisodes: [1], airing: false, anidbAid: 42 })
for (const [name, title, wanted, expected] of [
  ['literal numeric work word', '[Group] Special 7 - Special Crime Investigation Unit - 01 [1080p].mkv', 'Special 7 - Special Crime Investigation Unit', true],
  ['literal special word', '[Group] Special 7 - 01 [1080p].mkv', 'Special 7', true],
  ['suffix special remains extra', '[Group] Special 7 - Special 01 [1080p].mkv', 'Special 7', false],
  ['suffix OVA remains extra', '[Group] Special 7 - OVA 01 [1080p].mkv', 'Special 7', false],
  ['suffix bonus stage remains extra', '[Group] Special 7 - Bonus Stage 01 [1080p].mkv', 'Special 7', false],
  ['different work cannot borrow phrase', '[Group] Special 7 Agency - 01 [1080p].mkv', 'Special 7 Unit', false],
  ['standalone extra remains extra', '[Group] Other Work - Special 7 [1080p].mkv', 'Special 7 Unit', false],
  ['special target keeps existing namespace', '[Group] Example Chronicle - OVA 01 [1080p].mkv', 'Example Chronicle', true]
]) {
  const target = { ...targetFor(wanted), ...(name.startsWith('special target') ? { format: 'OVA' } : {}) }
  check(`accept: ${name}`, expected, acceptCandidate({ title, trusted: true },
    { episodeNumber: 1, videoResolution: '1080p' }, target, { resolution: '1080' }, { episodeResolved: true }).ok)
}
for (const [name, title, parsedEpisode, episode, expected, extra = {}] of [
  ['three-word numbered title pack', '[Group] Muteki Koujin Daitarn 3 [DVD 480p]', 3, 1, true],
  ['numbered title pack later episode', '[Group] Muteki Koujin Daitarn 3 [DVD 480p]', 3, 24, true],
  ['same digit explicit dash episode is not title-only', '[Group] Muteki Koujin Daitarn 3 - 03 [DVD 480p]', 3, 1, false],
  ['same digit explicit SxE episode is not title-only', '[Group] Muteki Koujin Daitarn 3 S01E03 [DVD 480p]', 3, 1, false],
  ['different explicit episode remains wrong', '[Group] Muteki Koujin Daitarn 3 - 07 [DVD 480p]', 7, 1, false],
  ['explicit matching episode remains correct', '[Group] Muteki Koujin Daitarn 3 - 01 [DVD 480p]', 1, 1, true],
  ['own title number is not an arbitrary episode waiver', '[Group] Muteki Koujin Daitarn 3 - 24 [DVD 480p]', 24, 7, false],
  ['pack disabled retains refusal', '[Group] Muteki Koujin Daitarn 3 [DVD 480p]', 3, 1, false, { allowPackFallback: false }],
  ['year and resolution not numbered title', '[Group] Muteki Koujin Daitarn 3 (1978) [1080p x265]', 3, 1, true]
]) {
  const target = { ...targetFor('Muteki Koujin Daitarn 3'), ...extra, nextEpisode: episode, allowedEpisodes: [episode],
    episodes: 40, latestAired: 40, year: 1978 }
  const result = await resolveReleaseToTarget({ animeTitle: 'Muteki Koujin Daitarn', episodeNumber: parsedEpisode,
    fileName: title, videoResolution: '480p' }, target, { host: 'nyaa', episodeAddressed: false })
  check(`resolve: ${name}`, expected, result.ok)
  if (expected) check(`resolve episode: ${name}`, episode, result.episode)
}
for (const own of ['Special A', 'Special 7', 'Special Operations Chronicle']) {
  const wanted = targetFor(own)
  const root = `${own} S01`
  const candidate = { title: `[Group] ${root}`, infoHash: hash, isPack: true }
  const reference = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: animetoshoCatalogReferenceUrl(candidate), status: 'fetched',
    json: JSON.stringify({ info_hash: hash, anidb_aid: 42 }) }
  const fileNames = [`${own} - 01.mkv`, `${own} - 07.mkv`, `${own} - 24.mkv`,
    `${own} - Special 01.mkv`, `${own} - OVA 01.mkv`, `${own} - NCOP 01.mkv`,
    `OVA/${own} - 01.mkv`, 'Special/01.mkv', 'Other Operations Chronicle - 01.mkv']
  const manifest = { name: root, infoHash: hash,
    files: fileNames.map(name => ({ path: `${root}/${name}`, length: 500000000 })) }
  const selection = seasonalManifestDeliverySelection(wanted, candidate.title, manifest, { catalogReference: reference })
  check(`file selection ${own}`, [0], selection.selectedFileIndexes)
  for (const [i] of fileNames.entries()) {
    const result = verifyBenchmarkTorrentManifest(candidate, wanted, manifest, { selectedFileIndexes: [i], catalogReference: reference })
    check(`file verdict ${own} index ${i}`, i === 0, result.verdict === 'verified')
  }
}
{
  const wanted = targetFor('Example Chronicle')
  const candidate = { title: 'Example Chronicle S01', infoHash: hash, isPack: true }
  const reference = aid => ({ version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: animetoshoCatalogReferenceUrl(candidate), status: 'fetched',
    json: JSON.stringify({ info_hash: hash, anidb_aid: aid }) })
  for (const [name, expected, catalog = reference(42)] of [
    ['[Group] Example Chronicle 01 (DVD x264 768x576 AC3) [ABCDEF12].mkv', true],
    ['[Group] Example Chronicle 07 (DVD x264 768x576 AC3) [ABCDEF12].mkv', false],
    ['[Group] Example Chronicle 01 (Side Story) [ABCDEF12].mkv', false],
    ['[Group] Example Chronicle 01 (DVD 576p).mkv', false, reference(99)],
    ['[Group] Example Chronicle 01 (DVD 576p).mkv', false, null],
    ['[Group] Example Chronicle (2001) [DVD 576p].mkv', false],
    ['[Group] Example Chronicle [1080p x265 10bit].mkv', false],
    ['[Group] Other Chronicle 01 (DVD 576p).mkv', false]
  ]) {
    const manifest = { name: candidate.title, infoHash: hash, files: [{ path: `${candidate.title}/${name}`, length: 500000000 }] }
    check(`native padded filename: ${name} (${catalog ? JSON.parse(catalog.json).anidb_aid : 'unbound'})`, expected,
      verifyBenchmarkTorrentManifest(candidate, wanted, manifest, { selectedFileIndexes: [0], catalogReference: catalog }).verdict === 'verified')
  }
  const numbered = { ...wanted, titles: ['Example Chronicle 7'], rawSearchTitles: ['Example Chronicle 7'] }
  const manifest = { name: 'Example Chronicle 7', infoHash: hash,
    files: [{ path: 'Example Chronicle 7/Example Chronicle 7 (DVD 576p).mkv', length: 500000000 }] }
  check('native padded parser preserves title-owned terminal number', false,
    verifyBenchmarkTorrentManifest({ ...candidate, title: manifest.name }, numbered, manifest,
      { selectedFileIndexes: [0], catalogReference: reference(42) }).verdict === 'verified')
}
{
  const wanted = { ...targetFor('Example Chronicle Season 2'), seasonHint: 2,
    relatedTitles: [{ id: 998, relationType: 'PREQUEL', format: 'TV', titles: ['Example Chronicle'] }] }
  const verify = (root, file, target = wanted, aid = 42) => {
    const candidate = { title: root, infoHash: hash, isPack: true }
    const catalogReference = aid == null ? null : { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
      url: animetoshoCatalogReferenceUrl(candidate), status: 'fetched',
      json: JSON.stringify({ info_hash: hash, anidb_aid: aid }) }
    return verifyBenchmarkTorrentManifest(candidate, target,
      { name: root, infoHash: hash, files: [{ path: `${root}/${file}`, length: 500000000 }] },
      { selectedFileIndexes: [0], catalogReference }).verdict === 'verified'
  }
  for (const [name, root, file, aid, expected] of [
    ['catalog season spelling', 'Example Chronicle S2', 'Example Chronicle S2 - 01.mkv', 42, true],
    ['existing explicit season ownership without catalog', 'Example Chronicle S2', 'Example Chronicle S2 - 01.mkv', null, true],
    ['same spelling wrong native work', 'Example Chronicle S2', 'Example Chronicle S2 - 01.mkv', 99, false],
    ['wrong season', 'Example Chronicle S1', 'Example Chronicle S1 - 01.mkv', 42, false],
    ['wrong work', 'Other Chronicle S2', 'Other Chronicle S2 - 01.mkv', 42, false],
    ['wrong episode', 'Example Chronicle S2', 'Example Chronicle S2 - 02.mkv', 42, false],
    ['extra directory', 'Example Chronicle S2', 'OVA/Example Chronicle S2 - 01.mkv', 42, false]
  ]) check(`native ordinal: ${name}`, expected, verify(root, file, wanted, aid))
  const part = { ...wanted, displayTitle: 'Example Chronicle: Northern Arc', seasonHint: 4,
    titles: ['Example Chronicle: Northern Arc', 'Example Chronicle Part 5'],
    rawSearchTitles: ['Example Chronicle: Northern Arc', 'Example Chronicle Part 5'],
    mappedEpisode: 1, absoluteEpisode: 114, partHint: 5 }
  for (const [name, root, file, aid, expected] of [
    ['part ordinal differs from scene season', 'Example Chronicle Part 5 Northern Arc', 'Example Chronicle Part 5 Northern Arc - 01.mkv', 42, true],
    ['part unbound', 'Example Chronicle Part 5 Northern Arc', 'Example Chronicle Part 5 Northern Arc - 01.mkv', null, false],
    ['part wrong native work', 'Example Chronicle Part 5 Northern Arc', 'Example Chronicle Part 5 Northern Arc - 01.mkv', 99, false],
    ['wrong part', 'Example Chronicle Part 4 Northern Arc', 'Example Chronicle Part 4 Northern Arc - 01.mkv', 42, false],
    ['wrong part subtitle', 'Example Chronicle Part 5 Southern Arc', 'Example Chronicle Part 5 Southern Arc - 01.mkv', 42, false],
    ['bare shared franchise head', 'Example Chronicle', 'Example Chronicle - 01.mkv', 42, false]
  ]) check(`native ordinal: ${name}`, expected, verify(root, file, part, aid))
}
const failures = rows.filter(row => !row.pass)
console.log(JSON.stringify({ workspace, total: rows.length, passed: rows.length - failures.length, failures }, null, 2))
if (failures.length) process.exitCode = 1
