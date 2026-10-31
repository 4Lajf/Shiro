import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import * as episodeMapping from '../common/modules/seasonal/grab/episodeMapping.js'

// Run the actual modal-search module with only its external services stubbed. The
// old search stalls before target construction, then completes after the new one.
const modulePath = fileURLToPath(new URL('../common/modules/seasonal/grab/torrentSearch.js', import.meta.url))
const source = readFileSync(modulePath, 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')
let releaseOldMapping
let oldMappingStarted
const oldMappingPending = new Promise(resolve => { oldMappingStarted = resolve })
const oldMapping = new Promise(resolve => { releaseOldMapping = resolve })
const context = {
  console,
  Date,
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
  titlesFromAniMappings: () => [],
  localeTitleKeys: () => [],
  nativeTitlesFor: () => [],
  collectMediaTitles: media => ({ searchPriority: [media.title.romaji], matchTitles: [media.title.romaji] }),
  expandTitleVariants: titles => ({ titles, searchQueries: titles }),
  addCatalogAliases: target => target,
  absoluteFromMappings: () => undefined,
  extrasParentMedia: () => null,
  pickEpisodeRules: () => ({}),
  mappedEpisodeFromMappings: () => undefined,
  ownEpisodeRenumbering: number => number ?? null,
  priorPartOffset: () => ({}),
  resolveAbsoluteEpisodeForTarget: () => undefined,
  resolveExtrasParentSeasonHint: () => undefined,
  resolveSeasonHint: () => undefined,
  resolveTvSlotEpisodeForTarget: () => undefined,
  targetEpisodeFacts: () => ({}),
  aniListKeyedMappings: (media, mappings) => mappings,
  anidbEidFromMappings: () => undefined,
  parentSpecialEpisodeTitles: () => undefined,
  extrasParentAnidbAid: () => null,
  lastGroupFor: () => null,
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

// The modal target and the AutoGrab queue target carry the same episode facts: the modal runs
// the queue's own derivation (`targetEpisodeFacts`), and the extension handler's raw ani.zip
// `season` / `absoluteEpisode` never preempt it (they only stand in for missing mappings).
{
  const queueSource = readFileSync(fileURLToPath(new URL('../common/modules/seasonal/grab/workQueue.js', import.meta.url)), 'utf8')
  assert.ok(/targetEpisodeFacts\(/.test(queueSource), 'the queue derives its episode facts with targetEpisodeFacts')
  assert.ok(!/resolveAbsoluteEpisodeForTarget\(|mappedEpisodeFromMappings\(/.test(queueSource), 'and with nothing beside it')

  const runModal = async (mappings, options) => {
    let built = null
    const real = {
      ...context,
      getAniMappings: async () => {
        if (!mappings) throw new Error('mappings unavailable')
        return mappings
      },
      cascadeSearch: async target => {
        built = target
        // One row, so the modal does not fall back to its serial retry ladder.
        return { items: [{ title: target.displayTitle, infoHash: String(target.anilistId) }], debug: { timedOutHosts: [], timings: [] } }
      },
      extrasParentMedia: episodeMapping.extrasParentMedia,
      pickEpisodeRules: episodeMapping.pickEpisodeRules,
      priorPartOffset: episodeMapping.priorPartOffset,
      resolveExtrasParentSeasonHint: episodeMapping.resolveExtrasParentSeasonHint,
      resolveTvSlotEpisodeForTarget: episodeMapping.resolveTvSlotEpisodeForTarget,
      targetEpisodeFacts: episodeMapping.targetEpisodeFacts,
      aniListKeyedMappings: episodeMapping.aniListKeyedMappings
    }
    vm.runInNewContext(`${source}\nglobalThis.testApi = { searchNyaaTorrentResults }`, real, { filename: modulePath })
    await real.testApi.searchNyaaTorrentResults(options)
    return built
  }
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
  const driftedTarget = await runModal(driftedMappings, { media: drifted, episode: 5, season: 1, absoluteEpisode: 6 })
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
  const splitTarget = await runModal(splitMappings, { media: split, episode: 71, season: 2, absoluteEpisode: 71 })
  assert.deepEqual(modalFacts(splitTarget), queueFacts(split, splitMappings, 71))
  assert.notEqual(splitTarget.seasonHint, 2, 'the contradicted TVDB season is not the modal season')
  // With its own mappings unavailable the modal runs the handler's row through the same gates.
  const fallback = await runModal(null, { media: split, episode: 71, season: 2, absoluteEpisode: 71 })
  assert.notEqual(fallback.seasonHint, 2, 'the handler season goes through the contradiction check too')
  const driftedFallback = await runModal(null, { media: drifted, episode: 5, season: 1, absoluteEpisode: 6 })
  assert.equal(driftedFallback.absoluteEpisode, undefined, 'and the handler absolute through the own-count gate')
  console.log('modal search metadata: modal and queue targets carry the same episode facts')
}
