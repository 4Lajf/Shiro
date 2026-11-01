// AutoGrab during an AniList outage (owner 2026-11-01, E7: "do that"). The queue builds a target from what the outage leaves it: a
// cached AniList record first (the fallback only fills its gaps and loses its marker, `mergeMedia`), else the fallback alone (Kitsu /
// Jikan, `metaSource`), whose target records that (`metadataSource`). Fields the fallback lacks stay unknown. A fallback-only target
// has no relations and few synonyms, so `judgeRelease` admits a row only on a proof bound to the target's own ids (the release index's
// hash, SeaDex's listing for the AniList id); a name match waits for AniList, never a wrong accept.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/anilistOutage.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fromKitsu, mergeMedia, FALLBACK_SOURCE_KEY } from '../../providers/fallback/normalize.js'
import { buildGrabTarget } from './grabTarget.js'
import { judgeRelease, FALLBACK_METADATA_UNPROVEN } from './identity.js'
import { MODAL_IDENTITY_UNPROVEN } from './modalJudge.js'
import { setReleaseIndexProofSource } from './releaseIndexProof.js'
import { seadexTorrentsFromResponse } from '../../anime/seadex.js'
import { DEFAULT_SEASONAL } from '../defaults.js'
import { parseReleaseTitle, applyIndexerMetadata } from '../../anime/anitomyParse.js'

// Kitsu's record of Sousou no Frieren (trimmed, as normalize.selftest.mjs reads it): what the fallback holds when AniList is out.
const kitsu = fromKitsu({
  id: '46474',
  attributes: {
    titles: { en: 'Frieren: Beyond Journey’s End', en_jp: 'Sousou no Frieren', ja_jp: '葬送のフリーレン' },
    canonicalTitle: 'Sousou no Frieren',
    abbreviatedTitles: [],
    startDate: '2023-09-29',
    endDate: '2024-03-22',
    ageRating: 'PG',
    subtype: 'TV',
    status: 'finished',
    episodeCount: 28,
    episodeLength: 24
  }
}, { anilistId: 154587, malId: 52991, categories: ['Fantasy', 'Adventure'] })
assert.equal(kitsu[FALLBACK_SOURCE_KEY], 'kitsu')

// The cached AniList record of the same entry: its relations and synonyms, the fields the fallback lacks.
const { [FALLBACK_SOURCE_KEY]: marker, ...anilistShape } = kitsu
const cachedAniList = { ...anilistShape, synonyms: ['Frieren at the Funeral'],
  relations: { edges: [{ relationType: 'SEQUEL', node: { id: 182255, type: 'ANIME', format: 'TV', title: { romaji: 'Sousou no Frieren 2nd Season' } } }] } }

const target = (media) => buildGrabTarget(media, { episode: 5, settings: DEFAULT_SEASONAL, progress: 4, latestAired: 28, groupScope: 'autograb' })
const judge = async (item, t, opts = { proof: true }) => judgeRelease(item, t, applyIndexerMetadata(await parseReleaseTitle(item.title), item), opts)
const row = (title, extra = {}) => ({ title, host: 'nyaa', infoHash: 'ab'.repeat(20), trusted: true, seeders: 20, ...extra })
const ownRow = row('[Erai-raws] Sousou no Frieren - 05 [1080p][Multiple Subtitle][0123ABCD].mkv')

// 1. A cached AniList record stands in for AniList: the merge keeps it whole and unmarked, and its target is AniList's as before.
const merged = mergeMedia(cachedAniList, kitsu)
assert.equal(merged[FALLBACK_SOURCE_KEY], undefined, 'the cached record is AniList data, not fallback data')
assert.deepEqual(merged.relations, cachedAniList.relations)
const cachedTarget = target(merged)
assert.ok(!('metadataSource' in cachedTarget), 'no marker on an AniList-backed target: AutoGrab decides as with AniList up')
assert.equal((await judge(ownRow, cachedTarget)).ok, true, 'the own episode is taken by its name')

// 2. The fallback alone: the target runs, says where its data came from, and keeps what the fallback lacks unknown.
const fallbackTarget = target(kitsu)
assert.equal(fallbackTarget.metadataSource, 'kitsu')
assert.equal(fallbackTarget.episodes, 28)
assert.equal(fallbackTarget.duration, 24)
assert.equal(fallbackTarget.airedAt, undefined, 'no airing schedule in the fallback: no air time guessed')
assert.equal(fallbackTarget.anidbAid, undefined, 'no mapping: no AniDB id guessed')
// A name alone is not enough: the own episode's row waits for AniList, and so does a sequel's.
const named = await judge(ownRow, fallbackTarget)
assert.equal(named.ok, false)
assert.equal(named.reason, FALLBACK_METADATA_UNPROVEN)
const sequel = await judge(row('[Erai-raws] Sousou no Frieren 2nd Season - 05 [1080p][Multiple Subtitle].mkv'), fallbackTarget)
assert.equal(sequel.ok, false, 'a sequel\'s row is never taken on fallback metadata')
// Every gate of the one judgement holds it: the ladder's stop test and the foreign fallback too.
for (const opts of [{ gate: 'ladder' }, { listing: 'contradiction', gate: 'foreign' }]) {
  assert.equal((await judge(ownRow, fallbackTarget, opts)).ok, false, JSON.stringify(opts))
}
// The modal lists it as possibly inaccurate rather than hiding it.
assert.ok(MODAL_IDENTITY_UNPROVEN.has(FALLBACK_METADATA_UNPROVEN))

// 3. A proof bound to the target's ids admits it: the release index proving the hash for the AniList id's episode.
setReleaseIndexProofSource((t) => Number(t.anilistId) === 154587 && Number(t.nextEpisode) === 5 ? [{ btih: 'ab'.repeat(20), file: ownRow.title, size: null }] : [])
try {
  const proven = await judge(ownRow, fallbackTarget)
  assert.equal(proven.ok, true)
  assert.equal(proven.proof, 'hash')
  assert.equal(proven.episode, 5)
  assert.equal((await judge({ ...ownRow, host: 'sukebei' }, fallbackTarget)).ok, true, 'the hash lifts the adult-tracker rule, as everywhere')
  assert.equal((await judge({ ...ownRow, infoHash: 'cd'.repeat(20) }, fallbackTarget)).ok, false, 'another torrent of the same name is not proven')
} finally {
  setReleaseIndexProofSource(null)
}

// 4. SeaDex's listing for the target's own AniList id admits its key file (the real Gintama. listing of seadexProof.fixtures.json);
// pinned to another id it does not.
{
  const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/seadexProof.fixtures.json', import.meta.url), 'utf8'))
  const { target: gintama, seadexResponse, rows } = fixtures.gintama
  const fallbackGintama = { ...gintama, metadataSource: 'kitsu', mediaIsAdult: false, mediaGenres: ['Action'] }
  const listed = rows.find((r) => r.infoHash.startsWith('24be73035c1f'))
  const listing = seadexTorrentsFromResponse(seadexResponse, gintama.anilistId)[0].listing
  const sylvar = { title: listed.title, infoHash: listed.infoHash, seadex: true, sourceAnilistId: gintama.anilistId, sourceFiles: listing, trusted: true, seeders: 5 }
  const proven = await judge(sylvar, fallbackGintama)
  assert.equal(proven.ok, true)
  assert.equal(proven.proof, 'seadex')
  const other = await judge({ ...sylvar, sourceAnilistId: gintama.anilistId + 1 }, fallbackGintama)
  assert.equal(other.ok, false, 'pinned to another id')
}

// 5. The queue no longer skips fallback-only media.
const queue = fs.readFileSync(new URL('./workQueue.js', import.meta.url), 'utf8')
assert.ok(!/skipping fallback-only metadata/.test(queue) && !/if \(media\[FALLBACK_SOURCE_KEY\]\) \{\s*debug\([^)]*\)\s*continue/.test(queue))

console.log('anilistOutage selftest: ok')
