// AnimeTosho's parent-series route: an OVA/ONA/SPECIAL ani.zip maps to no AniDB work of its own is asked by its one AniList parent's AniDB
// id (`extrasParentAnidbAid`), because AnimeTosho files its releases, and the parent's packs that hold it, under the parent.
//
// Real cases of the integ-1b270bf1 replay's no-search-result shows (fixture: targets built by this commit's buildTarget, the AT releases
// the route returns with their real file lists). `C³ Special` and `Kobayashi-san Chi no ○○ Dragon` ended no_match: neither the MAL id
// nor the title reaches `[Adhiesc] C3 - Cube x Cursed x Curious (BD 720p)` or `[RH] Kobayashi-san Chi no OO Dragon [BDRip]`. The guards
// are the parent's own episodes and another special of the same route, which the name stage refuses.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { extrasParentAnidbAid } from '../common/modules/seasonal/grab/episodeMapping.js'
import { fetchHostForTest } from '../common/modules/seasonal/grab/cascadeSearch.js'
import { resolveReleaseToTarget } from '../common/modules/seasonal/grab/resolve.js'
import { manifestInspection, classifyDeliveryInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { parseReleaseTitle, applyIndexerMetadata } from '../common/modules/anime/anitomyParse.js'
import { SEASONAL } from '../common/modules/bridge.js'

const fixture = JSON.parse(fs.readFileSync(new URL('./parent-series-route.fixture.json', import.meta.url), 'utf8'))
const { media } = fixture
const leaf = (path) => String(path).split('/').at(-1)

// 1. The parent's id, read off the records the queue already fetches.
assert.equal(extrasParentAnidbAid(media[12505].media, media[12505].mappings, media[12505].parentMappings), 8376, 'C³ Special <- C³')
assert.equal(extrasParentAnidbAid(media[98502].media, media[98502].mappings, media[98502].parentMappings), 12091, '○○ Dragon <- Maid Dragon')
// An extra with an AniDB work of its own is asked by that (Triangle Heart OVA, aid 958).
assert.ok(media[176].mappings?.mappings?.anidb_id > 0)
assert.equal(extrasParentAnidbAid(media[176].media, media[176].mappings, media[12505].parentMappings), null)
// A parent record that is not the parent's, and a series format, give nothing.
assert.equal(extrasParentAnidbAid(media[12505].media, media[12505].mappings, media[98502].parentMappings), null)
assert.equal(extrasParentAnidbAid({ ...media[12505].media, format: 'TV' }, media[12505].mappings, media[12505].parentMappings), null)
assert.equal(fixture.cases.c3Adhiesc.target.extrasParentAnidbAid, 8376, 'the benchmark target carries it')

// 2. The route: asked beside the extra's own routes, its rows last and never episode-addressed, and the title route still asked.
const original = SEASONAL.searchAnimetosho
try {
  const calls = []
  const pack = { ...fixture.cases.c3Adhiesc.item, host: 'animetosho' }
  const titled = { title: 'C3 Special title row', infoHash: 'b'.repeat(40), host: 'animetosho' }
  SEASONAL.searchAnimetosho = async (opts) => {
    calls.push(opts)
    if (opts.aid === 8376) return { ok: true, items: [pack] }
    if (opts.title) return { ok: true, items: [titled], anidbAid: null }
    return { ok: true, items: [] }
  }
  const target = { ...fixture.cases.c3Adhiesc.target }
  const rows = await fetchHostForTest('animetosho', target, {})
  assert.ok(calls.some((opts) => opts.aid === 8376 && opts.limit === 100), 'the parent route is asked')
  assert.ok(calls.some((opts) => opts.title), 'the title route is still asked')
  assert.deepEqual(rows.map((row) => row.infoHash), [titled.infoHash, pack.infoHash])
  assert.notEqual(rows[1].episodeAddressed, true)
  assert.equal(rows[1].idLead, true, "a lead: taken after every row the extra's own routes and hosts return")
  assert.notEqual(rows[0].idLead, true)
  // A target with an AniDB id of its own never asks the parent.
  calls.length = 0
  await fetchHostForTest('animetosho', { ...target, anidbAid: 5000 }, {})
  assert.ok(!calls.some((opts) => opts.aid === 8376))
  assert.ok(calls.some((opts) => opts.aid === 5000))
} finally {
  SEASONAL.searchAnimetosho = original
}

// 3. What the route reaches: the special's file inside the parent's pack, proven by the walk's file proof.
async function nameStage (name) {
  const { target, item } = fixture.cases[name]
  const parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
  return resolveReleaseToTarget(parsed, target, { host: item.host, releaseTitle: item.title, pubDate: item.pubDate })
}
for (const [name, file] of [['c3Adhiesc', /C3 - Cube x Cursed x Curious - 13 \(OVA\)/], ['dragonRH', /Kobayashi-san Chi no OO Dragon - 01/]]) {
  const { target, item, manifest } = fixture.cases[name]
  const resolved = await nameStage(name)
  assert.equal(resolved.ok, true, `${name}: ${resolved.reason}`)
  const inspection = manifestInspection(item, target, manifest, { matchedEpisode: resolved.episode })
  const verdict = classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback })
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)}`)
  const selected = inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path))
  assert.equal(selected.length, 1, name)
  assert.match(selected[0], file, name)
}

// 4. The rest of what the route returns stays refused at the name stage: the parent's episodes and season pack, another special.
for (const name of ['guardC3Episode', 'guardC3Season', 'guardDragonSpecial5']) {
  const resolved = await nameStage(name)
  assert.equal(resolved.ok, false, name)
  assert.equal(resolved.reason, fixture.cases[name].expect, name)
}

console.log('parent-series-route selftest: ok')
