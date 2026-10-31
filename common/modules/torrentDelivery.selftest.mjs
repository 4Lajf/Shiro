// Owner rule D5: a batch queued by hand for an OVA / Special entry extracts the extra, as AutoGrab's does.
//
// The search modal's queue calls `stage(link, { media, episode }, hash)` with no delivery hints. `stage()` now fills
// them from `manualDeliveryOpts`, which asks AutoGrab's own `seasonalDeliveryPlan` (no second copy of the rules).
// The worker then runs the same `seasonalManifestIntentFileSelection` for the intent; this replays that step on a
// parent pack and checks the OVA file is the one selected.
import assert from 'node:assert/strict'
import { manualDeliveryOpts, manualGrabTarget, callerSetDeliveryOpts } from './torrentDelivery.js'
import { seasonalDeliveryPlan, seasonalManifestIntentFileSelection } from './seasonal/grab/deliveryPlan.js'
import { stagedEpisodeList } from './torrentEpisodes.js'

const tv = {
  id: 100,
  format: 'TV',
  episodes: 12,
  title: { romaji: 'Kumo no Mukou', english: 'Beyond the Clouds', userPreferred: 'Kumo no Mukou' },
  synonyms: [],
  relations: { edges: [] }
}
const ova = {
  id: 101,
  format: 'OVA',
  episodes: 1,
  title: { romaji: 'Kumo no Mukou OVA', english: 'Beyond the Clouds OVA', userPreferred: 'Kumo no Mukou OVA' },
  synonyms: [],
  relations: { edges: [{ relationType: 'PARENT', node: { id: 100, type: 'ANIME', format: 'TV', episodes: 12, title: tv.title, synonyms: [] } }] }
}
const special = { ...ova, id: 102, format: 'SPECIAL', title: { romaji: 'Kumo no Mukou Specials', userPreferred: 'Kumo no Mukou Specials' } }
const shortOna = { ...ova, id: 103, format: 'ONA', episodes: 1, title: { romaji: 'Kumo no Mukou Mini', userPreferred: 'Kumo no Mukou Mini' } }
const seriesOna = { ...tv, id: 104, format: 'ONA', episodes: 12, title: { romaji: 'Hoshi no Tabi', userPreferred: 'Hoshi no Tabi' }, relations: { edges: [] } }
const season2 = { ...tv, id: 105, title: { romaji: 'Kumo no Mukou Season 2', english: 'Beyond the Clouds Season 2', userPreferred: 'Kumo no Mukou Season 2' } }

// The derived hints are exactly what AutoGrab's plan says for the same entry.
const ovaOpts = manualDeliveryOpts({ media: ova, episode: 1 })
assert.equal(ovaOpts.extrasTarget, true, 'an OVA entry stages as an extras target')
assert.equal(ovaOpts.extrasKind, 'ova')
assert.equal(ovaOpts.targetMediaId, undefined, 'never an AutoGrab target reference: the worker would demand a verified payload')
assert.equal(ovaOpts.targetEpisode, undefined)
assert.equal(ovaOpts.seasonHint, undefined, 'an extra carries no season veto (AutoGrab drops it too)')
const plan = seasonalDeliveryPlan(manualGrabTarget(ova, 1), '', { format: ova.format })
assert.equal(plan.extrasTarget, ovaOpts.extrasTarget)
assert.equal(plan.extrasKind, ovaOpts.extrasKind)
assert.equal(manualDeliveryOpts({ media: special, episode: 1 }).extrasTarget, true, 'a SPECIAL entry too')
assert.equal(manualDeliveryOpts({ media: special, episode: 1 }).extrasKind, 'special')
assert.equal(manualDeliveryOpts({ media: shortOna, episode: 1 }).extrasTarget, true, 'a one-episode ONA is an extra (seasonalTargetIsExtra)')
assert.equal(manualDeliveryOpts({ media: seriesOna, episode: 3 }), undefined, 'a multi-episode ONA series is not an extra: nothing derived')
assert.equal(manualDeliveryOpts({ media: tv, episode: 3 }), undefined, 'a plain TV entry with no season: nothing derived')
assert.deepEqual(manualDeliveryOpts({ media: season2, episode: 3 }), { seasonHint: 2 }, 'a title-declared season becomes the season veto AutoGrab sends')
assert.equal(manualDeliveryOpts({ media: { id: 1 } }), undefined, 'no format, nothing to go by')
assert.equal(manualDeliveryOpts(null), undefined)

// A caller that already decided (AutoGrab) is never second-guessed.
const autoGrab = { targetMediaId: 101, targetEpisode: 1 }
assert.equal(manualDeliveryOpts({ media: ova, episode: 1 }, autoGrab), autoGrab)
assert.equal(callerSetDeliveryOpts(autoGrab), true)
assert.equal(callerSetDeliveryOpts({ extrasTarget: false }), true, 'an explicit "not an extra" is a decision too')
assert.equal(callerSetDeliveryOpts({}), false)
assert.equal(callerSetDeliveryOpts(undefined), false)

// What the worker does with the intent, on the series' pack that also holds the OVA.
const pack = {
  name: '[Grp] Kumo no Mukou (BD 1080p) + OVA',
  files: [
    { path: 'Kumo no Mukou/[Grp] Kumo no Mukou - 01 [1080p].mkv', length: 1e9 },
    { path: 'Kumo no Mukou/[Grp] Kumo no Mukou - 02 [1080p].mkv', length: 1e9 },
    { path: 'Kumo no Mukou/[Grp] Kumo no Mukou - 03 [1080p].mkv', length: 1e9 },
    { path: 'Kumo no Mukou/OVA/[Grp] Kumo no Mukou - OVA 01 [1080p].mkv', length: 1e9 }
  ]
}
// The worker's intent: wanted episodes plus the stage's extras / season fields (`seasonalDeliveryIntent`).
const intentFor = (search, opts) => ({ wantedEpisodes: stagedEpisodeList(undefined, search.episode), extrasTarget: !!opts?.extrasTarget, extrasKind: opts?.extrasKind || null, ...(opts?.seasonHint ? { seasonHint: opts.seasonHint } : {}) })
const pathsOf = (selection) => selection.selectedFileIndexes.map((index) => pack.files[index].path.split('/').at(-1))
const before = seasonalManifestIntentFileSelection(pack, intentFor({ media: ova, episode: 1 }, undefined), {})
assert.deepEqual(pathsOf(before), ['[Grp] Kumo no Mukou - 01 [1080p].mkv'], 'without hints the OVA queue took TV episode 1 (the audited defect)')
const after = seasonalManifestIntentFileSelection(pack, intentFor({ media: ova, episode: 1 }, ovaOpts), {})
assert.deepEqual(pathsOf(after), ['[Grp] Kumo no Mukou - OVA 01 [1080p].mkv'], 'with the derived hints the OVA queue takes the OVA')
const tvAfter = seasonalManifestIntentFileSelection(pack, intentFor({ media: tv, episode: 2 }, manualDeliveryOpts({ media: tv, episode: 2 })), {})
assert.deepEqual(pathsOf(tvAfter), ['[Grp] Kumo no Mukou - 02 [1080p].mkv'], 'a TV queue on the same pack is unchanged')

console.log('torrentDelivery selftest: ok')
