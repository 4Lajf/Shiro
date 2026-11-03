import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import * as episodeMapping from '../common/modules/seasonal/grab/episodeMapping.js'
import { buildGrabTarget } from '../common/modules/seasonal/grab/grabTarget.js'
import { buildModalTargetWith } from '../common/modules/seasonal/grab/modalTarget.js'
import { listAliasOwnershipIndex } from '../common/modules/seasonal/grab/aliasOwnership.js'
import { judgeModalResults } from '../common/modules/seasonal/grab/modalJudge.js'
import { possiblyInaccurateBadge } from '../common/modules/seasonal/grab/possiblyInaccurate.js'

// Run the actual modal-search module with only its external services stubbed. The
// old search stalls before target construction, then completes after the new one.
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')
const modulePath = fileURLToPath(new URL('../common/modules/seasonal/grab/torrentSearch.js', import.meta.url))
const source = readFileSync(modulePath, 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')
let releaseOldMapping
let oldMappingStarted
const oldMappingPending = new Promise(resolve => { oldMappingStarted = resolve })
const oldMapping = new Promise(resolve => { releaseOldMapping = resolve })
// workQueue.js's two exports the modal reads load the renderer: `latestAiredEpisode` read off a finished show's count, and
// `listLedger` as it answers when the list cannot be read (the media the search opened).
const latestAiredEpisode = (media) => media.nextAiringEpisode?.episode != null
  ? Math.max(0, media.nextAiringEpisode.episode - 1)
  : (media.status === 'FINISHED' && media.episodes) || 0
const listLedger = async (fallback = []) => ({ media: fallback, aliasOwnership: listAliasOwnershipIndex(fallback) })
const context = {
  console,
  Date,
  Map,
  setTimeout,
  Debug: () => () => {},
  writable: value => ({ value }),
  SEASONAL: {},
  getAniMappings: async id => {
    if (id === 9876501) {
      oldMappingStarted()
      await oldMapping
    }
    return { mappings: {} }
  },
  getSeasonalSettings: () => ({}),
  anilistClient: { title: media => media?.title?.userPreferred || media?.title?.romaji },
  latestAiredEpisode,
  listLedger,
  buildGrabTarget,
  // The target's pure half (modalTarget.js), which builds through `buildGrabTarget` with the stubs above as its readers.
  buildModalTargetWith,
  extrasParentMedia: episodeMapping.extrasParentMedia,
  pickEpisodeRules: episodeMapping.pickEpisodeRules,
  resolveSeasonHint: episodeMapping.resolveSeasonHint,
  aniListKeyedMappings: episodeMapping.aniListKeyedMappings,
  releaseIndexNameOnlyAnswers: () => [],
  addCatalogAliases: target => target,
  lastGroupFor: () => null,
  lastLineFor: () => null,
  effectivePreferredGroup: () => '',
  judgeModalResults: rows => rows,
  cascadeSearch: async target => ({
    items: [{ title: target.displayTitle, infoHash: String(target.anilistId) }],
    debug: { timedOutHosts: target.anilistId === 9876501 ? ['old-host'] : ['new-host'], timings: [] }
  }),
  mergeByHash: (a, b) => [...a, ...b],
  DEFAULT_HOST_TIMEOUT_MS: 5000,
  nyaaLog: () => {}
}
vm.runInNewContext(`${source}\nglobalThis.testApi = { searchNyaaTorrentResults, torrentSearchMeta }`, context, { filename: modulePath })
const { searchNyaaTorrentResults, torrentSearchMeta } = context.testApi
const media = (id, name) => ({ id, title: { romaji: name }, format: 'TV', episodes: 12 })

const oldSearch = searchNyaaTorrentResults({ media: media(9876501, 'Older Search'), episode: 1 })
await oldMappingPending
await searchNyaaTorrentResults({ media: media(9876502, 'Newer Search'), episode: 1 })
assert.deepEqual(Array.from(torrentSearchMeta.value.timedOutHosts), ['new-host'])
const currentMeta = torrentSearchMeta.value
releaseOldMapping()
await oldSearch
assert.strictEqual(torrentSearchMeta.value, currentMeta,
  'older search must not replace metadata after a newer search completes')
console.log('modal search metadata: overlapping search retained newer metadata')

/**
 * The modal's target and the items the stubbed cascade returned, from the real module.
 * @param {any} mappings ani.zip's answer, or null when it failed
 * @param {any} options the search options
 * @param {{ items?: any[], judge?: Function, settings?: any }} [extra]
 */
const runModal = async (mappings, options, extra = {}) => {
  let built = null
  const real = {
    ...context,
    getAniMappings: async () => {
      if (!mappings) throw new Error('mappings unavailable')
      return mappings
    },
    getSeasonalSettings: () => extra.settings || {},
    judgeModalResults: extra.judge || context.judgeModalResults,
    cascadeSearch: async target => {
      built = target
      // One row at least, so the modal does not fall back to its serial retry ladder.
      return { items: extra.items || [{ title: target.displayTitle, infoHash: String(target.anilistId) }], debug: { timedOutHosts: [], timings: [] } }
    }
  }
  vm.runInNewContext(`${source}\nglobalThis.testApi = { searchNyaaTorrentResults }`, real, { filename: modulePath })
  const results = await real.testApi.searchNyaaTorrentResults(options)
  return { target: built, results }
}

// The modal builds its target with AutoGrab's builder: one function, and the queue reaches it too.
{
  const queueSource = read('../common/modules/seasonal/grab/workQueue.js')
  // The modal's target is built in modalTarget.js (shared with the web search); torrentSearch.js passes it the app's readers.
  const searchSource = read('../common/modules/seasonal/grab/modalTarget.js')
  const builderSource = read('../common/modules/seasonal/grab/grabTarget.js')
  assert.ok(/targets\.push\(buildGrabTarget\(media, \{/.test(queueSource), 'the queue builds every target with buildGrabTarget')
  assert.ok(/return buildModalTargetWith\(media, episode, options, \{/.test(read('../common/modules/seasonal/grab/torrentSearch.js')), 'the modal builds through modalTarget.js')
  assert.ok(/const target = buildGrabTarget\(media, \{/.test(searchSource), 'and so does the modal')
  assert.ok(!/latestAired: episode\b/.test(searchSource), 'the modal no longer pins latestAired to the requested episode')
  assert.ok(/targetEpisodeFacts\(/.test(builderSource), 'the builder derives its episode facts with targetEpisodeFacts')
  assert.ok(!/resolveAbsoluteEpisodeForTarget\(|mappedEpisodeFromMappings\(/.test(builderSource), 'and with nothing beside it')
}

// The modal target and the AutoGrab queue target carry the same episode facts: the modal runs
// the queue's own derivation (`targetEpisodeFacts`), and the extension handler's raw ani.zip
// `season` / `absoluteEpisode` never preempt it (they only stand in for missing mappings).
{
  const queueFacts = (media, mappings, episode) => {
    const titles = [media.title?.romaji, media.title?.english, media.title?.userPreferred, ...(media.synonyms || [])].filter(Boolean)
    const facts = episodeMapping.targetEpisodeFacts(media, mappings, episode,
      { titles, ...episodeMapping.priorPartOffset(media, { titles }), seasonHint: episodeMapping.resolveSeasonHint(media, mappings, episode) })
    return { seasonHint: facts.seasonHint ?? undefined, absoluteEpisode: facts.absoluteEpisode ?? undefined,
      mappedEpisode: facts.mappedEpisode ?? undefined, absoluteEpisodePrior: facts.absoluteEpisodePrior ?? undefined }
  }
  const modalFacts = (target) => ({ seasonHint: target.seasonHint, absoluteEpisode: target.absoluteEpisode,
    mappedEpisode: target.mappedEpisode, absoluteEpisodePrior: target.absoluteEpisodePrior })

  // ani.zip drifted by one (a merged double-length premiere): episode 5 maps to 6 for the rest
  // of the run. The handler passes the raw 6; neither target may carry it.
  const drifted = { id: 9876601, title: { romaji: 'Example Saga' }, format: 'TV', episodes: 12, synonyms: [] }
  const driftedMappings = { episodes: Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
    [String(i + 1), { seasonNumber: 1, episodeNumber: i + 2, absoluteEpisodeNumber: i + 2 }])) }
  const { target: driftedTarget } = await runModal(driftedMappings, { media: drifted, episode: 5, season: 1, absoluteEpisode: 6 })
  assert.deepEqual(modalFacts(driftedTarget), queueFacts(drifted, driftedMappings, 5))
  assert.equal(driftedTarget.absoluteEpisode, undefined, 'a drifted absolute inside the own count is no evidence')
  assert.equal(driftedTarget.mappedEpisode, undefined)

  // TVDB cuts a 100-episode first run into seasons 1-2 while AniList titles the direct sequel
  // `Season 2`: the handler's raw season 2 must not reach the modal target.
  const split = { id: 9876602, format: 'TV', episodes: 100, status: 'FINISHED', synonyms: [],
    title: { romaji: 'Example Saga', english: 'Example Saga' },
    relations: { edges: [{ relationType: 'SEQUEL', node: { id: 9876603, format: 'TV',
      title: { romaji: 'Example Saga (2014)', english: 'Example Saga Series 2' }, synonyms: ['Example Saga Season 2'] } }] } }
  const splitMappings = { episodes: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i + 1),
    { seasonNumber: i < 48 ? 1 : 2, episodeNumber: i < 48 ? i + 1 : i - 47, absoluteEpisodeNumber: i + 1 }])) }
  const { target: splitTarget } = await runModal(splitMappings, { media: split, episode: 71, season: 2, absoluteEpisode: 71 })
  assert.deepEqual(modalFacts(splitTarget), queueFacts(split, splitMappings, 71))
  assert.notEqual(splitTarget.seasonHint, 2, 'the contradicted TVDB season is not the modal season')
  // With its own mappings unavailable the modal runs the handler's row through the same gates.
  const { target: fallback } = await runModal(null, { media: split, episode: 71, season: 2, absoluteEpisode: 71 })
  assert.notEqual(fallback.seasonHint, 2, 'the handler season goes through the contradiction check too')
  const { target: driftedFallback } = await runModal(null, { media: drifted, episode: 5, season: 1, absoluteEpisode: 6 })
  assert.equal(driftedFallback.absoluteEpisode, undefined, 'and the handler absolute through the own-count gate')
  console.log('modal search metadata: modal and queue targets carry the same episode facts')
}

// The whole target, not only the episode facts: the modal's equals the queue's for the same show and episode, but for
// what is the modal's own (the browsing group and its scope, the resolution, where the list progress stands).
const MODAL_OWN = ['preferredGroup', 'groupScope', 'resolution', 'progress', 'behind']
const fixture = JSON.parse(read('./modal-target.fixture.json'))
const queueTarget = (media, mappings, episode) => buildGrabTarget(media, {
  episode,
  mappings: episodeMapping.aniListKeyedMappings(media, mappings),
  perShow: {},
  settings: {},
  progress: 0,
  latestAired: latestAiredEpisode(media),
  displayTitle: media.title?.userPreferred || media.title?.romaji,
  resolveMedia: () => null,
  seasonHint: episodeMapping.resolveSeasonHint(media, episodeMapping.aniListKeyedMappings(media, mappings), episode),
  aliasOwnership: listAliasOwnershipIndex([media]),
  groupScope: 'autograb'
})
const comparable = (target) => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(target).filter(([key]) => !MODAL_OWN.includes(key)))))
for (const { media, mappings, episode } of fixture.cases) {
  const { target } = await runModal(mappings, { media, episode })
  assert.deepEqual(comparable(target), comparable(queueTarget(media, mappings, episode)), `${media.title.romaji}: the modal builds AutoGrab's target`)
  assert.equal(target.groupScope, 'modal')
  assert.equal(target.latestAired, media.episodes, `${media.title.romaji}: the series' aired count, not the requested episode`)
}
{
  // A schedule that has not reached the episode the user opened does not turn a series into a one-installment work.
  const airing = { id: 9876604, title: { romaji: 'Example Airing' }, format: 'TV', episodes: 12, status: 'RELEASING', nextAiringEpisode: { episode: 3 } }
  assert.equal((await runModal(null, { media: airing, episode: 5 })).target.latestAired, 5)
  assert.equal((await runModal(null, { media: airing, episode: 1 })).target.latestAired, 2)
}
console.log('modal search metadata: the modal target is AutoGrab\'s, but for the group, resolution and progress')

// The releases the 9164647d modal target listed and AutoGrab's target refused (MAL top 10k, episode 1): a TV series'
// own films and specials, and its sequel series' packs. The modal no longer lists them, and still lists the release
// AutoGrab delivered for that episode.
{
  const settings = { trustedFirst: true, allowRemake: true, groups: [], blacklistGroups: [], resolution: '1080' }
  // The shape the modal built before: `latestAired: episode`, and none of the catalog titles, relations or alias owners.
  const oldShape = (target) => {
    const old = { ...target, latestAired: target.nextEpisode }
    for (const key of ['title', 'english', 'rawSearchTitles', 'oversizeIdentity', 'relatedTitles', 'sequelChain', 'aliasOwners', 'airing', 'airedAt', 'searchPriority', 'mappingTitles']) delete old[key]
    return old
  }
  const listed = (rows) => new Set(rows.filter((row) => !row.possibleMatch).map((row) => row.title))
  for (const { media, mappings, episode, wrong, delivered } of fixture.cases) {
    const items = [...wrong, delivered].map((item) => ({ ...item }))
    const { target, results } = await runModal(mappings, { media, episode }, { items, settings, judge: judgeModalResults })
    const shown = listed(results)
    for (const item of wrong) assert.ok(!shown.has(item.title), `${media.title.romaji}: the modal does not list ${item.title}`)
    // A series' own films and specials, refused by the relations (`wrong_sibling:<id>`), fold as near-misses the user can still pick.
    if (media.id === 1 || media.id === 30) {
      const folded = new Map(results.filter((row) => row.possibleMatch).map((row) => [row.title, row.rejectReason]))
      for (const item of wrong) assert.equal(folded.get(item.title), 'wrong_sibling', `${media.title.romaji}: ${item.title} folds as a possible match`)
    }
    assert.ok(shown.has(delivered.title), `${media.title.romaji}: the modal still lists AutoGrab's delivery ${delivered.title}`)
    // Not vacuous: the old target shape lists every one of them on the same pool.
    const before = listed(await judgeModalResults(items.map((item) => ({ ...item })), oldShape(target), settings, { usenetOn: false }))
    for (const item of wrong) assert.ok(before.has(item.title), `${media.title.romaji}: the old modal target listed ${item.title}`)
  }
  console.log(`modal search metadata: ${fixture.cases.reduce((n, c) => n + c.wrong.length, 0)} over-accepts of the old modal target refused, AutoGrab's deliveries kept`)

  // The modal hides a release only when the shared judgement says wrong show or episode (owner, 2026-10-31). Morita-san wa
  // Mukuchi's own `- 01` is refused as `shared_relation_alias` (the name is also its OVA's and its sequel's): undecided, so it is
  // shown in "Possibly inaccurate", never ranked.
  const { media, mappings, episode, item } = fixture.unproven
  const { results } = await runModal(mappings, { media, episode }, { items: [{ ...item }], settings, judge: judgeModalResults })
  const row = results.find((r) => r.title === item.title)
  assert.ok(row, `${item.title} is shown`)
  assert.equal(row.possibleMatch, true, 'in the possibly inaccurate section, not the ranked list')
  assert.equal(row.rejectReason, 'shared_relation_alias')
  assert.equal(possiblyInaccurateBadge(row.rejectReason), 'Maybe a related show')
  console.log('modal search metadata: an undecided identity is shown as possibly inaccurate, not hidden')
}
