// The release index's answers as search rows (`releaseIndexSearch.js`): asked by (AniList id, episode), they reach releases no title
// search spells, and the name stage and the walk's file proof decide them as any Nyaa row.
//
// Real cases (fixture: targets built by this commit's buildTarget, the index's own answers, the torrents' real file lists from the
// AnimeTosho dump). `Wakaba*Girl: Onsen Tsukaritai` and `Kinnikuman: Kinnikusei Oui Soudatsu-hen` ended no_match in the integ-1b270bf1
// replay. `Bleach: Memories in the Rain` is an answer the index's own review judged wrong (it names the `Shinigami extra` omake): the walk
// takes the OVA file instead. The guards are wrong answers the walk refuses: a sibling OVA's pack (Ichigo 100%) and the full Movie 10 for
// Detective Conan's recap special.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { releaseIndexSearchRows, setReleaseIndexCandidateSource } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { resolveReleaseToTarget } from '../common/modules/seasonal/grab/resolve.js'
import { manifestInspection, classifyDeliveryInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { parseReleaseTitle, applyIndexerMetadata } from '../common/modules/anime/anitomyParse.js'

const fixture = JSON.parse(fs.readFileSync(new URL('./release-index-search.fixture.json', import.meta.url), 'utf8'))
const leaf = (path) => String(path).split('/').at(-1)
const answers = Object.fromEntries(Object.entries(fixture.cases).map(([name, c]) => [c.target.anilistId, [c.answer]]))

// 1. Nothing connected: no rows (the app until the index API is hosted).
setReleaseIndexCandidateSource(null)
assert.deepEqual(releaseIndexSearchRows(fixture.cases.wakabaVol07.target), [])

// 2. Connected: one Nyaa row per answer with a Nyaa id, untrusted and unmeasured, never episode-addressed.
setReleaseIndexCandidateSource((target) => answers[target.anilistId] || [])
const [wakaba] = releaseIndexSearchRows(fixture.cases.wakabaVol07.target)
assert.equal(wakaba.infoHash, fixture.cases.wakabaVol07.answer.btih)
assert.equal(wakaba.title, '[SallySubs] Wakaba Girl - Vol.07 [BD 1080p FLAC]')
assert.equal(wakaba.host, 'nyaa')
assert.equal(wakaba.nyaaUrl, 'https://nyaa.si/view/816182')
assert.equal(wakaba.link, 'https://nyaa.si/download/816182.torrent')
assert.equal(wakaba.trusted, false)
assert.equal(wakaba.seeders, null)
assert.notEqual(wakaba.episodeAddressed, true)
// A release the index knows only off Nyaa (no id for the existence check or the link) gives no row (`[Beatrice-Raws] Asura`).
assert.equal(fixture.cases.asuraFilm.answer.nyaa, 0)
assert.deepEqual(releaseIndexSearchRows(fixture.cases.asuraFilm.target), [])
// Malformed answers and a failing source give nothing; a repeated hash one row.
setReleaseIndexCandidateSource(() => [{ btih: 'x', name: 'A', nyaa: 1 }, { btih: 'a'.repeat(40), name: '', nyaa: 1 }, { btih: 'b'.repeat(40), name: 'B', nyaa: 'n' },
  { btih: 'C'.repeat(40), name: 'C - 01', nyaa: 7 }, { btih: 'c'.repeat(40), name: 'C - 01', nyaa: 7 }])
assert.deepEqual(releaseIndexSearchRows({ anilistId: 1 }).map((row) => row.infoHash), ['c'.repeat(40)])
setReleaseIndexCandidateSource(() => { throw new Error('index down') })
assert.deepEqual(releaseIndexSearchRows({ anilistId: 1 }), [])
setReleaseIndexCandidateSource((target) => answers[target.anilistId] || [])

// 3. The walk decides each row on its own name and files.
async function walk (name) {
  const { target, manifest } = fixture.cases[name]
  const [item] = releaseIndexSearchRows(target)
  const parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
  const resolved = await resolveReleaseToTarget(parsed, target, { host: item.host, episodeAddressed: item.episodeAddressed, releaseTitle: item.title, pubDate: item.pubDate })
  if (!resolved.ok) return { resolved }
  const inspection = manifestInspection({ ...item, matchedEpisode: resolved.episode }, target, manifest, { matchedEpisode: resolved.episode })
  const verdict = classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback })
  return { resolved, inspection, verdict, selected: inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)) }
}
for (const [name, file] of [['wakabaVol07', /Wakaba Girl - 14 \[BD/], ['kinnikuman', /Kinnikuman Scramble for The Throne 01/],
  ['bleachMemories', /Memories in the Rain OVA/]]) {
  const { resolved, inspection, verdict, selected } = await walk(name)
  assert.equal(resolved.ok, true, `${name}: ${resolved.reason}`)
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)}`)
  assert.equal(selected.length, 1, name)
  assert.match(selected[0], file, name)
}
for (const name of ['guardIchigoSibling', 'guardConanMovieForRecap']) {
  const { resolved, verdict } = await walk(name)
  assert.ok(!resolved.ok || verdict === 'rejected', `${name}: ${verdict}`)
}
setReleaseIndexCandidateSource(null)

console.log('release-index-search selftest: ok')
