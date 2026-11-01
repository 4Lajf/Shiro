// SeaDex's own listing for the target's AniList id names the key's file (`seadexKeyFiles`, `seadexProvenFileIndex` in benchmarkVerifier.js;
// `rowProof` in pick.js; the delivery plan's proof selection), and the name gate takes the season the target's own TVDB mapping gives it.
//
// Real shows of the failonly-309abe55 run that still failed with a SeaDex row in their pool (fixtures: the probe's target, SeaDex's
// response for the target's id, trimmed to its torrents, and the pool's SeaDex rows). Each key file below is the reviewer's episode-1
// file. The guards are torrents SeaDex lists for the entry that hold another of its episodes, one part of several, or a count that is
// not the entry's, and a row pinned to another AniList id.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { seadexTorrentsFromResponse } from '../../anime/seadex.js'
import { seadexKeyFiles, seadexProvenFileIndex, seadexProvenRow } from './benchmarkVerifier.js'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { rowProof } from './pick.js'
import { resolveReleaseToTarget } from './resolve.js'
import { parseReleaseTitle, applyIndexerMetadata } from '../../anime/anitomyParse.js'
import { judgeModalResults } from './modalJudge.js'
import { judgeRelease } from './identity.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/seadexProof.fixtures.json', import.meta.url), 'utf8'))
const leaf = (path) => String(path).split('/').at(-1)
/** The pool row of `name` whose hash opens with `hash`, as the cascade builds it: SeaDex's flags and its listing for the target's id. */
const row = (name, hash, overrides = {}) => {
  const { target, seadexResponse, rows } = fixtures[name]
  const listed = rows.find((r) => r.infoHash.startsWith(hash))
  assert.ok(listed, `${name}: no pool row ${hash}`)
  const listing = seadexTorrentsFromResponse(seadexResponse, target.anilistId)[0].listing
  return { title: listed.title, infoHash: listed.infoHash, seadex: true, sourceAnilistId: target.anilistId, sourceFiles: listing, ...overrides }
}
/** The torrent's manifest: SeaDex's file list for that hash under a root folder named by the row. */
const manifest = (name, candidate) => {
  const own = candidate.sourceFiles.find((torrent) => torrent.infoHash === candidate.infoHash.toLowerCase())
  const root = candidate.title.replace(/[\\/]/g, '_')
  return { infoHash: candidate.infoHash.toLowerCase(), name: root, files: own.files.map((file) => ({ path: `${root}/${file.name}`, length: file.length })) }
}
const proven = (name, candidate) => {
  const files = manifest(name, candidate).files
  const index = seadexProvenFileIndex(candidate, fixtures[name].target, files)
  return index >= 0 ? leaf(files[index].path) : null
}

// 1. The reviewer's file, named by SeaDex's listing for the target's id.
const keys = [
  // TVDB's eighth season for AniList's `Gintama Season 4`: Sylvar's 12 files are the entry's 12 episodes.
  ['gintama', '24be73035c1f', 'Gintama.S08E01.1080p.BluRay.Remux.AVC.FLAC.2.0-Sylvar.mkv'],
  // CBT's own count of the TV series.
  ['gintama', 'd1a495f46245', '[CBT] Gintama S05E01 (BDRip 1920x1080 x264 10bit FLAC).mkv'],
  // The OVA inside the first season's pack: the private copy SeaDex lists for the OVA's id holds that one file.
  ['dragonMaidOva', '9a7f498c676f', "[Okay-Subs] Miss Kobayashi's Dragon Maid - 14 [E4427199].mkv"],
  // Unaired episodes interleaved in the TV run (08, 11, 13, 16): numbering on past the run would name 13.
  ['kamichuOva', '0f5c5792ad78', '[Judgment] Kamichu! - 08 [6AE62187].mkv'],
  // The second season numbered on in one TVDB season (S01E14-26 of 26).
  ['whiteAlbum2ndSeason', '1ce82c0cab2f', '[YURI] White Album  S01E14 [BD 720p x264 10bit FLAC].mkv']
]
for (const [name, hash, file] of keys) {
  const candidate = row(name, hash)
  assert.equal(proven(name, candidate), file, `${name} ${hash}`)
  assert.equal(seadexProvenRow(candidate, fixtures[name].target), true, `${name} ${hash}: the row's own listed files hold the key`)
  assert.equal(rowProof(candidate, fixtures[name].target), 'seadex', `${name} ${hash}`)
}

// The whole delivery: the plan selects SeaDex's file and the file verifier proves it (`proof.by` 'seadex'), the release's season and
// the target's AniList season apart.
{
  const candidate = row('gintama', '24be73035c1f')
  const torrent = manifest('gintama', candidate)
  const { delivery, verification } = manifestInspection(candidate, fixtures.gintama.target, torrent)
  assert.deepEqual(delivery.selectedFileIndexes.map((index) => leaf(torrent.files[index].path)), ['Gintama.S08E01.1080p.BluRay.Remux.AVC.FLAC.2.0-Sylvar.mkv'])
  assert.equal(delivery.proofSelected, 'seadex')
  assert.equal(verification.proof?.by, 'seadex', JSON.stringify(verification.conflicts))
  assert.equal(classifyDeliveryInspection({ manifest: torrent, verification, deliverySelectedFileIndexes: delivery.selectedFileIndexes,
    deliveryWholePackFallback: delivery.wholePackFallback }), 'accepted')
}

// 2. Guards.
// A torrent SeaDex lists for the entry holding only its second episode (`Tonari no Seki-kun - OVA 2`, `Re:Zero - Frozen Bond`), one part
// of three (`Gundam SEED Special Edition II`), or a run whose count is not the entry's (seven specials for six episodes) names no key.
for (const [name, hash] of [['tonariNoSekiSpecials', 'cf81fad05764'], ['reZeroMemorySnow', 'c67fdefa40f9'], ['gundamSeedSpecialEdition', 'a7faf66598a4'],
  ['gundamSeedSpecialEdition', '8b1cbad51ced']]) {
  const candidate = row(name, hash)
  assert.equal(proven(name, candidate), null, `${name} ${hash}`)
  assert.equal(seadexProvenRow(candidate, fixtures[name].target), false, `${name} ${hash}`)
}
assert.deepEqual(seadexKeyFiles(row('sevenForSixSpecials', '07f161fc9188'), fixtures.sevenForSixSpecials.target), [])
// The first of two one-episode specials: every copy SeaDex lists for it holds both (`- 88`, `- 89`), the season pack all thirty. SeaDex
// proves the special is in them, not which file it is.
for (const hash of ['1ca712082415', '2a6214e8c9f1']) assert.equal(proven('aotFinalChaptersSpecial1', row('aotFinalChaptersSpecial1', hash)), null)
// Maken-ki!'s best private torrent holds only the second OVA: one video for a two-episode entry names no key.
assert.ok(seadexKeyFiles(row('makenKiOva', '3536e98b8697'), fixtures.makenKiOva.target)
  .every((key) => !/Two - 00/.test(key.name)))

// Numbers that are a story's own, not the entry's order: Some-Stuffs numbers the four OVAs by the manga's episodes (02, 05, 09, 16),
// and its 02 spells Mutsukabe Hill, another key's title. The entry's first is Millionaire Village, 12GaugeShotgun's S01E01.
{
  const { target } = fixtures.kishibeRohanOva
  assert.equal(proven('kishibeRohanOva', row('kishibeRohanOva', 'b3bc27ffb3ac')), null)
  assert.equal(rowProof(row('kishibeRohanOva', 'b3bc27ffb3ac'), target), null)
  assert.deepEqual(seadexKeyFiles(row('kishibeRohanOva', 'b3bc27ffb3ac'), target).map((key) => key.name),
    ['Thus.Spoke.Kishibe.Rohan.S01E01.Episode.5.Millionaire.Village.1080p.BluRay.REMUX.AVC.Dual-Audio.FLAC.2.0-12GaugeShotgun.mkv'])
}
// The parent OVA's torrent SeaDex lists for its two Specials: as many files as the Specials have, each naming the parent's kind.
assert.deepEqual(seadexKeyFiles(row('kanokonSpecials', 'b3bd0498d71c'), fixtures.kanokonSpecials.target), [])
// Another key's title that is a name of the work itself (`Gintama Season 4`; `Hibike! Euphonium` is the second season's first
// episode's) names the franchise, not that key: the file stays the key. One that is no name of it refuses the file.
{
  const candidate = row('gintama', '24be73035c1f')
  const files = manifest('gintama', candidate).files
  const titled = (other) => ({ ...fixtures.gintama.target, episodeTitles: { ...fixtures.gintama.target.episodeTitles, other } })
  assert.equal(leaf(files[seadexProvenFileIndex(candidate, titled(['gintamaseason4']), files)].path), 'Gintama.S08E01.1080p.BluRay.Remux.AVC.FLAC.2.0-Sylvar.mkv')
  assert.equal(seadexProvenFileIndex(candidate, titled(['gintamas08e01']), files), -1)
}

// A row pinned to another AniList id (a related entry's listing) proves nothing for this one, nor one without SeaDex's flag.
{
  const related = row('gintama', '24be73035c1f', { sourceAnilistId: 20996 })
  assert.equal(proven('gintama', related), null)
  assert.equal(rowProof(related, fixtures.gintama.target), null)
  assert.equal(proven('gintama', row('gintama', '24be73035c1f', { seadex: false })), null)
}
// The listed name with another size is another file.
{
  const candidate = row('gintama', '24be73035c1f')
  const files = manifest('gintama', candidate).files.map((file) => ({ ...file, length: file.length + 1 }))
  assert.equal(seadexProvenFileIndex(candidate, fixtures.gintama.target, files), -1)
}
// An entry whose episode count is unknown (an airing ONA) has no run to count.
assert.deepEqual(seadexKeyFiles(row('gintama', '24be73035c1f'), { ...fixtures.gintama.target, episodes: null }), [])

// 3. The name gate: the season the target's own TVDB mapping gives it (`Season 8` for AniList's `Gintama Season 4`) stands for its own
// only on a row tied to this very entry apart from the season: SeaDex's listing for the target's id, or the line naming the target by an
// own title exactly (`| Gintama.`, the full stop and all) and no related work. A number the line states must fit the target's run.
{
  const target = fixtures.gintama.target
  const resolve = async (line, opts = {}, against = target) => resolveReleaseToTarget(await parseReleaseTitle(line), against, { host: 'nyaa', releaseTitle: line, ...opts })
  const titled = '[Sylvar] Gintama Season 8 (BD Remux 1080p x264 8-bit FLAC) | Gintama.'
  const bare = '[Sylvar] Gintama Season 8 (BD Remux 1080p x264 8-bit FLAC)'
  assert.equal((await resolve(titled)).ok, true)
  assert.equal((await resolve(bare, { seadex: true, sourceAnilistId: target.anilistId })).ok, true)
  // TVDB's number alone, the franchise head without the target's own punctuation, or SeaDex's lookup for another entry: refused.
  assert.equal((await resolve(bare)).ok, false)
  assert.equal((await resolve(`${bare} | Gintama`)).ok, false)
  assert.equal((await resolve(bare, { seadex: true, sourceAnilistId: 20996 })).reason, 'wrong_season')
  // A number past the target's run under that season, or a line also naming a related work.
  assert.equal((await resolve('[Grp] Gintama Season 8 - 13 | Gintama.')).ok, false)
  const related = { ...target, relatedTitles: [...(target.relatedTitles || []), { id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 51, year: 2015, titles: ['Gintama°'] }] }
  assert.equal((await resolve(`${titled} | Gintama°`, {}, related)).reason, 'wrong_season')
  // A related work answering to a name of that season, or a target TVDB maps to another season.
  const named = { ...target, relatedTitles: [...(target.relatedTitles || []), { id: 1, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2018, titles: ['Gintama Season 8'] }] }
  assert.equal((await resolve(titled, {}, named)).reason, 'wrong_season')
  assert.equal((await resolve(titled, {}, { ...target, mappedSeason: 7 })).reason, 'wrong_season')
  // SeaDex's lookup for the target's own id settles the work whatever season the line states (a group's own count, not TVDB's): the
  // same lines pass pinned, and stay refused unpinned or pinned to a related entry.
  const pinned = { seadex: true, sourceAnilistId: target.anilistId }
  for (const line of ['[Sylvar] Gintama S05 E01-E12 (BD Remux 1080p x264 8-bit FLAC)', bare]) {
    assert.equal((await resolve(line, pinned, { ...target, mappedSeason: 7 })).ok, true, line)
    assert.equal((await resolve(line, {}, { ...target, mappedSeason: 7 })).ok, false, line)
    assert.equal((await resolve(line, { seadex: true, sourceAnilistId: 20996 }, { ...target, mappedSeason: 7 })).reason, 'wrong_season', line)
  }
}

// 4. The search modal admits what the picker's proof admits (`judgeModalResults` runs `rowProof` as `pickAcceptableRelease` does): a
// SeaDex-proven row its name refuses is listed, and the same row pinned to a related entry's id is not.
{
  const settings = { trustedFirst: true, allowRemake: true, groups: [], blacklistGroups: [], resolution: '' }
  const listedTitles = async (items, target) => (await judgeModalResults(items, target, settings, { usenetOn: false }))
    .filter((r) => !r.possibleMatch).map((r) => r.title)
  for (const [name, hash, refusal] of [['gintama', 'd1a495f46245', 'wrong_season'], ['dragonMaidOva', '9a7f498c676f', 'wrong_episode'],
    ['whiteAlbum2ndSeason', '1ce82c0cab2f', 'wrong_season'], ['kishibeRohanOva', 'c1e12934a236', 'wrong_season']]) {
    const { target } = fixtures[name]
    const candidate = { ...row(name, hash), trusted: true, seeders: 5 }
    // The shared judgement without the proof (`judgeRelease`, the modal's listing contradiction) refuses it: by the resolver or by the
    // listing verifier, both a refusal of its name.
    const named = await judgeRelease(candidate, target, applyIndexerMetadata(await parseReleaseTitle(candidate.title), candidate), { listing: 'contradiction' })
    assert.equal(named.ok, false, `${name} ${hash}: the name refuses it`)
    assert.equal(named.reason, refusal, `${name} ${hash}`)
    assert.deepEqual(await listedTitles([candidate], target), [candidate.title], `${name} ${hash}: the modal lists it on SeaDex's proof`)
    assert.deepEqual(await listedTitles([{ ...candidate, sourceAnilistId: target.anilistId + 1 }], target), [], `${name} ${hash}: pinned to another id`)
  }
}

console.log('seadexProof selftest: ok')
