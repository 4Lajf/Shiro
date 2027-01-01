// Small "nothing final in silence" rules, one case per audit row (owner 2026-11-11: "doing anything as final is scary maybe we
// should likmit those cases to minimum, across the whole app?"; .local/final-decisions-audit-2026-11-11/final-decisions.md).
// Each case runs the code that decides: the app's own module where it loads here, else the rule in common/modules/notFinal.js
// that the asking file calls through a one-line seam (named in the case).
// Other rows of the same group are checked where their code already had a test: a queued record with no release
// (scripts/away-download-selftest.mjs), the Mirrors button (scripts/mirrors-lookup-selftest.mjs), a drop lifted by a request
// by hand (common/modules/torrentSelection.selftest.mjs).
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/nothing-final-small-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { storableAnswer, aniListNoAnswer, agedAnswers, agedNo, seenStamp, loadFailed, atMostEvery, nextUntold, unreadStoreGuard } from '../common/modules/notFinal.js'
import { createReleaseIndexClient } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { playGuessRefuted } from '../common/modules/anime/playGuess.js'
import { pollReleaseIndexLatest } from '../common/modules/seasonal/grab/releaseIndexEvents.js'
import { pendingDecisions, pruneDismissed, decisionKey } from '../common/modules/seasonal/grab/pendingDecisions.js'
import { afterEngineCrash, ENGINE_REST_MS } from '../electron/src/main/workerExit.js'

const watchdog = setTimeout(() => { console.error('nothing-final-small-selftest: hung'); process.exit(3) }, 60_000)
let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

await ok('A20 pick request: the server\'s own "no target" is an answer; a 404 without its body is "unreachable", not "nothing found"', async () => {
  const reply = (status, body) => async () => ({ status, ok: status === 200, headers: { get: () => null }, json: async () => { if (body === 'html') throw new SyntaxError('Unexpected token <'); return body } })
  const rank = (fetch) => createReleaseIndexClient({ base: 'https://index.test', fetch, schedule: () => {} }).rank({ anilistId: 70, episode: 5 })
  assert.deepEqual(await rank(reply(404, { error: 'no grab target' })), { status: 'none' })
  assert.deepEqual(await rank(reply(404, 'html')), { status: 'unreachable' }, 'a proxy\'s page while the server is replaced')
  assert.deepEqual(await rank(reply(404, null)), { status: 'unreachable' })
  assert.deepEqual(await rank(reply(404, {})), { status: 'unreachable' })
})

await ok('A33 change file: when the server counts from the start again, its entries are read again instead of being hidden', async () => {
  const bodies = [
    { lastId: 10, events: [{ id: 9, kind: 'x' }, { id: 10, kind: 'x' }] },
    { lastId: 10, events: [{ id: 9, kind: 'x' }, { id: 10, kind: 'x' }] },
    { lastId: 2, events: [{ id: 1, kind: 'x' }, { id: 2, kind: 'x' }] },
    { lastId: 2, events: [{ id: 1, kind: 'x' }, { id: 2, kind: 'x' }] }
  ]
  let reads = 0
  const seen = []
  const poll = pollReleaseIndexLatest({
    url: 'https://index.test/latest.json',
    fetch: async () => { const body = bodies[Math.min(reads++, bodies.length - 1)]; return { ok: true, json: async () => body } },
    onEvent: (event) => { seen.push(event.id) },
    intervalMs: 5
  })
  for (let i = 0; i < 400 && reads < 6; i++) await new Promise((resolve) => setTimeout(resolve, 5))
  poll.close()
  assert.deepEqual(seen, [9, 10, 1, 2], 'each entry once: the first numbering, then the new one')
  assert.equal(poll.lastEventId(), 2)
})

await ok('A16 notice: one waved away for one problem comes back for a different problem with the same episode', async () => {
  const now = Date.now() + 7 * 86_400_000
  const row = (reason) => ({ anilistId: 1, episode: 2, status: 'failed', reason, updatedAt: 0 })
  const shown = (queue, dismissed) => pendingDecisions(queue, { now, airedAt: () => 0, dismissed }).map((decision) => decision.key)
  assert.deepEqual(shown([row('no_result')], []), [decisionKey(1, 2, 'no_result')])
  const waved = [decisionKey(1, 2, 'no_result')]
  assert.deepEqual(shown([row('no_result')], waved), [], 'the same problem stays waved away')
  assert.deepEqual(shown([row('enqueue_failed')], waved), [decisionKey(1, 2, 'enqueue_failed')], 'a different problem is shown')
  // A dismissal stored before this change names the episode alone: it still stands for that row.
  assert.deepEqual(shown([row('no_result')], ['1:2']), [])
  // Dismissals whose problem is over are dropped; the current one and the old form stay.
  assert.deepEqual(pruneDismissed([decisionKey(1, 2, 'no_result'), decisionKey(1, 2, 'enqueue_failed'), '1:2', '9:9'], [row('enqueue_failed')]), [decisionKey(1, 2, 'enqueue_failed'), '1:2'])
})

await ok('A16 notice: one waved away stays so after a restart, when the record is read only later', async () => {
  const mods = {
    './client.js': "import { writable } from 'simple-store-svelte'; export const grabQueue = globalThis.__grabQueue = writable([])",
    './localDisk.js': 'export const hasEpisodeLocally = () => false',
    '@/modules/torrent.js': 'const s = { subscribe () {} }; export const seedingTorrents = s, stagingTorrents = s, completedTorrents = s, loadedTorrent = s',
    '@/modules/cache.js': 'export const caches = {}, mediaCache = { value: {} }, cache = { getEntry: () => globalThis.__waved, setEntry: (_c, _k, v) => { globalThis.__waved = v } }'
  }
  const simple = import.meta.resolve('simple-store-svelte')
  const urls = Object.fromEntries(Object.entries(mods).map(([name, code]) => [name, 'data:text/javascript,' + encodeURIComponent(code.replace("'simple-store-svelte'", JSON.stringify(simple)))]))
  register('data:text/javascript,' + encodeURIComponent(`const urls = ${JSON.stringify(urls)}
export const resolve = (specifier, context, next) => (urls[specifier] && context.parentURL?.endsWith('/grab/decisionQueue.js') ? { shortCircuit: true, url: urls[specifier] } : next(specifier, context))`))
  const row = { anilistId: 1, episode: 2, status: 'failed', reason: 'no_result', updatedAt: Date.now() - 2 * 86_400_000 }
  const waved = [decisionKey(1, 2, 'no_result')]
  globalThis.__waved = waved
  const { startDecisionQueue, decisionQueue } = await import('../common/modules/seasonal/grab/decisionQueue.js')
  startDecisionQueue()
  assert.deepEqual(globalThis.__waved, waved, 'an empty list before the record is read forgets nothing')
  globalThis.__grabQueue.value = [row]
  assert.deepEqual([globalThis.__waved, decisionQueue.value], [waved, []])
  // The episode was got: its dismissal is over, so a later miss is shown.
  globalThis.__grabQueue.value = []
  assert.deepEqual(globalThis.__waved, [])
  globalThis.__grabQueue.value = [row]
  assert.equal(decisionQueue.value.length, 1)
})

await ok('A22 AniList: an answer that cannot be read is an error, which the answer store never keeps (anilist.js seam)', async () => {
  const handed = aniListNoAnswer({ status: 502 })
  assert.equal(handed.data, null)
  assert.ok(handed.errors.length > 0, 'it carries an error: cache.js cacheEntry keeps nothing that does')
  assert.equal(handed.errors[0].status, 502)
  assert.doesNotMatch(handed.errors[0].message, /record not found/i, 'and it is not the one error that is stored as an answer')
})

await ok('A28, A27 ani.zip, Kitsu, Jikan: only the site\'s page or its own "not known" is stored as a show\'s data (anime.js, episodes.js seams)', async () => {
  assert.equal(storableAnswer({ ok: true, status: 200 }, { episodes: {} }), true)
  assert.equal(storableAnswer({ ok: false, status: 404 }, { error: 'not found' }), true, 'the site\'s own "not known" stays stored, so it is not asked on every look')
  for (const status of [400, 403, 502, 503, 520]) assert.equal(storableAnswer({ ok: false, status }, { message: 'x' }), false, `${status} is not the show's data`)
  assert.equal(storableAnswer({ ok: true, status: 200 }, null), false, 'a body that could not be read')
  assert.equal(storableAnswer({}, null), false, 'no answer at all')
  // Jikan: a page holds `data`.
  const page = { needs: (json) => json.data != null }
  assert.equal(storableAnswer({ ok: true, status: 200 }, { data: [] }, page), true)
  assert.equal(storableAnswer({ ok: true, status: 200 }, { status: 500, type: 'UpstreamException' }, page), false, 'an error in a 200')
})

await ok('A21, A39 kept lookups: a failed one is not kept, a good one for half an hour, and one lookup serves everyone who asks meanwhile (anime.js, MediaHandler.svelte seams)', async () => {
  let t = 0
  let asks = 0
  const answers = [undefined, { 1: { title: 'One' } }, { 1: { title: 'One' }, 2: { title: 'Two' } }]
  const kept = agedAnswers({ maxAgeMs: 30 * 60_000, now: () => t })
  const ask = () => kept.get('21', async () => answers[Math.min(asks++, answers.length - 1)])
  const [a, b] = await Promise.all([ask(), ask()])
  assert.equal(a, undefined)
  assert.equal(b, undefined)
  assert.equal(asks, 1, 'two askers at once: one lookup')
  assert.deepEqual(await ask(), answers[1], 'the failed answer was not kept: asked again')
  assert.deepEqual(await ask(), answers[1], 'the good one is kept')
  assert.equal(asks, 2)
  t = 30 * 60_000
  assert.deepEqual(await ask(), answers[2], 'half an hour later it is asked again: a new episode\'s row arrives')
  // A lookup that throws is not kept either.
  let throwing = 0
  const failing = () => kept.get('22', async () => { if (!throwing++) throw new Error('offline'); return { 1: {} } })
  await assert.rejects(failing())
  assert.deepEqual(await failing(), { 1: {} })
})

await ok('A23 file names: "no show" for a title has an age (animeresolver.js seam)', async () => {
  let t = 0
  const noShow = agedNo({ maxAgeMs: 10 * 60_000, now: () => t })
  assert.equal(noShow.fresh('show x'), false)
  noShow.note('show x')
  assert.equal(noShow.fresh('show x'), true, 'not asked again right away')
  t = 10 * 60_000 - 1
  assert.equal(noShow.fresh('show x'), true)
  t = 10 * 60_000
  assert.equal(noShow.fresh('show x'), false, 'ten minutes later the title is looked up again')
  assert.equal(noShow.fresh('show y'), false)
})

await ok('A30 sources: one that failed its check is checked again when a search needs it, at most once in five minutes (extensions/handler.js seam)', async () => {
  let t = 0
  const checks = []
  const recheck = atMostEvery({ everyMs: 5 * 60_000, now: () => t })
  const search = (key) => recheck(key, async () => { checks.push(key); throw new Error('still down') })
  assert.equal(search('nyaa-ext'), true, 'the first search that needs it has it checked')
  assert.equal(search('nyaa-ext'), false, 'the searches right after do not ask again')
  assert.equal(search('other-ext'), true, 'another source has its own pause')
  t = 5 * 60_000 - 1
  assert.equal(search('nyaa-ext'), false)
  t = 5 * 60_000
  assert.equal(search('nyaa-ext'), true, 'five minutes later it is checked again; a check that fails or throws breaks nothing')
  assert.equal(recheck('throws-at-once', () => { throw new Error('boom') }), true)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(checks, ['nyaa-ext', 'other-ext', 'nyaa-ext'])
})

await ok('A32 announcements: a show seen without a notice is kept to be told later, while it has not started (animeschedule.js seam)', async () => {
  // First check: shows 1, 2 and 3 are listed as not started; the viewer follows none, so no notice goes out.
  let untold = nextUntold(undefined, { unairedIds: [1, 2, 3], add: [1, 2, 3] })
  assert.deepEqual(untold, [1, 2, 3])
  // A later check: the viewer follows show 2 now, so its notice goes out and it leaves the list; show 3 has started.
  untold = nextUntold(untold, { unairedIds: [1, 2], told: [2] })
  assert.deepEqual(untold, [1], 'told ones and started ones are forgotten; the rest wait')
  // Nothing changes while nothing happens, and a new show seen without a notice joins.
  assert.deepEqual(nextUntold(untold, { unairedIds: [1, 2] }), [1])
  assert.deepEqual(nextUntold(untold, { unairedIds: [1, 4], add: [4] }), [1, 4])
  // A show told at first sight never enters; a broken stored value is an empty list; the list is capped.
  assert.deepEqual(nextUntold([1], { unairedIds: [1, 5], add: [], told: [5] }), [1])
  assert.deepEqual(nextUntold('nonsense', { unairedIds: [1] }), [])
  assert.equal(nextUntold([], { unairedIds: Array.from({ length: 1500 }, (_, i) => i), add: Array.from({ length: 1500 }, (_, i) => i) }).length, 1000)
})

await ok('A44 settings: a store that could not be read at start is not written over with defaults; the first real change saves (settings.js seam)', async () => {
  const defaults = { torrentPathNew: '', seedingLimit: 0 }
  // Read normally: every value is saved, as always.
  const read = unreadStoreGuard(false, defaults)
  assert.equal(read(defaults), true)
  // Not read: the app starts on defaults. Saving them would replace what the store holds.
  const unread = unreadStoreGuard(true, defaults)
  assert.equal(unread({ ...defaults }), false, 'the defaults the app started on are not saved over the unread store')
  assert.equal(unread({ ...defaults }), false, 'however often the same value comes')
  assert.equal(unread({ ...defaults, torrentPathNew: 'D:/Anime' }), true, 'the viewer changes something: saved')
  assert.equal(unread({ ...defaults }), true, 'and from then on every value is saved, a change back to the first one too')
})

await ok('A24 play: the episode a download was played for is dropped once its own files refute it, and kept whenever they are less than sure (animehash.js, MediaHandler.svelte seams)', async () => {
  const guess = { mediaId: 7, episode: 13 }
  const file = (episode, more = {}) => ({ mediaId: 7, episode, ...more })
  const pack = [file(1), file(2), file(3)]
  assert.equal(playGuessRefuted(guess, pack, 3), true, 'three files, all episodes of that show, none of them episode 13: the guess is wrong')
  assert.equal(playGuessRefuted({ mediaId: 7, episode: 2 }, pack, 3), false, 'the episode is among the files')
  assert.equal(playGuessRefuted(guess, [file(12)], 1), true, 'a single file identified as another episode of that show')
  // Less than sure: the guess stays.
  assert.equal(playGuessRefuted(guess, pack, 4), false, 'one video file was not identified: it could be the episode')
  assert.equal(playGuessRefuted(guess, [file(1), file(2, { failed: true }), file(3)], 3), false, 'a file the lookup failed on')
  assert.equal(playGuessRefuted(guess, [file(1), { mediaId: 8, episode: 2 }, file(3)], 3), false, 'a file of another show says nothing about this one')
  assert.equal(playGuessRefuted(guess, [{ mediaId: 6, episode: 13 }], 1), false, 'identified as another season: its numbering may run on')
  assert.equal(playGuessRefuted(guess, [file('1 ~ 12')], 1), false, 'a file that covers a run of episodes')
  assert.equal(playGuessRefuted(guess, [file(1, { episodeRange: { first: 1, last: 13 } })], 1), false)
  assert.equal(playGuessRefuted(guess, [file(undefined)], 1), false, 'no episode number read')
  assert.equal(playGuessRefuted(guess, [], 0), false, 'no files known yet')
  // Never touched: the viewer's own mapping, one read from the files, and an entry with no plain episode.
  assert.equal(playGuessRefuted({ ...guess, locked: true }, pack, 3), false)
  assert.equal(playGuessRefuted({ ...guess, parseObject: {} }, pack, 3), false)
  assert.equal(playGuessRefuted({ mediaId: 7 }, pack, 3), false)
  assert.equal(playGuessRefuted({ mediaId: 7, episode: 0 }, pack, 3), true, 'episode 0 is an episode')
  assert.equal(playGuessRefuted(null, pack, 3), false)
})

await ok('A29 schedule: a version whose download failed is not recorded as seen (animeschedule.js seam)', async () => {
  assert.equal(seenStamp('v1', 'v2'), 'v2', 'downloaded: the new version is seen')
  assert.equal(seenStamp('v1', 'v2', { fromOldCopy: true }), 'v1', 'the old copy stood in: the next look still sees a change')
  assert.equal(seenStamp('v1', undefined), 'v1')
})

await ok('A25 Home: a row whose load failed is asked for again when it is shown; an empty or answered row is not (HomeSection.svelte seam)', async () => {
  const card = (data) => [{ data }]
  assert.equal(await loadFailed(card(Promise.resolve({ errors: [{ message: 'Failed making request to Anilist!' }] }))), true)
  assert.equal(await loadFailed(card(Promise.reject(new Error('boom')))), true)
  assert.equal(await loadFailed(Promise.reject(new Error('boom'))), true)
  assert.equal(await loadFailed(card(Promise.resolve({ data: { Media: { id: 1 } } }))), false, 'a loaded row is kept')
  assert.equal(await loadFailed(card(Promise.resolve({ errors: [{ message: 'found no results' }] }))), false, '"no results" is an answer')
  assert.equal(await loadFailed(card(Promise.resolve({ errors: [{ message: 'The extension is not enabled' }] }))), false)
  assert.equal(await loadFailed(card(Promise.resolve(null))), false, '"Nothing here." is an answer')
  assert.equal(await loadFailed([]), false)
})

await ok('A37 download engine: after five crashes within a minute it rests, then is started again (app.js seam)', async () => {
  for (const crashes of [1, 2, 3, 4]) assert.deepEqual(afterEngineCrash(crashes), { restart: 'now' })
  assert.deepEqual(afterEngineCrash(5), { restart: 'after', ms: ENGINE_REST_MS }, 'never "off until the app is restarted"')
  assert.ok(ENGINE_REST_MS >= 60_000 && ENGINE_REST_MS <= 15 * 60_000)
})

await ok('A36 update: a download that failed is tried again at the next check', async () => {
  const handlers = {}
  const updater = { on (name, fn) { (handlers[name] ||= []).push(fn) }, downloads: 0, downloadUpdate () { this.downloads++ }, checkForUpdates () {} }
  globalThis.__updater = updater
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    electron: stub("export const app = { getVersion: () => '1.0.0' }; export const ipcMain = { on () {} }; export const shell = {}"),
    'electron-updater': stub('export const autoUpdater = globalThis.__updater')
  }
  const utilStub = stub('export const development = false')
  register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (stubs[specifier]) return { shortCircuit: true, url: stubs[specifier] }
  const resolved = await next(specifier, context)
  if (resolved.url.endsWith('/electron/src/main/util.js')) return { shortCircuit: true, url: ${JSON.stringify(utilStub)} }
  return resolved
}`))
  const { default: Updater } = await import('../electron/src/main/updater.js')
  const { makeUpdateGate } = await import('../electron/src/main/updateCheck.js')
  const sent = []
  const app = new Updater({ webContents: { send: (name) => { sent.push(name) } } }, () => null, makeUpdateGate({ keys: [] }))
  app.isManualInstall = false
  const emit = (name, ...args) => { for (const fn of handlers[name] || []) fn(...args) }
  emit('update-available', { version: '1.1.0' })
  assert.equal(updater.downloads, 1)
  clearInterval(app.availableInterval)
  emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'))
  assert.equal(app.downloading, false, 'no longer "downloading"')
  assert.deepEqual(sent.filter((name) => name === 'common:onUpdateAborted').length, 1)
  emit('update-available', { version: '1.1.0' })
  assert.equal(updater.downloads, 2, 'the next check downloads it again; it used to wait for a restart')
  clearInterval(app.availableInterval)
  // An update that is already downloaded is not forgotten by a later error.
  emit('update-downloaded', { version: '1.1.0' })
  // The app checks a downloaded update before it counts (updateCheck.js): that takes a moment.
  for (let i = 0; i < 400 && !app.hasUpdate; i++) await new Promise((resolve) => setTimeout(resolve, 5))
  clearInterval(app.downloadedInterval)
  emit('error', new Error('later'))
  assert.equal(app.hasUpdate, true)
  assert.equal(app.downloading, true)
  emit('update-available', { version: '1.1.0' })
  assert.equal(updater.downloads, 2, 'and is not downloaded twice')
  clearInterval(app.availableInterval)
})

clearTimeout(watchdog)
console.log(`nothing-final-small-selftest: ${passed} passed`)
process.exit(0)
