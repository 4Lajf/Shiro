// The display helpers kept when the finder moved to the index server (port audit 6 G5): the folds and release facts moved out of the
// deleted titleNormalize.js / variety.js answer as they did (values recorded from 0a834cf6's titleNormalize.js), and the AutoGrab
// preferences the app still reads itself (grabPrefs.js), its work items (workQueue.js `workTarget`) and the release line.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/display.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { foldAlnum, foldedTitleKeys, foldPunctuation } from './titleFold.js'
import { bytesPerEpisode, sizeBand, sizeMeasuresOneFile, releaseIdentity, SIZE_BAND_NAMES } from './releaseFacts.js'
import { groupPreferencesFor, configuredGroup, inQuietHours } from './grabPrefs.js'
import { rememberGroup, clearGroup } from './groupAffinity.js'
import { releaseLineOf } from './releaseLine.js'
import { releaseCopyKey } from './modalView.js'
import { pickEpisodeRules } from './rankPrefs.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

ok('folds answer as titleNormalize.js did (recorded at 0a834cf6)', () => {
  assert.equal(foldAlnum('Kakegurui ××'), 'kakeguruixx')
  assert.equal(foldAlnum('Re:Zero kara Hajimeru Isekai Seikatsu'), 'rezerokarahajimeruisekaiseikatsu')
  assert.equal(foldAlnum('Pokémon: The Movie'), 'pokemonthemovie')
  assert.equal(foldAlnum('Kouchou_sensei_to_kujira'), 'kouchousenseitokujira')
  assert.equal(foldAlnum('Comic Deformed Theatre'), 'comicdeformedtheater')
  assert.equal(foldAlnum('Tom & Jerry ☆ Special'), 'tomandjerryspecial')
  assert.equal(foldAlnum('ＡＢＣ　テスト'), 'abc')
  assert.deepEqual(foldedTitleKeys('Show (TV) (2024)'), ['showtv2024', 'showtv', 'show'])
  assert.deepEqual(foldedTitleKeys('Fate/stay night (2006)'), ['fatestaynight2006', 'fatestaynight'])
  assert.equal(foldPunctuation('Re:Zero - Starting Life'), 're zero starting life')
})

ok('release facts: size per episode, its band, a release\'s identity', () => {
  const GiB = 1024 ** 3
  assert.equal(bytesPerEpisode({ size: 12 * GiB, episodesCovered: 12 }), GiB)
  assert.equal(bytesPerEpisode({ size: 2 * GiB, episodesCovered: 12, sizeIsPerFile: true }), 2 * GiB, 'a per-file size is not divided again')
  assert.equal(bytesPerEpisode({ size: 0 }), 0)
  assert.equal(sizeMeasuresOneFile({ host: 'torrentio' }), true)
  assert.deepEqual(SIZE_BAND_NAMES, ['tiny', 'mini', 'standard', 'huge'])
  assert.equal(sizeBand(200 * 1024 ** 2), 'tiny')
  assert.equal(sizeBand(400 * 1024 ** 2), 'mini')
  assert.equal(sizeBand(1.4 * GiB), 'standard')
  assert.equal(sizeBand(1.4 * GiB, 12), 'huge', 'a 12-minute runtime halves the ceilings')
  assert.equal(sizeBand(1.6 * GiB), 'huge')
  assert.equal(sizeBand(1500 * 1000 ** 2, null, 'megabytes'), 'standard', 'the megabytes ceiling is inside its band')
  assert.equal(sizeBand(0), 'unknown')
  assert.deepEqual(releaseIdentity({ kind: 'NZB', infoHash: 'ABC', title: '[G] Show - 01' }), { kind: 'nzb', hash: 'abc', title: 'gshow01' })
  assert.equal(releaseCopyKey({ title: '[G] Show - 01 (1080p)' }), releaseCopyKey({ title: '[G]  Show – 01 (1080p)' }), 'the same release spelled twice is one copy key')
})

ok('the release line a taken release was in: resolution and size per episode', () => {
  const line = releaseLineOf({ title: '[G] Show - 01 (1080p)', size: 12 * 1024 ** 3, episodesCovered: 12 })
  assert.equal(line.resolution, '1080')
  assert.equal(line.bytesPerEpisode, 1024 ** 3)
})

ok('grab preferences: the run lock, the pin, the last-used group and its line; quiet hours', () => {
  const settings = { perShow: { 9: { autoGrabGroup: 'Pinned', preferredGroup: 'Browse' } } }
  clearGroup(9)
  assert.deepEqual(groupPreferencesFor({ anilistId: 9, groupScope: 'autograb' }, settings), { lastPlayedGroup: '', preferredGroup: 'Pinned' })
  assert.equal(configuredGroup({ anilistId: 9, groupScope: 'modal' }, settings), 'Browse')
  rememberGroup(9, 'Taken', 3, { resolution: '1080', bytesPerEpisode: 700_000_000 })
  assert.deepEqual(groupPreferencesFor({ anilistId: 9, groupScope: 'autograb' }, settings),
    { lastPlayedGroup: 'Taken', preferredGroup: 'Pinned', lastPlayedLine: { resolution: '1080', bytesPerEpisode: 700_000_000 } })
  assert.equal(groupPreferencesFor({ anilistId: 9, groupScope: 'autograb', preferredGroup: 'Pinned' }, settings).lastPlayedGroup, 'Taken', 'the pin on the target is no run lock')
  assert.equal(groupPreferencesFor({ anilistId: 9, groupScope: 'autograb', preferredGroup: 'RunLock' }, settings).lastPlayedGroup, 'RunLock')
  assert.equal(configuredGroup({ anilistId: 10 }, {}), '')
  clearGroup(9)
  const at = (h, m) => new Date(2026, 10, 4, h, m).getTime()
  assert.equal(inQuietHours(at(23, 0), { start: '22:00', end: '06:00' }), true)
  assert.equal(inQuietHours(at(7, 0), { start: '22:00', end: '06:00' }), false)
  assert.equal(inQuietHours(at(12, 0), { start: '09:00', end: '17:00' }), true)
  assert.equal(inQuietHours(at(12, 0), null), false)
})

ok('the Fix-the-search panel\'s numbering rules', () => {
  assert.deepEqual(pickEpisodeRules({ episodeNumbering: 'absolute', episodeOffset: '3' }), { episodeNumbering: 'absolute', episodeOffset: 3 })
  assert.deepEqual(pickEpisodeRules({ episodeNumbering: 'nonsense' }), {})
})

// workQueue.js's renderer neighbours (the library, AniList, the schedule) are stubbed: `workTarget` reads only the media it is handed.
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/anime/anime.js': stub('export function nextAiring () { return null }'),
  '/common/modules/seasonal/listTargets.js': stub('export async function getSeasonalListEntries () { return globalThis.__grabEntries || [] }'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { title: (m) => m?.title?.romaji || "" }'),
  '/common/modules/seasonal/weekSchedule.js': stub('export async function collectScheduleEntries () { return [] }; export function startOfLocalDay (d) { return new Date(d) }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))
const { workTarget, buildGrabWorkQueue } = await import('./workQueue.js')
ok('an AutoGrab work item carries the ids, what the posters show and the group scope, and no identity target', () => {
  const media = { id: 5, idMal: 6, format: 'TV', episodes: 12, isAdult: false, genres: ['Action'], title: { romaji: 'Show' }, coverImage: { large: 'c.png' },
    airingSchedule: { nodes: [{ episode: 3, airingAt: 1_700_000_000 }] } }
  const t = workTarget(media, { episode: 3, progress: 1, latestAired: 3, displayTitle: 'Show', settings: { resolution: '1080' }, preferredGroup: 'G' })
  assert.deepEqual([t.anilistId, t.nextEpisode, t.behind, t.cover, t.groupScope, t.preferredGroup, t.airedAt], [5, 3, 2, 'c.png', 'autograb', 'G', 1_700_000_000_000])
  for (const k of ['titles', 'searchQueries', 'rawSearchTitles', 'aliasOwners', 'seasonHint', 'absoluteEpisode', 'oversizeIdentity']) assert.equal(k in t, false, k)
  assert.equal(t.metadataSource, undefined, 'AniList\'s own data is not marked')
})

// AutoGrab keeps running during an AniList outage, on the fallback's metadata (owner 2026-11-01, E7): a fallback-only entry (its
// AniList id kept, its aired episodes from ani.zip) becomes a target like any other, marked as the fallback's. An entry with no id
// stays out.
{
  const now = Math.floor(Date.now() / 1000)
  const schedule = { nodes: [{ episode: 1, airingAt: now - 8 * 86400 }, { episode: 2, airingAt: now - 3600 }, { episode: 3, airingAt: now + 6 * 86400 }] }
  const show = (id, extra = {}) => ({ id, format: 'TV', status: 'RELEASING', episodes: 12, title: { romaji: `Show ${id}` }, coverImage: {}, airingSchedule: schedule,
    nextAiringEpisode: { episode: 3, airingAt: now + 6 * 86400, timeUntilAiring: 6 * 86400 }, ...extra })
  globalThis.__grabEntries = [
    { media: show(11, { metaSource: 'kitsu' }), progress: 1, status: 'CURRENT' },
    { media: show(12), progress: 1, status: 'CURRENT' },
    { media: show(undefined, { metaSource: 'jikan' }), progress: 0, status: 'CURRENT' }
  ]
  const queue = await buildGrabWorkQueue()
  delete globalThis.__grabEntries
  ok('an AniList outage: a fallback-only entry with an aired episode becomes a target, marked as the fallback\'s', () => {
    const fallback = queue.find((t) => t.anilistId === 11)
    assert.ok(fallback, 'the fallback-only show is queued')
    assert.deepEqual([fallback.nextEpisode, fallback.metadataSource], [2, 'kitsu'])
    assert.equal(queue.find((t) => t.anilistId === 12)?.metadataSource, undefined, 'the AniList show beside it is queued unmarked')
    assert.equal(queue.length, 2, 'an entry with no AniList id stays out')
  })
}

console.log(`display selftest ok (${passed} checks)`)
process.exit(0)
