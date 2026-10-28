import assert from 'node:assert/strict'
import { pickAcceptableRelease, hasAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { toRankCandidate } from '../common/modules/seasonal/grab/rankCandidates.js'
import { bytesPerEpisode, sizeBand, episodeMinutesForSize, deliveryAttemptFamily } from '../common/modules/seasonal/grab/variety.js'
import { selectVerifiedRelease, MAX_DELIVERY_ATTEMPTS } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { fetchCatalogReference } from '../common/modules/seasonal/grab/catalogReference.js'
import { fetchSeederScrape, seederAvailability } from '../common/modules/seasonal/grab/seederScrape.js'

globalThis.fetch = async () => { throw new Error('Offline fixture') }
const target = { anilistId: 20001, titles: ['Cobalt Journey'], rawSearchTitles: ['Cobalt Journey'], format: 'TV',
  nextEpisode: 1, latestAired: 12, episodes: 12, seasonHint: 1, duration: 24, enabled: true }
const settings = { enabled: true, resolution: '1080', autoGrabSize: 'standard',
  allowUntrustedDownloads: true, allowRemake: false, trustedFirst: true, groups: [], perShow: {} }
let id = 1
const item = (title, size, seeders = 20) => ({ title, size, seeders, trusted: true, kind: 'torrent',
  host: 'nyaa', infoHash: (id++).toString(16).padStart(40, '0') })
const large = item('[North] Cobalt Journey - 01 [1080p]', 2e9)
const small = item('[South] Cobalt Journey - 01 [720p]', 900e6)
const alternative = await pickAcceptableRelease([large, small], target, settings)
assert.equal(alternative.item.infoHash, small.infoHash)
assert.equal(alternative.event.resolutionFallback, true)
assert.equal(alternative.pick.winner.resolutionUsed, '720')
assert.deepEqual(alternative.skips.find(row => row.reason === 'over_size_band').sizePolicy,
  { ceiling: 'standard', band: 'huge', bytes: 2e9, bytesPerEpisode: 2e9, episodesCovered: 1, sizeIsPerFile: false, episodeMinutes: 24 })
assert.equal(await hasAcceptableRelease([large], target, settings), false, 'An oversized release must not stop discovery')
assert.equal(await hasAcceptableRelease([small], target, settings), true)
const fitting = item('[North] Cobalt Journey - 01 [1080p]', 1e9)
assert.equal((await pickAcceptableRelease([fitting, small], target, settings)).item.infoHash, fitting.infoHash)
// The strict refusal is the opt-out (discovery probes, historical replays); the default picker
// falls back to the oversized tier, keeping the preferred-resolution rung first.
const strict = { oversizeFallback: false }
const bothOver = [large, item('[South] Cobalt Journey - 01 [720p]', 2e9)]
assert.equal((await pickAcceptableRelease(bothOver, target, settings, strict)).reason, 'over_size_band')
const bothOverFallback = await pickAcceptableRelease(bothOver, target, settings)
assert.equal(bothOverFallback.item.infoHash, large.infoHash, 'Equal oversize keeps the preferred-resolution rung first')
assert.deepEqual(bothOverFallback.pick.sizeFallback, { ceiling: 'standard', overCeiling: 2, band: 'huge',
  bytesPerEpisode: 2e9, episodesCovered: 1, ceilingBytesPerEpisode: 1.5 * 1024 ** 3, healthOverride: null,
  smallest: { title: large.title, hash: large.infoHash, group: 'North', bytesPerEpisode: 2e9, seeders: 20, trusted: true, seadexBest: false },
  chosen: { title: large.title, hash: large.infoHash, group: 'North', bytesPerEpisode: 2e9, seeders: 20, trusted: true, seadexBest: false } })
for (const title of ['Other Work - 01 [720p]', 'Cobalt Journey - 02 [720p]', 'Cobalt Journey S02E01 [720p]', 'Cobalt Journey NCOP [720p]']) {
  const wrong = item(title, 500e6)
  assert.equal((await pickAcceptableRelease([large, wrong], target, settings, strict)).ok, false, title)
  // An in-band identity failure never becomes the in-band tier: the oversized correct
  // release is taken instead, and alone the wrong row is still refused.
  assert.equal((await pickAcceptableRelease([large, wrong], target, settings)).item?.infoHash, large.infoHash, title)
  assert.equal((await pickAcceptableRelease([wrong], target, settings)).ok, false, title)
  assert.equal((await pickAcceptableRelease([item(title, 3e9)], target, settings)).ok, false, `${title} oversized`)
}
const deadSmall = item('[South] Cobalt Journey - 01 [720p]', 500e6, 0)
assert.equal((await pickAcceptableRelease([large, deadSmall], target, settings, strict)).ok, false)
assert.equal((await pickAcceptableRelease([large, deadSmall], target, settings)).item.infoHash, large.infoHash,
  'A measured-dead in-band row falls through to the smallest live oversized release')
assert.equal((await pickAcceptableRelease([large, item('[South] Cobalt Journey - 01 [720p]', 500e6, null)], target, settings)).ok, true, 'Unknown availability remains eligible without becoming measured')

const pack = toRankCandidate({ title: '[North] Cobalt Journey - 01 ~ 12 [1080p]', size: 12e9 },
  { episodeNumber: 1 }, { target, originalParsed: { episodeNumber: '01-12' } })
assert.equal(bytesPerEpisode(pack), 1e9)
assert.equal(sizeBand(bytesPerEpisode(pack), episodeMinutesForSize(target)), 'standard')
assert.equal(bytesPerEpisode({ ...pack, size: 1e9, sizeIsPerFile: true }), 1e9)
assert.equal(sizeBand(1e9, episodeMinutesForSize({ ...target, duration: 12 })), 'huge')
const unknownBatch = toRankCandidate({ title: '[North] Cobalt Journey [Batch]', size: 6e9, isBatch: true }, {}, { target: { ...target, latestAired: null, episodes: null } })
assert.equal(unknownBatch.episodesCovered, 1, 'An unknown pack count must not invent twelve episodes')
assert.equal(bytesPerEpisode(unknownBatch), 6e9)
const addressedSingle = toRankCandidate({ title: '[North] Cobalt Journey [1080p]', size: 2e9, episodeAddressed: true }, {}, { target })
assert.equal(addressedSingle.episodesCovered, 1, 'An episode-addressed unnumbered single is not a whole season')
const prologue = toRankCandidate({ title: '[North] Cobalt Journey (00-12)', size: 12e9 }, { episodeNumber: '00-12' }, { target })
assert.equal(prologue.episodesCovered, 12)

const variants = [
  item('[North] Cobalt Journey - 01 [1080p HEVC 10bit] [11111111].mkv', 1e9, 100),
  item('[North] Cobalt Journey - 01 [1080p AVC 8bit] [22222222].mkv', 1e9, 90),
  item('[South] Cobalt Journey - 01 [1080p] [33333333].mkv', 1e9, 80)
]
assert.equal(deliveryAttemptFamily(variants[0]), deliveryAttemptFamily(variants[1]))
assert.notEqual(deliveryAttemptFamily(variants[0]), deliveryAttemptFamily(variants[2]))
for (const title of ['[North] Cobalt Journey - 02 [1080p]', '[North] Cobalt Journey - 01 ~ 12 [1080p]',
  '[North] Other Work - 01 [1080p]', '[North] Cobalt Journey - 01 [BD 1080p]', '[North] Cobalt Journey - 01 [1080p Dual Audio]']) {
  assert.notEqual(deliveryAttemptFamily(variants[0]), deliveryAttemptFamily({ title }))
}
assert.equal(deliveryAttemptFamily({ title: 'Unattributed Work - 01 [1080p]' }), null)
const proof = verdict => ({ manifest: { files: [{ path: 'Cobalt Journey - 01.mkv' }] },
  deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict } })
const chosen = await selectVerifiedRelease({ items: variants, target, settings,
  inspectCandidate: async candidate => proof(candidate.infoHash === variants[2].infoHash ? 'verified' : 'ambiguous') })
assert.equal(chosen.attempts.length, 2)
assert.equal(chosen.result.item.infoHash, variants[2].infoHash)
const onlyFamily = await selectVerifiedRelease({ items: variants.slice(0, 2), target, settings,
  inspectCandidate: async candidate => proof(candidate.infoHash === variants[1].infoHash ? 'verified' : 'ambiguous') })
assert.equal(onlyFamily.ok, true, 'A deferred variant remains reachable')
const unavailable = await selectVerifiedRelease({ items: variants, target, settings,
  inspectCandidate: async candidate => candidate.infoHash === variants[0].infoHash
    ? { verification: { verdict: 'unavailable' } } : proof('verified') })
assert.equal(unavailable.result.item.infoHash, variants[1].infoHash, 'Transport failure does not imply variant identity failure')
const wrongFiles = await selectVerifiedRelease({ items: variants, target, settings, inspectCandidate: async () => proof('contradicted') })
assert.equal(wrongFiles.ok, false)
assert.equal(MAX_DELIVERY_ATTEMPTS, 15)

const stop = new AbortController()
stop.abort()
let calls = 0
const cancelled = await fetchCatalogReference({ infoHash: 'a'.repeat(40) }, { target: { ...target, anidbAid: 12 },
  signal: stop.signal, fetchImpl: () => { calls++; throw new Error('Unexpected transport') } })
assert.equal(calls, 0)
assert.equal(cancelled.reason, 'timeout_or_aborted')
const late = new AbortController()
const abortedBody = await fetchCatalogReference({ infoHash: 'a'.repeat(40) }, { target: { ...target, anidbAid: 12 }, signal: late.signal,
  fetchImpl: async url => {
    late.abort()
    const response = new Response('{}')
    Object.defineProperty(response, 'url', { value: url })
    return response
  } })
assert.equal(abortedBody.status, 'unavailable', 'A transport that returns after abort cannot publish usable evidence')
const swarm = { infoHash: '11'.repeat(20), seeders: null }
for (const count of [0, 7, null]) {
  const receipt = await fetchSeederScrape([swarm.infoHash], { fetchImpl: async url => {
    const body = Buffer.concat([Buffer.from('d5:filesd20:'), Buffer.from(swarm.infoHash, 'hex'),
      Buffer.from(count == null ? 'deee' : `d8:completei${count}eeee`)])
    const response = new Response(body)
    Object.defineProperty(response, 'url', { value: url })
    return response
  } })
  const state = await seederAvailability(swarm, receipt)
  assert.equal(state.status, count === 0 ? 'measured_zero' : count > 0 ? 'measured_live' : 'measurement_missing')
  assert.equal(state.seeders, count)
  assert.equal(state.source, 'tracker')
}
const failedScrape = await fetchSeederScrape([swarm.infoHash], { fetchImpl: async () => { throw new Error('Provider unavailable') } })
assert.equal((await seederAvailability(swarm, failedScrape)).status, 'scrape_failed')
assert.equal((await seederAvailability(swarm)).status, 'unmeasured')
assert.equal((await seederAvailability({ ...swarm, seeders: 0 })).status, 'measured_zero')
assert.equal((await seederAvailability(swarm, { ...failedScrape, hashes: [] })).status, 'invalid_evidence')
console.log('PASS TV selection policy: size/resolution discovery, smallest-oversize fallback with strict opt-out, per-episode/duration accounting, measured zero vs unknown, bounded family diversity, and catalog cancellation')
