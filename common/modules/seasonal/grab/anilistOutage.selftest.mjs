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
import { fromMalApi, outageMedia, resetOutageMetadataForTest } from './outageMetadata.js'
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
const sequelEdge = { relationType: 'SEQUEL', node: { id: 182255, type: 'ANIME', format: 'TV', title: { romaji: 'Sousou no Frieren 2nd Season' } } }
const cachedAniList = {
  ...anilistShape,
  synonyms: ['Frieren at the Funeral'],
  relations: { edges: [sequelEdge] }
}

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

// 5. The order of sources (owner, "It can run on like mal or anidb data right"): AniList's cached record untouched; else MAL's
// official API over what the fallback held; a MAL that cannot answer is noted and counts as nothing, never waited on.
{
  const malAnswer = {
    id: 52991,
    title: 'Sousou no Frieren',
    alternative_titles: { synonyms: ['Frieren at the Funeral'], en: 'Frieren: Beyond Journey\'s End', ja: '葬送のフリーレン' },
    start_date: '2023-09-29',
    end_date: '2024-03-22',
    media_type: 'tv',
    status: 'finished_airing',
    num_episodes: 28,
    average_episode_duration: 1475,
    rating: 'pg_13',
    genres: [{ id: 2, name: 'Adventure' }],
    related_anime: [{ node: { id: 59978, title: 'Sousou no Frieren 2nd Season' }, relation_type: 'sequel' }]
  }
  /** @type {Array<{ url: string, headers: any }>} */
  const asked = []
  const answering = (answer) => async (url, init) => {
    asked.push({ url: String(url), headers: init?.headers })
    return answer()
  }
  const notes = []
  const note = (message) => notes.push(message)
  resetOutageMetadataForTest()
  assert.equal(await outageMedia(merged, { fetch: answering(() => new Response('{}')), malClientId: 'client', note }), merged, 'AniList\'s own record is used as is')
  assert.equal(asked.length, 0, 'and MAL is not asked')

  const fromMal = await outageMedia(kitsu, { fetch: answering(() => new Response(JSON.stringify(malAnswer), { status: 200 })), malClientId: 'client', note })
  assert.equal(asked.length, 1)
  assert.match(asked[0].url, /^https:\/\/api\.myanimelist\.net\/v2\/anime\/52991\?fields=/, 'the official API only')
  assert.equal(asked[0].headers['X-MAL-CLIENT-ID'], 'client', 'with the app\'s registered client')
  assert.equal(fromMal[FALLBACK_SOURCE_KEY], 'mal')
  assert.equal(fromMal.id, 154587, 'the AniList id is kept')
  assert.equal(fromMal.duration, 25, 'MAL\'s own runtime')
  assert.deepEqual(fromMal.relations.edges.map((edge) => [edge.relationType, edge.node.idMal, edge.node.format]), [['SEQUEL', 59978, undefined]],
    'MAL\'s relations, the related work\'s format unknown')
  const malTarget = target(fromMal)
  assert.equal(malTarget.metadataSource, 'mal')
  assert.equal((await judge(ownRow, malTarget)).reason, FALLBACK_METADATA_UNPROVEN, 'MAL data is no AniList record: id-bound proof only')
  // Reused within the outage: no second request.
  await outageMedia(kitsu, { fetch: answering(() => new Response(JSON.stringify(malAnswer), { status: 200 })), malClientId: 'client', note })
  assert.equal(asked.length, 1)

  // MAL down, slow or refusing: noted, the held record stands, nothing waits.
  for (const [label, fail] of [['HTTP 503', () => new Response('', { status: 503 })], ['network', () => { throw new TypeError('fetch failed') }],
    ['timeout', () => { throw new DOMException('The operation timed out.', 'TimeoutError') }]]) {
    resetOutageMetadataForTest()
    notes.length = 0
    const held = await outageMedia(kitsu, { fetch: answering(fail), malClientId: 'client', note })
    assert.equal(held, kitsu, label)
    assert.ok(notes.some((message) => /going on without it/.test(message)), label)
  }
  // No MAL id anywhere: no request, noted. The ani.zip mapping names one when the held record does not.
  resetOutageMetadataForTest()
  notes.length = 0
  const before = asked.length
  const noMal = { ...kitsu, idMal: undefined }
  assert.equal(await outageMedia(noMal, { fetch: answering(() => new Response(JSON.stringify(malAnswer))), malClientId: 'client', note }), noMal)
  assert.equal(asked.length, before)
  assert.ok(notes.some((message) => /no MAL id/.test(message)))
  const malMapping = { mappings: { mal_id: 52991 } }
  const mapped = await outageMedia(noMal, { fetch: answering(() => new Response(JSON.stringify(malAnswer))), malClientId: 'client', note, mappings: malMapping })
  assert.equal(mapped.idMal, 52991)
  // What MAL leaves out stays unknown: `num_episodes: 0` is MAL's "unknown", not zero episodes.
  assert.equal(fromMalApi({ ...malAnswer, num_episodes: 0, average_episode_duration: 0 }, 154587).episodes, undefined)
  assert.equal(fromMalApi({ ...malAnswer, num_episodes: 0, average_episode_duration: 0 }, 154587).duration, undefined)
  assert.equal(fromMalApi({ ...malAnswer, rating: 'rx' }, 154587).isAdult, true)
  resetOutageMetadataForTest()
}

// 6. The queue no longer skips fallback-only media, and reads the MAL record through `outageMedia`.
const queue = fs.readFileSync(new URL('./workQueue.js', import.meta.url), 'utf8')
assert.ok(!/skipping fallback-only metadata/.test(queue) && !/if \(media\[FALLBACK_SOURCE_KEY\]\) \{\s*debug\([^)]*\)\s*continue/.test(queue))
assert.match(queue, /media = await outageMedia\(listMedia, \{ fetch: globalThis\.fetch, malClientId,/)

console.log('anilistOutage selftest: ok')
