// scripts/identity-offline.mjs: Shiru's identity judgement over an offline catalog (the release index's attribution).
//
// Fixture: Chou Denji Robo Combattler V (AniList 1068) as the full-d4dac591 run recorded it (identity.fixtures.json): the library
// entry and the delivered release `Chou Denji Robo Combattler V (1976)(480p BD)[scs]` with its 54-file torrent manifest. The
// catalog here has no ani.zip mapping for it, as an index catalog may not. The target is the one AutoGrab's queue builds
// (buildGrabTarget).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createOfflineIdentity, IDENTITY_OFFLINE_VERSION } from './identity-offline.mjs'
import { latestAiredEpisode } from '../common/modules/seasonal/grab/airing.js'

const fx = JSON.parse(fs.readFileSync(new URL('../common/modules/seasonal/grab/fixtures/identity.fixtures.json', import.meta.url), 'utf8'))
const voltes = { ...fx.media, id: 9990001, idMal: null, title: { romaji: 'Chou Denji Machine Voltes V', english: 'Voltes V' }, synonyms: [], relations: { edges: [] } }

const identity = await createOfflineIdentity({ entries: [fx.media, voltes], mappingsFor: () => null })
assert.match(identity.version, /^identity-offline-v2\+identity-service-v\d+$/)
assert.equal(identity.version, IDENTITY_OFFLINE_VERSION)
const ask = (release) => identity.identify({ anilistId: fx.media.id, episode: 1, ...release })

// The recorded torrent with its files, bound by the info hash: AutoGrab's own episode-1 file.
const match = await ask({ title: fx.selected.title, infoHash: fx.manifest.infoHash, files: fx.manifest.files })
assert.equal(match.verdict, 'match', JSON.stringify(match.evidence?.files))
assert.deepEqual(match.evidence.files.selected, [fx.selectedFiles[0]])
// The target is AutoGrab's grab target: the catalog's literal titles, the whole series aired (a finished show reads as its
// full run, never as a one-episode work: the library export's `mediaStatus` is read as AniList's `status`), the unattended
// group scope.
const target = identity.targetFor(fx.media.id, 1)
assert.equal(target.anilistId, fx.media.id)
assert.ok(target.rawSearchTitles?.length)
assert.equal(target.groupScope, 'autograb')
assert.equal(fx.media.status, undefined)
assert.equal(target.latestAired, fx.media.episodes)
assert.equal(identity.targetFor(424242, 1), null)

// No file list: the name alone never matches.
assert.equal((await ask({ title: fx.selected.title })).verdict, 'unproven')
// Files without the info hash bind nothing.
assert.notEqual((await ask({ title: fx.selected.title, files: fx.manifest.files })).verdict, 'match')
// Another work of the catalog: refused by the name.
assert.equal((await ask({ title: '[Grp] Chou Denji Machine Voltes V - 01 [DVD]' })).verdict, 'refused')
// Another work's files under the right name: never a match.
const other = fx.manifest.files.map((file) => ({ ...file, path: file.path.replace(/Combattler V/g, 'Voltes V') }))
assert.notEqual((await ask({ title: fx.selected.title, infoHash: fx.manifest.infoHash, files: other })).verdict, 'match')
// An id the catalog lacks: an error, not a verdict.
assert.equal((await identity.identify({ anilistId: 424242, episode: 1, title: fx.selected.title })).verdict, 'error')

// The newest aired episode, AutoGrab's queue rule (airing.js): next airing minus one, else the latest aired schedule node, else a
// finished show's count.
const now = Date.UTC(2026, 0, 10) // seconds below are airingAt, as AniList gives them
const at = (d) => Date.UTC(2026, 0, d) / 1000
assert.equal(latestAiredEpisode({ nextAiringEpisode: { episode: 5 }, episodes: 12 }, now), 4)
assert.equal(latestAiredEpisode({ airingSchedule: { nodes: [{ episode: 1, airingAt: at(1) }, { episode: 3, airingAt: at(8) }, { episode: 2, airingAt: at(8) }, { episode: 4, airingAt: at(15) }] } }, now), 3)
assert.equal(latestAiredEpisode({ status: 'FINISHED', episodes: 26 }, now), 26)
assert.equal(latestAiredEpisode({ status: 'RELEASING', episodes: null }, now), 0)
assert.equal(latestAiredEpisode(null), 0)

console.log('identity-offline selftest ok')
