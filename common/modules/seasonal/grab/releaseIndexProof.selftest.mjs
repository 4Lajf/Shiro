// Proof outside the name: the release index's hash proof (releaseIndexProof.js) and the episode's own title (episodeTitleProof).
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/releaseIndexProof.selftest.mjs
import assert from 'node:assert/strict'
import { hashProvenFileIndex, hashProvenRow, releaseIndexProofs, setReleaseIndexProofSource } from './releaseIndexProof.js'
import { episodeTitleProof, isDeliveryVideoPath, verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { seasonalManifestDeliverySelection } from './deliveryPlan.js'
import { ADULT_TRACKER_UNPROVEN, rowProof } from './pick.js'
import { judgeRelease } from './identity.js'
import { parseReleaseTitle, applyIndexerMetadata } from '../../anime/anitomyParse.js'

const hash = 'a'.repeat(40)
const other = 'b'.repeat(40)
const target = { anilistId: 1, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], format: 'TV', seasonHint: 1, nextEpisode: 2, absoluteEpisode: 7,
  episodes: 12, latestAired: 12, year: 2011, relatedTitles: [], episodeTitles: { own: ['amessagefromtheunknown'], other: ['thefirstdawn'] } }
const verify = (files, opts = {}) => verifyBenchmarkTorrentManifest({ title: opts.title || files[0].path, infoHash: hash }, target,
  { infoHash: hash, name: opts.name || files[0].path, files }, { selectedFileIndexes: opts.selected || [0], ...(opts.wholePackFallback ? { wholePackFallback: true } : {}) })

// No source connected (the app until the index API is hosted): nothing is hash-proven.
setReleaseIndexProofSource(null)
assert.deepEqual(releaseIndexProofs(target), [])
assert.equal(hashProvenRow(target, hash), false)

// A connected source proves a torrent's file by its name and byte length.
setReleaseIndexProofSource((t) => Number(t.anilistId) === 1 && Number(t.nextEpisode) === 2 ? [{ btih: hash, file: 'Saga Pack/Saga - 09.mkv', size: 500 }] : [])
const pack = [{ path: 'Saga Pack/Saga - 08.mkv', length: 400 }, { path: 'Saga Pack/Saga - 09.mkv', length: 500 }, { path: 'Saga Pack/Saga - 10.mkv', length: 600 }]
assert.equal(hashProvenRow(target, hash), true)
assert.equal(hashProvenRow(target, other), false, 'another torrent')
assert.equal(hashProvenRow({ ...target, nextEpisode: 3 }, hash), false, 'another episode')
assert.equal(hashProvenFileIndex(target, hash, pack, isDeliveryVideoPath), 1)
assert.equal(hashProvenFileIndex(target, hash, pack.map((f) => ({ ...f, length: f.length + 1 })), isDeliveryVideoPath), -1, 'same name, other bytes')
// The delivery selects the proven file and the verifier accepts it whatever its number says; never an unsafe torrent.
const selection = seasonalManifestDeliverySelection(target, 'Saga Pack', { infoHash: hash, name: 'Saga Pack', files: pack })
assert.deepEqual(selection.selectedFileIndexes, [1])
assert.equal(selection.proofSelected, 'hash')
const proven = verify(pack, { selected: [1], name: 'Saga Pack', title: 'Saga Pack' })
assert.equal(proven.verdict, 'verified')
assert.equal(proven.proof?.by, 'hash')
// An executable the delivery leaves out does not stop the proof (refusal audit N2); a whole-pack fallback that would download it does.
const deselected = verify([...pack, { path: 'Saga Pack/setup.exe', length: 10 }], { selected: [1], name: 'Saga Pack', title: 'Saga Pack' })
assert.equal(deselected.torrentSafety.verdict, 'deselected')
assert.equal(deselected.proof?.by, 'hash')
const unsafe = verify([...pack, { path: 'Saga Pack/setup.exe', length: 10 }], { selected: [1], name: 'Saga Pack', title: 'Saga Pack', wholePackFallback: true })
assert.notEqual(unsafe.proof?.by, 'hash', 'an unsafe torrent is never proven')
assert.equal(rowProof({ title: 'Saga Pack', infoHash: hash }, target), 'hash', 'the picker admits the proven row')
setReleaseIndexProofSource(null)
console.log('PASS release-index proof: a connected source proves a file by name and bytes; nothing without a source; never an unsafe torrent')

// The episode's own title settles which episode once a name settled the work (`Mushoku Tensei S01E12 - The Woman with the Demon Eyes`
// is Part 2's episode 1): not a file of another work led by the target's words, not another key's title, not a title shorter than
// eight letters or one a work's name holds.
assert.equal(episodeTitleProof('[Grp] Example Saga - 07 - A Message from the Unknown [480p].mkv', target), true, 'the key absolute number')
// Never against the key's own numbers: another number, an episode 0 or season-0 special reusing the title (Akuma no Riddle 12, Kimi ni
// Todoke `S02E00 Kataomoi`, Eminence in Shadow `S00E24`), a special's kind word.
assert.equal(episodeTitleProof('[Grp] Example Saga - 12 - A Message from the Unknown [480p].mkv', target), false, 'another number')
assert.equal(episodeTitleProof('Example Saga - S02E00 - Special A Message from the Unknown.mkv', target), false, 'an episode 0 special')
assert.equal(episodeTitleProof('Example Saga - S00E24 - A Message from the Unknown.mkv', target), false, 'season zero')
assert.equal(episodeTitleProof('[Grp] Example Saga - A Message from the Unknown [480p].mkv', target), true, 'no number at all')
// A long run's four-digit number in the title's slot is read too: a pack filed 8 episodes off its keys' titles (Pokémon XYZ `- 0913 -`
// for key 25, absolute 921) proves nothing.
assert.equal(episodeTitleProof('Example Saga - 0913 - A Message from the Unknown.mkv', { ...target, absoluteEpisode: 921 }), false, 'another four-digit number')
assert.equal(episodeTitleProof('Example Saga - 0921 - A Message from the Unknown.mkv', { ...target, absoluteEpisode: 921 }), true, 'the key absolute in four digits')
assert.equal(verify([{ path: '[Grp] Example Saga - 07 - A Message from the Unknown [480p].mkv', length: 5e8 }]).proof?.by, 'title')
assert.notEqual(verify([{ path: '[Grp] Example Saga Kigyou Dai Guard - 02 - A Message from the Unknown [480p].mkv', length: 5e8 }]).verdict, 'verified',
  'another work led by two own words')
assert.equal(episodeTitleProof('[Grp] Example Saga - 07 - A Message from the Unknown - The First Dawn [480p].mkv', target), false, 'another key\'s title too')
assert.equal(episodeTitleProof('[Grp] Another Show - 02 - A Message from the Unknown [480p].mkv', target), false, 'no franchise name')
assert.equal(episodeTitleProof('Example Saga (Season 1)/S01E07-A Message from the Unknown.mkv', target), true, 'the franchise named by a folder')
assert.equal(episodeTitleProof('S01E07-A Message from the Unknown.mkv', target, 'Example Saga (Season 1) [BD]'), true, 'the franchise named by the torrent')
assert.equal(episodeTitleProof('[Grp] Example Saga - 07 - Message [480p].mkv', { ...target, episodeTitles: { own: ['message'], other: [] } }), false, 'a short title')
assert.equal(episodeTitleProof('[Grp] Example Saga - 07 - Example Saga Returns [480p].mkv',
  { ...target, episodeTitles: { own: ['examplesagareturns'], other: [] } }), false, 'a title a work\'s name holds')
assert.equal(rowProof({ title: '[Grp] Example Saga - 07 - A Message from the Unknown [480p].mkv', infoHash: other }, target), 'title')
console.log('PASS episode-title proof: the episode\'s own title settles the episode once a name settled the work')

// Only the hash proof lifts the adult-tracker refusal (owner spec audit item 2, Kokuhaku): the same title-proven row found on sukebei
// for a work AniList marks neither adult nor Hentai is refused (`ADULT_TRACKER_UNPROVEN`); the release index proving its hash admits it
// there. (The modal's own listing, the contradiction alone, is the separate modal-strictness item.)
{
  const plain = { ...target, mediaIsAdult: false, mediaGenres: ['Drama'] }
  const line = '[Grp] Example Saga - 07 - A Message from the Unknown [480p].mkv'
  const judge = async (item, t, opts) => judgeRelease(item, t, applyIndexerMetadata(await parseReleaseTitle(item.title), item), opts)
  const onNyaa = await judge({ title: line, infoHash: other, host: 'nyaa' }, plain, { proof: true })
  assert.equal(onNyaa.ok, true, 'on nyaa the title proof stands')
  for (const where of [{ host: 'sukebei' }, { host: 'nyaa', guid: 'https://sukebei.nyaa.si/view/1' }]) {
    const item = { title: line, infoHash: other, ...where }
    assert.equal(rowProof(item, plain), 'title', 'the proof itself still reads')
    const judged = await judge(item, plain, { proof: true })
    assert.equal(judged.ok, false, JSON.stringify(where))
    assert.equal(judged.reason, ADULT_TRACKER_UNPROVEN)
    // A row the name refuses outright (another episode's number) is not admitted on sukebei by its title either.
    const renumbered = await judge({ ...item, title: line.replace(' - 07 - ', ' - 05 - ') }, plain, { proof: true })
    assert.equal(renumbered.ok, false)
    // A work AniList marks adult (or Hentai) keeps the title proof there.
    for (const adult of [{ mediaIsAdult: true }, { mediaGenres: ['Hentai'] }]) {
      assert.equal((await judge(item, { ...plain, ...adult }, { proof: true })).ok, true, JSON.stringify(adult))
    }
  }
  setReleaseIndexProofSource((t) => t === plain ? [{ btih: other, file: line, size: null }] : [])
  try {
    const judged = await judge({ title: line, infoHash: other, host: 'sukebei' }, plain, { proof: true })
    assert.equal(judged.ok, true)
    assert.equal(judged.proof, 'hash')
  } finally {
    setReleaseIndexProofSource(null)
  }
}
console.log('PASS adult tracker: only the release index\'s hash proof lifts its refusal; a title proof never does')
