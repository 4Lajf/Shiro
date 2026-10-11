import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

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
  shouldSearchUntagged: () => false,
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
  anidbEidFromMappings: () => undefined,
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
