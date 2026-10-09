// Relation-proven standalone extra rule: positives and the negatives that must stay unproven.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/standalone-extra-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import {
  buildStandaloneExtraIndex,
  extraBaseKey,
  extraFamilyKey,
  installStandaloneExtraIndex,
  resetStandaloneExtraIndexForTest
} from '../common/modules/seasonal/grab/standaloneExtraIndex.js'
import { extrasRelationStatus } from '../common/modules/seasonal/grab/episodeMapping.js'

const node = (id, format, romaji, extra = {}) => ({ id, type: 'ANIME', format, title: { romaji, english: null, native: null, userPreferred: romaji }, synonyms: [], ...extra })
const edge = (relationType, target) => ({ relationType, node: target })
const media = (id, format, romaji, edges, extra = {}) => ({ ...node(id, format, romaji, extra), relations: edges === undefined ? undefined : { edges } })

// ---- frozen corpus ----------------------------------------------------------------------
const zephyrTv = node(101, 'TV', 'Zephyr Academy')
const lumenS1 = node(110, 'TV', 'Lumen Drive')
const lumenS2 = node(111, 'TV', 'Lumen Drive 2nd Season')
const marrowTv = node(120, 'TV', 'Marrow Tide')
const cinderMovie = node(131, 'MOVIE', 'Cinder Vale Movie: Recap')
const quillTv = node(141, 'TV', 'Quill Garden')
const kestrelTv = node(150, 'TV', 'Kestrel Ride')
const riddleTv = node(160, 'TV', 'Riddle Hollow')
const library = [
  // P1: no relations at all, a name nothing else owns.
  media(1, 'OVA', 'Foobar Kanojo', [], { synonyms: ['FBK'] }),
  // P2: relations recorded, none of them PARENT; the OVA name carries its own marker.
  media(2, 'OVA', 'Zephyr Academy OVA', [edge('PREQUEL', zephyrTv)]),
  { ...zephyrTv, relations: { edges: [edge('SEQUEL', node(2, 'OVA', 'Zephyr Academy OVA'))] } },
  // N2: OVA of season 1 vs OVA of season 2; neither has a PARENT edge.
  media(3, 'OVA', 'Lumen Drive OVA', [edge('PREQUEL', lumenS1)]),
  media(4, 'OVA', 'Lumen Drive 2nd Season OVA', [edge('PREQUEL', lumenS2)]),
  { ...lumenS1, relations: { edges: [edge('SEQUEL', node(3, 'OVA', 'Lumen Drive OVA')), edge('SEQUEL', lumenS2)] } },
  { ...lumenS2, relations: { edges: [edge('SEQUEL', node(4, 'OVA', 'Lumen Drive 2nd Season OVA')), edge('PREQUEL', lumenS1)] } },
  // N3: specials sharing the parent's title (side story, and a real PARENT child).
  media(5, 'SPECIAL', 'Marrow Tide', [edge('SIDE_STORY', marrowTv)]),
  media(6, 'SPECIAL', 'Marrow Tide Specials', [edge('PARENT', marrowTv)]),
  { ...marrowTv, relations: { edges: [edge('SIDE_STORY', node(5, 'SPECIAL', 'Marrow Tide')), edge('SIDE_STORY', node(6, 'SPECIAL', 'Marrow Tide Specials'))] } },
  // N4: OVA beside a recap/compilation film of the same work.
  media(7, 'OVA', 'Cinder Vale OVA', [edge('ALTERNATIVE', cinderMovie)]),
  { ...cinderMovie, relations: { edges: [edge('ALTERNATIVE', node(7, 'OVA', 'Cinder Vale OVA'))] } },
  // N1: same-title TV/OVA sibling pair (related), and an unrelated same-title pair.
  media(8, 'OVA', 'Quill Garden', [edge('SIDE_STORY', quillTv)]),
  { ...quillTv, relations: { edges: [edge('SIDE_STORY', node(8, 'OVA', 'Quill Garden'))] } },
  media(9, 'OVA', 'Harrow Bell', []),
  media(10, 'TV', 'Harrow Bell', []),
  // OVA vs TV: unrelated TV shares the base name; the OVA's name says OVA.
  media(11, 'OVA', 'Garnet Shore OVA', []),
  media(12, 'TV', 'Garnet Shore', []),
  // Remake / same title, different year.
  media(13, 'OVA', 'Hollow Crown', [], { seasonYear: 1995 }),
  media(14, 'OVA', 'Hollow Crown', [], { seasonYear: 2015 }),
  // Unknown relation records.
  media(15, 'OVA', 'Velvet Orchard', undefined),
  media(16, 'OVA', 'Copper Meridian', []),
  media(17, 'TV', 'Unrelated Show', [edge('OTHER', node(16, 'OVA', 'Copper Meridian'))]),
  media(18, 'OVA', 'Saffron Weir', [{ relationType: 'SEQUEL', node: { id: 901, format: 'TV', title: { romaji: 'Saffron Weir TV' } } }]),
  // Markerless OVA whose TV adaptation is titled `(TV)`.
  media(19, 'OVA', 'Ivory Lantern', []),
  media(20, 'TV', 'Ivory Lantern (TV)', []),
  // Unique ONA one-shot and a unique special.
  media(21, 'ONA', 'Tidal Arcade Kanojo', [], { episodes: 1 }),
  media(22, 'SPECIAL', 'Ember Quay Specials', []),
  // Mapping-title collisions the library cannot see: a SEQUEL pair and an unrelated pair whose
  // per-probe mapping titles (ani.zip/AniDB) share a name that no AniList title field carries.
  media(23, 'OVA', 'Aster Kaidashi', [edge('SEQUEL', node(24, 'OVA', 'Aster Kaidashi: Quiet Cafe'))]),
  media(24, 'OVA', 'Aster Kaidashi: Quiet Cafe', [edge('PREQUEL', node(23, 'OVA', 'Aster Kaidashi'))]),
  media(25, 'OVA', 'Haru no Kagerou', []),
  media(26, 'OVA', 'Fuyu no Tsurara', []),
  // A sequel whose name extends the target's word for word; releases often drop the suffix.
  media(27, 'OVA', 'Lunar Kanbu: Full Night', [edge('SEQUEL', node(28, 'OVA', 'Lunar Kanbu: Full Night R'))]),
  media(28, 'OVA', 'Lunar Kanbu: Full Night R', [edge('PREQUEL', node(27, 'OVA', 'Lunar Kanbu: Full Night'))]),
  // Two-hop franchise siblings (Ao Haru Ride: unwritten / PAGE.13): both OVAs hang off the TV
  // only, and the first carries the franchise-generic synonym `Kestrel Ride OVA`.
  media(29, 'OVA', 'Kestrel Ride: Unspoken', [edge('PREQUEL', kestrelTv)], { synonyms: ['Kestrel Ride OVA'] }),
  media(30, 'OVA', 'Kestrel Ride PAGE.13', [edge('SEQUEL', kestrelTv)]),
  { ...kestrelTv, relations: { edges: [edge('PREQUEL', node(30, 'OVA', 'Kestrel Ride PAGE.13')), edge('SEQUEL', node(29, 'OVA', 'Kestrel Ride: Unspoken'))] } },
  // A standalone special named after its TV (Akuma no Riddle Special): the SPECIAL marker set
  // also accepts NCOP/NCED/promo/trailer/preview, which the TV's own extras carry.
  media(31, 'SPECIAL', 'Riddle Hollow Special', [edge('PREQUEL', riddleTv)], { episodes: 1 }),
  { ...riddleTv, relations: { edges: [edge('SEQUEL', node(31, 'SPECIAL', 'Riddle Hollow Special'))] } },
  // Tobira wo Akete (1995) / Open the Door (AniList 1979): a 1995 OVA with no relations whose
  // names an unrelated, unlisted 1986 film (AniList 3192) also answers to. The film is NOT in
  // this library; `homonymFilm` below is the same pair with the film present.
  media(32, 'OVA', 'Kaimon Tobira (1995)', [], { episodes: 1, seasonYear: 1995, synonyms: ['Kaimon Tobira', 'Open the Gate'] })
]
const homonymFilm = media(33, 'MOVIE', 'Kaimon Tobira', [], { episodes: 1, seasonYear: 1986, title: { romaji: 'Kaimon Tobira', english: 'Open the Gate', native: null, userPreferred: 'Kaimon Tobira' } })

const index = buildStandaloneExtraIndex(library)
assert.deepEqual(buildStandaloneExtraIndex([...library].reverse()), index, 'index is independent of entry order')
assert.equal(JSON.stringify(buildStandaloneExtraIndex(library)), JSON.stringify(index), 'index serializes deterministically')
assert.equal(index.extras['1'].relations, 'standalone')
assert.equal(index.extras['6'].relations, 'parent')
assert.equal(index.extras['15'].relations, 'unknown', 'a missing relations field is unknown, not "no parent"')
assert.equal(index.extras['16'].relations, 'unknown', 'an unreciprocated inbound edge means an incomplete record')
assert.equal(index.extras['18'].relations, 'unknown', 'untyped edges are unknown')
assert.equal(extrasRelationStatus({ format: 'OVA' }), 'unknown')
assert.equal(extrasRelationStatus({ format: 'OVA', relations: { edges: [] } }), 'standalone')
assert.equal(extrasRelationStatus({ format: 'TV', relations: { edges: [] } }), null)
assert.equal(extraFamilyKey('Lumen Drive 2nd Season OVA'), extraFamilyKey('Lumen Drive OVA'))
assert.equal(extraFamilyKey('Show II OVA'), extraFamilyKey('Show OVA 2'))
assert.equal(extraBaseKey('Gekijouban Ivory Lantern'), extraBaseKey('Ivory Lantern (TV)'))
assert.notEqual(extraFamilyKey('Garnet Shore OVA'), extraFamilyKey('Garnet Shore'))

const related = (entry) => (entry.relations?.edges || []).filter(e => e.node.type === 'ANIME').map(e => ({
  id: e.node.id,
  nodeType: 'ANIME',
  relationType: e.relationType,
  format: e.node.format,
  episodes: null,
  year: null,
  titles: [e.node.title.romaji]
}))
function target (id, overrides = {}) {
  const entry = library.find(e => e.id === id)
  const titles = [entry.title.romaji, ...(entry.synonyms || [])]
  return {
    anilistId: id,
    format: entry.format,
    episodes: entry.episodes ?? 2,
    nextEpisode: 1,
    latestAired: entry.episodes ?? 2,
    title: entry.title.romaji,
    titles,
    rawSearchTitles: titles,
    seasonHint: null,
    extrasParentSeasonHint: null,
    relatedTitles: related(entry),
    collidedAliasKeys: [],
    year: entry.seasonYear ?? 2001,
    ...overrides
  }
}
const verdict = (title, t) => verifyBenchmarkCandidate({ title }, t)
// The proof also needs the line to state the target's own production year. `withYear` adds it
// (before the extension) unless the line already states it; every check below runs both ways.
const statesYear = (title, year) => new RegExp(`(?:^|[^0-9])${year}(?![0-9])`).test(title)
const withYear = (title, t) => statesYear(title, t.year) ? title
  : /\.(?:mkv|mp4)$/i.test(title) ? title.replace(/(\.(?:mkv|mp4))$/i, ` (${t.year})$1`) : `${title} (${t.year})`
const verified = (title, t) => {
  const dated = withYear(title, t)
  assert.equal(verdict(dated, t).verdict, 'verified', `${dated} should verify: ${JSON.stringify(verdict(dated, t))}`)
  if (dated !== title) {
    // Same line without the year: corpus uniqueness alone cannot see same-name works outside
    // the frozen corpus, so the parent-season question stays open.
    const v = verdict(title, t)
    assert.notEqual(v.verdict, 'verified', `${title} (no year) must stay unproven`)
    assert.ok(v.uncertainties.includes('unproven_extra_parent_season'), `${title}: ${JSON.stringify(v)}`)
  }
}
const notVerified = (title, t, flag) => {
  for (const line of new Set([title, withYear(title, t)])) {
    const v = verdict(line, t)
    assert.notEqual(v.verdict, 'verified', `${line} must stay unproven`)
    if (flag) assert.ok(v.uncertainties.includes(flag) || v.conflicts.includes(flag), `${line}: expected ${flag}, got ${JSON.stringify(v)}`)
  }
}

// ---- without an installed index nothing changes (production behaviour) ------------------
resetStandaloneExtraIndexForTest()
notVerified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1), 'unproven_extra_parent_season')
notVerified('[Grp] Foobar Kanojo - 01.mkv', target(1), 'unproven_extra_identity')

assert.deepEqual(installStandaloneExtraIndex(JSON.parse(JSON.stringify(index))), { ok: true })
assert.equal(installStandaloneExtraIndex({ ...index, version: 'other' }).ok, false)
assert.deepEqual(installStandaloneExtraIndex(index), { ok: true })

// ---- positives ---------------------------------------------------------------------------
verified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1))
verified('[Grp] Foobar Kanojo OVA [BD 1080p]', target(1, { episodes: 1, latestAired: 1 }))
verified('[Grp] Zephyr Academy OVA - 01.mkv', target(2))
verified('[Grp] Garnet Shore OVA - 01.mkv', target(11))
verified('[Grp] Tidal Arcade Kanojo ONA [1080p].mkv', target(21))
verified('[Grp] Ember Quay Specials - 01.mkv', target(22))

// ---- negatives ---------------------------------------------------------------------------
// Corpus uniqueness never stands in for the OVA marker: same-name works outside the corpus
// (a live-action drama, a Western TV cartoon) share the bare name and the episode numbers.
notVerified('[Grp] Foobar Kanojo - 01 [1080p].mkv', target(1), 'unproven_extra_identity')
notVerified('[Grp] Foobar Kanojo - 01-02 [1080p]', target(1), 'unproven_extra_identity')
notVerified('[Grp] Tidal Arcade Kanojo [1080p].mkv', target(21), 'unproven_extra_identity')
// Episode overrun: a range or episode beyond the extra's own count is another work's shape.
notVerified('[Grp] Foobar Kanojo - 01-12 [Batch].mkv', target(1))
notVerified('[Grp] Foobar Kanojo OVA - 01-26 [Batch]', target(1), 'unproven_extra_parent_season')
notVerified('[Grp] Foobar Kanojo OVA (01-12) [1080p]', target(1), 'unproven_extra_parent_season')
// An unknown episode count cannot bound a range: no standalone proof.
notVerified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1, { episodes: null }), 'unproven_extra_parent_season')
// An unknown production year cannot be stated by any line: no standalone proof.
assert.ok(verdict('[Grp] Foobar Kanojo OVA - 01 (2001).mkv', target(1, { year: null })).uncertainties.includes('unproven_extra_parent_season'))
// A name the library does not attest for the target (a mapping-only title) is unknown, never
// unique: another entry may own it through its own mapping. This blocks the whole proof, so
// even the library-attested spelling stays unproven. SEQUEL-related pair, then unrelated pair.
const mapped = (id, name) => {
  const base = target(id)
  return target(id, { mappingTitles: [name], titles: [...base.titles, name], rawSearchTitles: [...base.rawSearchTitles, name] })
}
for (const id of [23, 24]) {
  notVerified('[Grp] Aster Shopping Diary OVA - 01.mkv', mapped(id, 'Aster Shopping Diary'), 'unproven_extra_parent_season')
}
notVerified('[Grp] Aster Kaidashi OVA - 01.mkv', mapped(23, 'Aster Shopping Diary'), 'unproven_extra_parent_season')
for (const id of [25, 26]) {
  notVerified('[Grp] Embracing Gale OVA - 01 [DVD].mkv', mapped(id, 'Embracing Gale'), 'unproven_extra_parent_season')
  notVerified('[Grp] Embracing Gale - 01 [DVD].mkv', mapped(id, 'Embracing Gale'), 'unproven_extra_identity')
}
verified('[Grp] Haru no Kagerou OVA - 01.mkv', target(25))
// The sequel extending the name word for word keeps the shorter name unproven.
notVerified('[Grp] Lunar Kanbu Full Night OVA - 01.mkv', target(27), 'unproven_extra_parent_season')
// Wrong work, wrong episode, movie/TV readings of a standalone OVA.
notVerified('[Grp] Foobar Kanojo Next - 01.mkv', target(1))
notVerified('[Grp] Foobar Kanojo OVA - 05.mkv', target(1), 'wrong_episode')
notVerified('[Grp] Foobar Kanojo The Movie.mkv', target(1, { episodes: 1, latestAired: 1 }), 'unproven_extra_identity')
notVerified('[Grp] Foobar Kanojo (TV) - 01.mkv', target(1), 'unproven_extra_identity')
notVerified('[Grp] Foobar Kanojo [TV] - 01.mkv', target(1))
notVerified('[Grp] Foobar Kanojo Recap - 01.mkv', target(1))
notVerified('[Grp] Foobar Kanojo S2 - 01.mkv', target(1), 'unproven_season_for_unsuffixed_target')
// A short synonym never stands in for the marker.
notVerified('[Grp] FBK - 01.mkv', target(1))
// OVA vs TV: the TV episode of a franchise OVA carries no OVA marker.
notVerified('[Grp] Zephyr Academy - 01.mkv', target(2), 'unproven_extra_identity')
notVerified('[Grp] Garnet Shore - 01.mkv', target(11), 'unproven_extra_identity')
// Markerless OVA whose TV adaptation reduces to the same base: the marker is still required.
notVerified('[Grp] Ivory Lantern - 01.mkv', target(19), 'unproven_extra_identity')
verified('[Grp] Ivory Lantern OVA - 01.mkv', target(19))
// OVA of season 2 vs season 1: the S1 OVA's name is not unique once installments are removed.
notVerified('[Grp] Lumen Drive OVA - 01.mkv', target(3), 'unproven_extra_parent_season')
notVerified('[Grp] Lumen Drive OVA - 01.mkv', target(4, { seasonHint: 2 }))
// A mapping-title alias that collides with a sibling installment is not vetted either.
notVerified('[Grp] Zephyr Academy OVA - 01.mkv', target(2, { rawSearchTitles: ['Zephyr Academy OVA', 'Lumen Drive OVA 2'] }), 'unproven_extra_parent_season')
// Specials sharing the parent's title.
notVerified('[Grp] Marrow Tide Specials - 01.mkv', target(5), 'unproven_extra_parent_season')
notVerified('[Grp] Marrow Tide - 01.mkv', target(5), 'unproven_extra_identity')
notVerified('[Grp] Marrow Tide Specials - 01.mkv', target(6), 'unproven_extra_parent_season')
// Recap/compilation film of the same work.
notVerified('[Grp] Cinder Vale OVA - 01.mkv', target(7), 'unproven_extra_parent_season')
// Same-title TV/OVA sibling pair: related, and unrelated.
notVerified('[Grp] Quill Garden OVA - 01.mkv', target(8), 'unproven_extra_parent_season')
notVerified('[Grp] Quill Garden - 01.mkv', target(8), 'unproven_extra_identity')
notVerified('[Grp] Harrow Bell OVA - 01.mkv', target(9), 'unproven_extra_parent_season')
notVerified('[Grp] Harrow Bell - 01.mkv', target(9), 'unproven_extra_identity')
// Remake: two works own the same title in different years. The year cannot break the tie.
notVerified('[Grp] Hollow Crown OVA - 01.mkv', target(13), 'unproven_extra_parent_season')
notVerified('[Grp] Hollow Crown (2015) OVA - 01.mkv', target(14), 'unproven_extra_parent_season')
// Unknown relation records stay ambiguous.
notVerified('[Grp] Velvet Orchard OVA - 01.mkv', target(15), 'unproven_extra_parent_season')
notVerified('[Grp] Copper Meridian OVA - 01.mkv', target(16), 'unproven_extra_parent_season')
notVerified('[Grp] Saffron Weir OVA - 01.mkv', target(18), 'unproven_extra_parent_season')
// Target-side facts that contradict the index, or a recorded collision, also block.
notVerified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1, { relatedTitles: [{ id: 999, relationType: 'PARENT', format: 'TV', titles: ['Foobar'] }] }), 'unproven_extra_parent_season')
notVerified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1, { collidedAliasKeys: ['foobarkanojo'] }), 'unproven_extra_parent_season')
notVerified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1, { format: 'SPECIAL' }))
notVerified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1, { anilistId: 9 }), 'unproven_extra_parent_season')

// Bracketed or parenthesized bare numbers are stated episodes: the parser drops `OVA (3)` and
// `OVA [03]` as noise, but for a 2-episode OVA they name a third OVA or a longer pack.
const oneEp = target(1, { episodes: 1, latestAired: 1 })
for (const title of ['[Grp] Foobar Kanojo OVA (3) [DVD].mkv', '[Grp] Foobar Kanojo OVA [3] [DVD].mkv', '[Grp] Foobar Kanojo OVA [03] [DVD].mkv',
  '[Grp] Foobar Kanojo OVA [01-03] [DVD]', '[Grp] Foobar Kanojo OVA (01-03) [DVD]']) {
  notVerified(title, target(1), 'unproven_extra_parent_season')
}
notVerified('[Grp] Foobar Kanojo OVA (2) [DVD].mkv', oneEp, 'unproven_extra_parent_season')
notVerified('[Grp] Foobar Kanojo OVA [02] [DVD].mkv', oneEp, 'unproven_extra_parent_season')
verified('[Grp] Foobar Kanojo OVA [01] [DVD].mkv', oneEp)
assert.ok(!verdict('[Grp] Foobar Kanojo OVA (2) [DVD] (2001).mkv', target(1)).uncertainties.includes('unproven_extra_parent_season'), 'an in-range bracketed number keeps the proof')
// Franchise-generic name, sibling two relation hops away: the generic synonym is not unique,
// so the proof is withheld for every spelling of the target.
assert.ok(!target(29).relatedTitles.some(relation => relation.id === 30), 'PAGE.13 is not a one-hop relation')
const kestrel = target(29, { episodes: 1, latestAired: 1 })
notVerified('[Grp] Kestrel Ride OVA [BD 1080p].mkv', kestrel, 'unproven_extra_parent_season')
notVerified('[Grp] Kestrel Ride - OVA [BD 1080p].mkv', kestrel, 'unproven_extra_parent_season')
notVerified('[Grp] Kestrel Ride OVA - 01 [1080p].mkv', kestrel, 'unproven_extra_parent_season')
notVerified('[Grp] Kestrel Ride Unspoken OVA [BD 1080p].mkv', kestrel, 'unproven_extra_parent_season')
// The TV's creditless OP / trailer / promo / preview is not the standalone special.
const riddle = target(31)
verified('[Grp] Riddle Hollow Special [BD 1080p].mkv', riddle)
verified('[Grp] Riddle Hollow - Special [BD 1080p].mkv', riddle)
for (const label of ['NCOP', 'NCED', 'NCOP 01', 'Trailer', 'Promo', 'Preview', 'PV', 'CM 01', 'Special - NCOP', 'Special Trailer']) {
  notVerified(`[Grp] Riddle Hollow - ${label} [BD 1080p].mkv`, riddle)
}

// ---- selected-file level -----------------------------------------------------------------
const hash = 'a'.repeat(40)
// Every line (release title, manifest name, selected path) states the target's year here, so
// each negative below still fails on its own guard; the undated forms are tested separately.
const manifest = (files, t) => ({ infoHash: hash, name: `Foobar Kanojo (${t.year})`, files: files.map((path) => ({ path: withYear(path, t), length: 500_000_000 })) })
const deliver = (files, index, t = target(1)) => verifyBenchmarkTorrentManifest({ title: `[Grp] Foobar Kanojo OVA (${t.year}) [1080p]`, infoHash: hash, isPack: true },
  t, manifest(files, t), { selectedFileIndexes: [index] })
const ok = deliver(['[Grp] Foobar Kanojo OVA - 01 [1080p].mkv', '[Grp] Foobar Kanojo OVA - 02 [1080p].mkv'], 0)
assert.equal(ok.verdict, 'verified', JSON.stringify(ok.uncertainties))
const markerless = deliver(['Foobar Kanojo/[Grp] Foobar Kanojo - 01 [1080p].mkv', 'Foobar Kanojo/[Grp] Foobar Kanojo - 02 [1080p].mkv'], 0)
assert.notEqual(markerless.verdict, 'verified', 'a markerless file of a corpus-unique OVA name stays unproven')
assert.ok(markerless.uncertainties.includes('selected_file_extra_identity_unproven'))
// A 26-file series under an OVA-named folder is not a 2-episode OVA.
const overrun = verifyBenchmarkTorrentManifest({ title: '[Grp] Foobar Kanojo OVA (2001) [1080p]', infoHash: hash, isPack: true }, target(1),
  { infoHash: hash, name: 'Foobar Kanojo OVA (2001)', files: Array.from({ length: 26 }, (_, i) => ({ path: `Foobar Kanojo OVA (2001)/[Grp] Foobar Kanojo - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, length: 500_000_000 })) },
  { selectedFileIndexes: [0] })
assert.notEqual(overrun.verdict, 'verified')
assert.ok(overrun.uncertainties.includes('manifest_standalone_extra_episode_overrun'), JSON.stringify(overrun.uncertainties))
const markerlessPack = verifyBenchmarkTorrentManifest({ title: '[Grp] Foobar Kanojo (2001) [1080p]', infoHash: hash, isPack: true }, target(1),
  { infoHash: hash, name: 'Foobar Kanojo (2001)', files: Array.from({ length: 10 }, (_, i) => ({ path: `Foobar Kanojo (2001)/[Grp] Foobar Kanojo - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, length: 500_000_000 })) },
  { selectedFileIndexes: [0] })
assert.notEqual(markerlessPack.verdict, 'verified', 'a markerless same-name 10-episode pack stays unproven')
const tvFile = deliver(['Foobar Kanojo/[Grp] Foobar Kanojo (TV) - 01 [1080p].mkv', 'Foobar Kanojo/[Grp] Foobar Kanojo - 02 [1080p].mkv'], 0)
assert.notEqual(tvFile.verdict, 'verified')
assert.ok(tvFile.uncertainties.includes('selected_file_extra_identity_unproven'))
const folderOnly = deliver(['Foobar Kanojo/01.mkv', 'Foobar Kanojo/02.mkv'], 0)
assert.notEqual(folderOnly.verdict, 'verified', 'a folder name alone does not identify a markerless file')
const sibling = deliver(['[Grp] Harrow Bell - 01.mkv'], 0, target(9))
assert.notEqual(sibling.verdict, 'verified')
// More marker-carrying videos than the extra has episodes, numbered in brackets or not at all.
const packOf = (t, name, files, selected = 0, dated = true) => {
  const line = value => dated ? withYear(value, t) : value
  return verifyBenchmarkTorrentManifest({ title: line(name), infoHash: hash, isPack: files.length > 1 }, t,
    { infoHash: hash, name: line(name), files: files.map((path) => ({ path: line(path), length: 500_000_000 })) }, { selectedFileIndexes: [selected] })
}
for (const files of [
  ['Foobar Kanojo OVA/[Grp] Foobar Kanojo OVA [01] [DVD].mkv', 'Foobar Kanojo OVA/[Grp] Foobar Kanojo OVA [02] [DVD].mkv'],
  ['Foobar Kanojo OVA/[Grp] Foobar Kanojo OVA (1) [DVD].mkv', 'Foobar Kanojo OVA/[Grp] Foobar Kanojo OVA (2) [DVD].mkv'],
  ['Foobar Kanojo OVA/[Grp] Foobar Kanojo OVA [DVD].mkv', 'Foobar Kanojo OVA/[Grp] Foobar Kanojo OVA [BD].mkv']
]) {
  const pack = packOf(oneEp, '[Grp] Foobar Kanojo OVA [DVD]', files)
  assert.notEqual(pack.verdict, 'verified', `${files[0]} pack must stay unproven for a 1-episode OVA`)
  assert.ok(pack.uncertainties.includes('manifest_standalone_extra_episode_overrun'), JSON.stringify(pack.uncertainties))
}
const threeOfTwo = packOf(target(1), '[Grp] Foobar Kanojo OVA [DVD]', ['a/[Grp] Foobar Kanojo OVA [01].mkv', 'a/[Grp] Foobar Kanojo OVA [02].mkv', 'a/[Grp] Foobar Kanojo OVA [03].mkv'])
assert.ok(threeOfTwo.uncertainties.includes('manifest_standalone_extra_episode_overrun'), JSON.stringify(threeOfTwo.uncertainties))
const single = packOf(oneEp, '[Grp] Foobar Kanojo OVA (2) [DVD].mkv', ['[Grp] Foobar Kanojo OVA (2) [DVD].mkv'])
assert.notEqual(single.verdict, 'verified', 'a single `OVA (2)` file is not a 1-episode OVA')
const withNcop = packOf(oneEp, '[Grp] Foobar Kanojo OVA [DVD]', ['a/[Grp] Foobar Kanojo OVA [DVD].mkv', 'a/[Grp] Foobar Kanojo OVA - NCOP [DVD].mkv'])
assert.ok(!withNcop.uncertainties.includes('manifest_standalone_extra_episode_overrun'),
  'a labelled creditless extra beside the one episode is not counted as a second episode')
// Generic franchise OVA file inside a TV batch: the proof is withheld for the two-hop case.
const kestrelBatch = packOf(kestrel, '[Grp] Kestrel Ride [BD 1080p]',
  [...Array.from({ length: 12 }, (_, i) => `[Grp] Kestrel Ride [BD 1080p]/[Grp] Kestrel Ride - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`),
    '[Grp] Kestrel Ride [BD 1080p]/[Grp] Kestrel Ride - OVA [BD 1080p].mkv'], 12)
assert.notEqual(kestrelBatch.verdict, 'verified', JSON.stringify(kestrelBatch.uncertainties))
// The TV's NCOP as a single file, and inside a TV BD batch (Extras/, Specials/, NCOP/ folders).
assert.notEqual(packOf(riddle, '[Grp] Riddle Hollow - NCOP [BD 1080p].mkv', ['[Grp] Riddle Hollow - NCOP [BD 1080p].mkv']).verdict, 'verified')
for (const folder of ['Extras', 'Specials', 'NCOP']) {
  const files = [...Array.from({ length: 12 }, (_, i) => `[Grp] Riddle Hollow [BD 1080p]/[Grp] Riddle Hollow - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`),
    `[Grp] Riddle Hollow [BD 1080p]/${folder}/[Grp] Riddle Hollow - NCOP [BD 1080p].mkv`]
  assert.notEqual(packOf(riddle, '[Grp] Riddle Hollow [BD 1080p]', files, 12).verdict, 'verified', `${folder}/NCOP must not certify the special`)
}
const riddleFile = packOf(riddle, '[Grp] Riddle Hollow Special [BD 1080p].mkv', ['[Grp] Riddle Hollow Special [BD 1080p].mkv'])
assert.equal(riddleFile.verdict, 'verified', JSON.stringify(riddleFile.uncertainties))
// The same single file without the year: unproven at every level of the chain.
const riddleUndated = packOf(riddle, '[Grp] Riddle Hollow Special [BD 1080p].mkv', ['[Grp] Riddle Hollow Special [BD 1080p].mkv'], 0, false)
assert.notEqual(riddleUndated.verdict, 'verified')
for (const flag of ['candidate_unproven_extra_parent_season', 'manifest_unproven_extra_parent_season', 'selected_file_unproven_extra_parent_season']) {
  assert.ok(riddleUndated.uncertainties.includes(flag), `${flag}: ${JSON.stringify(riddleUndated.uncertainties)}`)
}
// The year must be on the selected path too: a dated release title does not lend an undated
// file its year.
const undatedFile = verifyBenchmarkTorrentManifest({ title: '[Grp] Riddle Hollow Special (2001) [BD 1080p]', infoHash: hash, isPack: false }, riddle,
  { infoHash: hash, name: '[Grp] Riddle Hollow Special [BD 1080p].mkv', files: [{ path: '[Grp] Riddle Hollow Special [BD 1080p].mkv', length: 500_000_000 }] },
  { selectedFileIndexes: [0] })
assert.notEqual(undatedFile.verdict, 'verified')
assert.ok(undatedFile.uncertainties.includes('selected_file_unproven_extra_parent_season'), JSON.stringify(undatedFile.uncertainties))

// ---- same-name work outside the frozen corpus ---------------------------------------------
// Tobira wo Akete (1995) / Open the Door (AniList 1979) vs the unrelated 1986 film of the same
// names (AniList 3192). The film is absent from this library and neither entry has relations,
// so corpus uniqueness alone would certify the OVA for a line the film also answers to.
const tobira = target(32)
assert.equal(tobira.year, 1995)
for (const title of ['[Grp] Open the Gate OVA [DVD].mkv', '[Grp] Kaimon Tobira - OVA [VHS].mkv', '[Grp] Kaimon Tobira OVA [DVD].mp4']) {
  const v = verdict(title, tobira)
  assert.notEqual(v.verdict, 'verified', title)
  assert.ok(v.uncertainties.includes('unproven_extra_parent_season'), `${title}: ${JSON.stringify(v)}`)
  const chain = packOf(tobira, title, [title], 0, false)
  assert.notEqual(chain.verdict, 'verified', `${title} must not verify through the manifest chain`)
  for (const flag of ['candidate_unproven_extra_parent_season', 'manifest_unproven_extra_parent_season', 'selected_file_unproven_extra_parent_season']) {
    assert.ok(chain.uncertainties.includes(flag), `${title} ${flag}: ${JSON.stringify(chain.uncertainties)}`)
  }
}
// The film's own year on the line: never the OVA.
notVerified('[Grp] Kaimon Tobira (1986) OVA [VHS].mkv', tobira, 'unproven_title_year')
notVerified('[Grp] Open the Gate (1986) - OVA [DVD].mkv', tobira, 'unproven_title_year')
// The OVA's own year on the line, with the marker: the proof applies.
for (const title of ['[Grp] Kaimon Tobira (1995) OVA [VHS].mkv', '[Grp] Open the Gate (1995) - OVA [DVD].mkv']) {
  assert.ok(!verdict(title, tobira).uncertainties.includes('unproven_extra_parent_season'), `${title}: ${JSON.stringify(verdict(title, tobira))}`)
}
// A year without the marker is still not the OVA identity.
notVerified('[Grp] Kaimon Tobira (1995) [VHS].mkv', tobira, 'unproven_extra_identity')
// With the film inside the corpus the base-name guard sees it, and the year never breaks a
// tie the corpus does see.
assert.deepEqual(installStandaloneExtraIndex(buildStandaloneExtraIndex([...library, homonymFilm])), { ok: true })
for (const title of ['[Grp] Kaimon Tobira (1995) OVA [VHS].mkv', '[Grp] Open the Gate (1995) - OVA [DVD].mkv', '[Grp] Open the Gate OVA [DVD].mkv']) {
  notVerified(title, target(32), 'unproven_extra_parent_season')
}
assert.deepEqual(installStandaloneExtraIndex(index), { ok: true })

// A cached proof never outlives the index it was read from.
const reused = target(1)
verified('[Grp] Foobar Kanojo OVA - 01 (2001).mkv', reused)
resetStandaloneExtraIndexForTest()
notVerified('[Grp] Foobar Kanojo OVA - 01 (2001).mkv', reused, 'unproven_extra_parent_season')
assert.deepEqual(installStandaloneExtraIndex(index), { ok: true })

// ---- hash pinning ------------------------------------------------------------------------
const { installPinnedStandaloneExtraIndexFile, installStandaloneExtraIndexFromLibrary, readStandaloneExtraIndexPin } = await import('./standalone-extra-index.mjs')
const pin = readStandaloneExtraIndexPin()
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-extra-'))
try {
  const forged = path.join(scratch, 'index.json')
  fs.writeFileSync(forged, JSON.stringify(index) + '\n')
  assert.throws(() => installPinnedStandaloneExtraIndexFile(forged), /standalone_extra_index_digest_mismatch/)
} finally { fs.rmSync(scratch, { recursive: true, force: true }) }
assert.throws(() => installStandaloneExtraIndexFromLibrary(library, pin.librarySha256), /rebuild_differs_from_pin/,
  'the pinned library digest cannot be paired with other entries')
// Any library other than the pinned one installs nothing (and uninstalls what was there):
// uniqueness measured on a smaller corpus is weaker evidence.
verified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1))
assert.deepEqual(installStandaloneExtraIndexFromLibrary(library, '0'.repeat(64)),
  { installed: false, pinned: false, sha256: null, librarySha256: '0'.repeat(64) })
notVerified('[Grp] Foobar Kanojo OVA - 01.mkv', target(1), 'unproven_extra_parent_season')

// ---- strict report integrity replay ------------------------------------------------------
// The probe runner records verifications without the index. A replay with the index installed
// would differ for an affected extra, so the report must refuse to replay with one installed.
resetStandaloneExtraIndexForTest()
const recorded = verdict('[Grp] Foobar Kanojo OVA - 01 (2001).mkv', target(1))
assert.deepEqual(verdict('[Grp] Foobar Kanojo OVA - 01 (2001).mkv', target(1)), recorded, 'index-free replay equals the index-free record')
assert.deepEqual(installStandaloneExtraIndex(index), { ok: true })
assert.notDeepEqual(verdict('[Grp] Foobar Kanojo OVA - 01 (2001).mkv', target(1)), recorded, 'an installed index changes the affected extra')
const reportSource = fs.readFileSync(new URL('./seasonal-benchmark-report.mjs', import.meta.url), 'utf8')
assert.ok(!/installStandaloneExtraIndex|installPinnedStandaloneExtraIndexFile/.test(reportSource), 'the strict report never installs the index')
assert.ok(reportSource.includes("if (standaloneExtraIndexInstalled()) throw new Error('standalone_extra_index_must_not_be_installed_for_integrity_replay')"))

resetStandaloneExtraIndexForTest()
console.log('standalone extra selftest: ok')
