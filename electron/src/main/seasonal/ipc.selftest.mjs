/**
 * Wiring check for the seasonal IPC surface.
 *
 * Loads the real `ipc.js` against a stub `electron` module and registers its handlers. It checks that every channel the preload bridge invokes has a handler here.
 *
 * Run: node --experimental-default-type=module electron/src/main/seasonal/ipc.selftest.mjs
 */
import assert from 'node:assert/strict'
import { register, syncBuiltinESMExports } from 'node:module'
import fs, { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const userData = mkdtempSync(join(tmpdir(), 'shiro-ipc-selftest-'))

const electronStub = `
import { EventEmitter } from 'node:events'
export const handlers = new Map()
export const listeners = new Map()
export const requests = []
// What was written into each request (the NZB handed to the download program is one of these).
export const bodies = []
// An address ending in too-big.nzb answers 200 with 1 MB pieces, up to 64 of them, for as long as the request is not given up.
export const big = { sent: 0 }
export const ipcMain = {
  handle: (channel, fn) => { handlers.set(channel, fn) },
  on: (channel, fn) => { listeners.set(channel, fn) }
}
export const app = { getPath: () => ${JSON.stringify(userData)} }
export const net = {
  request: (opts) => {
    requests.push(opts.url)
    const req = new EventEmitter()
    req.setHeader = () => {}
    let aborted = false
    req.abort = () => { aborted = true }
    req.write = (chunk) => { bodies.push(String(chunk)) }
    req.end = () => {
      if (String(opts.url).endsWith('too-big.nzb')) {
        const res = new EventEmitter()
        res.statusCode = 200
        res.headers = {}
        setImmediate(() => {
          req.emit('response', res)
          const piece = Buffer.alloc(1024 * 1024, 0x20)
          const more = () => {
            if (aborted) return
            if (big.sent >= 64) return res.emit('end')
            big.sent++
            res.emit('data', piece)
            setImmediate(more)
          }
          more()
        })
        return
      }
      setImmediate(() => {
        const res = new EventEmitter()
        // NZBGet's own address answers with what the case says it does.
        const nzbget = String(opts.url).endsWith('/jsonrpc')
        res.statusCode = nzbget ? 200 : 404
        res.headers = {}
        req.emit('response', res)
        setImmediate(() => { if (nzbget) res.emit('data', Buffer.from(JSON.stringify(globalThis.__nzbget))); res.emit('end') })
      })
    }
    return req
  }
}
export default { ipcMain, app, net }
`
const stubUrl = 'data:text/javascript,' + encodeURIComponent(electronStub)
const httpsStub = `
import { EventEmitter } from 'node:events'
import { requests, big } from ${JSON.stringify(stubUrl)}
export function request (opts, cb) {
  const url = \`https://\${opts.hostname || opts.host || ''}\${opts.path || ''}\`
  requests.push(url)
  const req = new EventEmitter()
  let aborted = false
  req.write = () => {}
  req.destroy = () => { aborted = true }
  req.end = () => {
    const res = new EventEmitter()
    res.headers = {}
    res.resume = () => {}
    res.destroy = () => { aborted = true }
    if (String(opts.path || '').endsWith('too-big.nzb')) {
      res.statusCode = 200
      res.statusMessage = 'OK'
      setImmediate(() => {
        cb(res)
        const piece = Buffer.alloc(1024 * 1024, 0x20)
        const more = () => {
          if (aborted) return
          if (big.sent >= 64) return res.emit('end')
          big.sent++
          res.emit('data', piece)
          setImmediate(more)
        }
        more()
      })
      return
    }
    // The Usenet site's own address answers with what the case says it does.
    const site = opts.hostname === 'amenzb.moe' || opts.host === 'amenzb.moe' ? globalThis.__amenzb : null
    res.statusCode = site?.status || 404
    res.statusMessage = site ? 'OK' : 'Not Found'
    setImmediate(() => {
      cb(res)
      setImmediate(() => { if (site) res.emit('data', Buffer.from(site.body)); res.emit('end') })
    })
  }
  return req
}
export default { request }
`
const httpsStubUrl = 'data:text/javascript,' + encodeURIComponent(httpsStub)
const hook = `
export async function resolve (specifier, context, next) {
  if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(stubUrl)} }
  if (specifier === 'node:https' || specifier === 'https') return { shortCircuit: true, url: ${JSON.stringify(httpsStubUrl)} }
  if (specifier === 'node:dns/promises') return { shortCircuit: true, url: 'data:text/javascript,export default { lookup: async () => [{ address: "93.184.216.34", family: 4 }] }' }
  return next(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(hook))

// No real request may leave the process even if a provider bypasses electron.net.
globalThis.fetch = async () => { throw new Error('stub network: fetch disabled') }

const electron = await import(stubUrl)
const libraryFs = await import('../libraryFs.js')
const { registerSeasonalIpc } = await import('./ipc.js')
const { makePost, startFakeServer } = await import('./nntpFake.testkit.mjs')
libraryFs.addLibraryRoots([userData])

try {
  // The app's own window: what it sends is its page's. `page.send` hands on to whichever test listens at the moment.
  const page = { listener: null, send: (channel, payload) => page.listener?.(channel, payload) }
  const FROM_APP = { sender: page }
  registerSeasonalIpc({ seasonal: {}, mainWindow: { webContents: page, isDestroyed: () => false } })

  // Only the app's own window can start a Usenet download or ask the download program about a job (security audit 2026-11-12).
  {
    const stranger = { sender: { send: () => {} } }
    const client = { client: 'sabnzbd', url: 'http://127.0.0.1:8080', apiKey: 'k', name: 'Show - 01', nzbContent: '<nzb></nzb>' }
    const before = electron.requests.length
    for (const event of [stranger, {}, { sender: null }]) {
      assert.deepEqual(await electron.handlers.get('seasonal:enqueueNzb')(event, client), { ok: false, error: 'Only the app itself can start a download.' })
      assert.deepEqual(await electron.handlers.get('seasonal:downloadNzbDirect')(event, { id: 'x', nzbContent: '<nzb></nzb>', provider: { host: '127.0.0.1', port: 9 }, destDir: userData }), { ok: false, reason: 'connection', detail: 'Only the app itself can start a download.' })
      assert.equal(await electron.handlers.get('seasonal:nzbJobOutcome')(event, { ...client, id: 'job-1' }), null)
    }
    assert.equal(electron.requests.length, before, 'nothing was sent anywhere for a stranger')
  }

  // Every channel the renderer can invoke must be registered.
  const preload = readFileSync(join(here, '..', '..', 'preload', 'preload.js'), 'utf8')
  const invoked = [...preload.matchAll(/ipcRenderer\.invoke\('(seasonal:[^']+)'/g)].map(m => m[1])
  assert.ok(invoked.length > 5, 'preload seasonal channels were found')
  const missing = invoked.filter(channel => !electron.handlers.has(channel))
  assert.deepEqual(missing, [], 'preload invokes channels with no handler')

  // The app searches nothing and checks no listing itself (owner 2026-11-02 "App relies only on the index API", 2026-11-03 "Finder
  // only in the API"): the main process has no search, existence, Anime Tosho or ledger-dump channel left.
  for (const channel of ['seasonal:searchNyaa', 'seasonal:searchAnimetosho', 'seasonal:nyaaExists', 'seasonal:toshoFind', 'seasonal:nzbManifest',
    'seasonal:toshoByHash', 'seasonal:toshoHashRecord', 'seasonal:toshoMirrors', 'seasonal:possiblyInaccurate', 'seasonal:getStatus', 'seasonal:getLedger']) {
    assert.equal(electron.handlers.has(channel), false, `the removed ${channel} channel stays unregistered`)
  }

  // The dropped extended sources (TsukiHime, Torrentio) and the app's own searches (owner 2026-11-02) are gone the same way.
  for (const channel of ['seasonal:searchTorrentio', 'seasonal:searchTsukihime', 'seasonal:searchNyaaTop', 'seasonal:searchNyaaFirstHit', 'seasonal:fetchNyaaRss', 'seasonal:newznabCaps', 'seasonal:searchNewznab']) {
    assert.equal(electron.handlers.has(channel), false, `the removed ${channel} channel stays unregistered`)
  }
  // Tokyo Toshokan is no longer a source: nothing may register or invoke its channel.
  assert.equal(electron.handlers.has('seasonal:searchTokyoTosho'), false, 'the removed Tokyo Toshokan channel stays unregistered')

  // A torrent the viewer removes in Downloads: the episodes AutoGrab took from it are not fetched again (as a file deleted in the
  // Library is not). A release already given up for moving nothing is left alone, so the next release still comes.
  const call = (channel, arg) => electron.handlers.get(channel)(FROM_APP, arg)
  const flags = (anilistId, episode) => call('seasonal:ledgerFlags', { anilistId, episode })
  const taken = 'a'.repeat(40)
  const stuck = 'd'.repeat(40)
  await call('seasonal:upsertGrab', { anilistId: 7, episode: 3, status: 'downloading', hash: taken })
  await call('seasonal:upsertGrab', { anilistId: 7, episode: 4, status: 'ready', hash: taken })
  await call('seasonal:upsertGrab', { anilistId: 7, episode: 5, status: 'ready', hash: taken })
  await call('seasonal:upsertGrab', { anilistId: 8, episode: 1, status: 'failed', reason: 'dead_swarm', hash: stuck })
  await call('seasonal:declineGrab', { infoHash: taken, episode: 5, reason: 'removed' })
  assert.deepEqual([flags(7, 3).declined, flags(7, 4).declined, flags(7, 5).declined], [false, false, true], 'one episode of the torrent stopped')
  await call('seasonal:declineGrab', { infoHash: taken.toUpperCase(), reason: 'removed' })
  assert.deepEqual([flags(7, 3).declined, flags(7, 4).declined], [true, true], 'the whole torrent removed')
  assert.deepEqual([flags(7, 3).grabStatus, flags(7, 3).claimedEpisode], [null, false], 'and its rows are gone')
  await call('seasonal:declineGrab', { infoHash: stuck, reason: 'removed' })
  assert.deepEqual([flags(8, 1).declined, flags(8, 1).grabStatus, flags(8, 1).grabHash], [false, 'failed', stuck], 'a stuck release cleared away does not stop the next one')
  await call('seasonal:undeclineGrab', { anilistId: 7, episode: 3 })
  assert.equal(flags(7, 3).declined, false, 'Retry clears it')

  // A release that holds several episodes (a pack) and was taken for one of them was "already taken" for every other episode
  // for 45 days: the next episode got another release, or nothing when the pack was the only one (owner 2026-11-11: "doing
  // anything as final is scary"; audit row A17). Asked for an episode, the record answers for that episode.
  {
    const seenAt = (infoHash, anilistId, episode) => call('seasonal:ledgerFlags', { infoHash, anilistId, episode }).seenHash
    const anyEpisode = (infoHash) => call('seasonal:ledgerFlags', { infoHash }).seenHash
    const pack = '9'.repeat(40)
    await call('seasonal:upsertGrab', { anilistId: 30, episode: 3, status: 'ready', hash: pack })
    assert.equal(seenAt(pack, 30, 3), true, 'taken for episode 3: not picked for it again')
    assert.equal(seenAt(pack, 30, 4), false, 'the same pack is not "already taken" for episode 4')
    assert.equal(seenAt(pack, 31, 3), false, 'nor for another show')
    assert.equal(anyEpisode(pack), true, 'asked without an episode: as before')
    // Episode 3 is watched and its record goes: the pack is still free for episode 4, and still taken for episode 3.
    await call('seasonal:pruneByProgress', { 30: 3 })
    assert.equal(flags(30, 3).grabStatus, null)
    assert.deepEqual([seenAt(pack, 30, 3), seenAt(pack, 30, 4)], [true, false])
    // Taken for episode 4 as well; then episode 4's download fails: episode 3's note stays.
    await call('seasonal:upsertGrab', { anilistId: 30, episode: 4, status: 'downloading', hash: pack })
    assert.deepEqual([seenAt(pack, 30, 3), seenAt(pack, 30, 4)], [true, true])
    await call('seasonal:upsertGrab', { anilistId: 30, episode: 4, status: 'failed', reason: 'enqueue_failed', hash: pack })
    assert.deepEqual([seenAt(pack, 30, 3), seenAt(pack, 30, 4), anyEpisode(pack)], [true, false, true], 'one episode forgotten, the other kept')
    // A release whose download moved nothing is left out for every episode, for its day.
    await call('seasonal:upsertGrab', { anilistId: 30, episode: 5, status: 'failed', reason: 'dead_swarm', hash: 'f9'.repeat(20) })
    assert.deepEqual([seenAt('f9'.repeat(20), 30, 5), seenAt('f9'.repeat(20), 30, 6)], [true, true])
    // "Already on disk" is noted for its episode too.
    await call('seasonal:markSeen', { infoHash: '8'.repeat(40), anilistId: 30, episode: 7 })
    assert.deepEqual([seenAt('8'.repeat(40), 30, 7), seenAt('8'.repeat(40), 30, 8)], [true, false])
    // A mark from before this change has no note of its episodes: it counts for the episode whose record still names the release.
    const old = '7'.repeat(40)
    await call('seasonal:markSeen', { infoHash: old })
    await call('seasonal:upsertGrab', { anilistId: 33, episode: 2, status: 'queued', hash: old })
    assert.deepEqual([seenAt(old, 33, 2), seenAt(old, 33, 3), anyEpisode(old)], [true, false, true])
    for (const [id, episode] of [[30, 4], [30, 5], [33, 2]]) await call('seasonal:dismissGrab', { anilistId: id, episode })
  }

  // A release given up for moving nothing is left out of automatic picks for a day, not for good (owner 2026-11-11: "doing anything
  // as final is scary"); one that was really downloaded stays "tried". The record says when it was written, so a given-up episode
  // can be looked at again a day later.
  const seen = (infoHash) => call('seasonal:ledgerFlags', { infoHash }).seenHash
  const moved = 'c'.repeat(40)
  const nothing = 'b'.repeat(40)
  await call('seasonal:upsertGrab', { anilistId: 21, episode: 1, status: 'downloading', hash: moved })
  await call('seasonal:upsertGrab', { anilistId: 22, episode: 1, status: 'skipped', reason: 'dead_swarm', deadRetries: 3, hash: nothing })
  assert.deepEqual([seen(moved), seen(nothing)], [true, true], 'both are left out of the next pick')
  assert.ok(flags(22, 1).grabUpdatedAt > 0, 'the record says when the episode was given up')
  assert.equal(flags(22, 1).deadRetries, 3)
  const clock = Date.now
  try {
    Date.now = () => clock() + 24 * 60 * 60 * 1000 + 1_000
    assert.equal(seen(nothing), false, 'a day later the stuck release may be picked again')
    assert.equal(seen(moved), true, 'a release that was downloaded stays tried')
  } finally { Date.now = clock }
  await call('seasonal:upsertGrab', { anilistId: 22, episode: 1, status: 'failed', reason: 'dead_swarm', deadRetries: 0 })
  assert.deepEqual([flags(22, 1).grabStatus, flags(22, 1).deadRetries], ['failed', 0], 'looked at again: the count starts over')
  assert.equal(seen(nothing), true, 'and the stuck release is still left out within its day')
  await call('seasonal:dismissGrab', { anilistId: 21, episode: 1 })
  await call('seasonal:dismissGrab', { anilistId: 22, episode: 1 })
  assert.deepEqual([seen(moved), seen(nothing)], [false, false], 'Retry forgets both')

  // A record written before the one-day rule: the stuck release sits among the "tried" ones. Reading the record moves the mark a
  // row still names under the one-day rule, with its own time; a release that was downloaded keeps its mark.
  {
    const { moveOldStuckMarks, STUCK_MAX_AGE_MS } = await import('./ledger.js')
    const longAgo = clock() - 3 * 24 * 60 * 60 * 1000
    const old = {
      seenHashes: { ['e1'.repeat(20)]: longAgo, ['e2'.repeat(20)]: longAgo, ['e3'.repeat(20)]: clock() - 60_000 },
      grabs: {
        '41:1': { anilistId: 41, episode: 1, status: 'skipped', reason: 'dead_swarm', deadRetries: 3, hash: 'e1'.repeat(20) },
        '41:2': { anilistId: 41, episode: 2, status: 'ready', hash: 'e2'.repeat(20) },
        '41:3': { anilistId: 41, episode: 3, status: 'failed', reason: 'dead_swarm', deadRetries: 1, hash: 'e3'.repeat(20) }
      }
    }
    assert.equal(moveOldStuckMarks(old), 2, 'the two stuck releases a record names are moved')
    assert.deepEqual(Object.keys(old.seenHashes), ['e2'.repeat(20)], 'the downloaded release stays tried')
    assert.ok(clock() - old.stuckHashes['e1'.repeat(20)] > STUCK_MAX_AGE_MS, 'the old mark keeps its time: older than a day, so it no longer leaves the release out')
    assert.ok(clock() - old.stuckHashes['e3'.repeat(20)] < STUCK_MAX_AGE_MS, 'a mark from a minute ago still does')
    assert.equal(moveOldStuckMarks(old), 0, 'nothing is moved twice')
  }

  // "Not wanted" from a removed download stands for 30 days; from a file deleted in the Library, until the viewer asks again.
  await call('seasonal:upsertGrab', { anilistId: 31, episode: 1, status: 'ready', hash: 'a1'.repeat(20) })
  await call('seasonal:declineGrab', { infoHash: 'a1'.repeat(20), reason: 'removed' })
  await call('seasonal:declineGrab', { anilistId: 32, episode: 1, reason: 'deleted' })
  assert.deepEqual([flags(31, 1).declined, flags(32, 1).declined], [true, true])
  try {
    Date.now = () => clock() + 29 * 24 * 60 * 60 * 1000
    assert.equal(flags(31, 1).declined, true, 'within the 30 days a removed download is not fetched again')
    Date.now = () => clock() + 30 * 24 * 60 * 60 * 1000 + 60_000
    assert.equal(flags(31, 1).declined, false, 'after 30 days a removal no longer counts')
    assert.equal(flags(32, 1).declined, true, 'a file deleted in the Library stays not wanted')
  } finally { Date.now = clock }
  await call('seasonal:undeclineGrab', { anilistId: 32, episode: 1 })
  assert.equal(flags(32, 1).declined, false, 'until the viewer asks for the episode again')
  await call('seasonal:undeclineGrab', { anilistId: 31, episode: 1 })

  // A post handed to the Usenet download program: the record keeps the program's job, and the posts that failed for the episode
  // stay on it through every later write (the torrent taken instead, its download, its end).
  await call('seasonal:upsertGrab', { anilistId: 9, episode: 2, status: 'queued_nzb', nzbJob: { client: 'sabnzbd', id: 'nzo_7', post: 'nzb:animetosho:5' } })
  assert.deepEqual([flags(9, 2).grabStatus, flags(9, 2).grabNzbJob, flags(9, 2).nzbFailed, flags(9, 2).claimedEpisode],
    ['queued_nzb', { client: 'sabnzbd', id: 'nzo_7', post: 'nzb:animetosho:5' }, [], false])
  await call('seasonal:upsertGrab', { anilistId: 9, episode: 2, status: 'failed', reason: 'nzb_failed', nzbJob: null, nzbFailed: ['nzb:animetosho:5'] })
  await call('seasonal:upsertGrab', { anilistId: 9, episode: 2, status: 'queued', hash: 'e'.repeat(40) })
  assert.deepEqual([flags(9, 2).grabStatus, flags(9, 2).grabNzbJob, flags(9, 2).nzbFailed], ['queued', null, ['nzb:animetosho:5']])
  assert.deepEqual([flags(7, 3).grabNzbJob, flags(7, 3).nzbFailed], [null, []], 'an episode with no record has neither')
  // The program asked about a job: this stand-in answers 404 to everything, which is no answer (null), never an outcome.
  assert.equal(await call('seasonal:nzbJobOutcome', { client: 'sabnzbd', url: 'http://127.0.0.1:8080', apiKey: 'k', id: 'nzo_7' }), null)
  assert.equal(await call('seasonal:nzbJobOutcome', {}), null, 'nothing to ask with no address and no job')
  await call('seasonal:dismissGrab', { anilistId: 9, episode: 2 })

  // The ledger file is replaced whole on every save: what is on disk is the full ledger, and no half-written file is left beside it.
  const ledgerDir = join(userData, 'seasonal')
  const onDisk = JSON.parse(readFileSync(join(ledgerDir, 'ledger.json'), 'utf8'))
  assert.deepEqual(Object.keys(onDisk.declined).sort(), ['7:4', '7:5'])
  assert.deepEqual(Object.keys(onDisk.grabs), ['8:1'])
  assert.deepEqual(readdirSync(ledgerDir), ['ledger.json'])


  // Repair data goes to the download program with every post (owner 2026-11-12 "bring repair everywhere"): the NZB that is
  // handed over holds the selected episode's files and their repair set, also when an older caller still asks for none.
  {
    const enqueue = electron.handlers.get('seasonal:enqueueNzb')
    const part = (name, id) => `<file poster="p" date="1" subject="[1/1] - &quot;${name}&quot; yEnc (1/1)"><groups><group>a.b</group></groups><segments><segment bytes="100" number="1">${id}@x</segment></segments></file>`
    const names = ['[G] Show - 05.mkv', '[G] Show - 05.ass', '[G] Show - 05.mkv.par2', '[G] Show - 05.mkv.vol00+01.par2', '[G] Show - 06.mkv', '[G] Show - 06.mkv.par2', 'setup.exe']
    const nzbContent = `<nzb><head><meta type="title">[G] Show</meta></head>${names.map((name, i) => part(name, `r${i}`)).join('')}</nzb>`
    const client = { client: 'sabnzbd', url: 'http://127.0.0.1:8080', apiKey: 'k', name: '[G] Show - 05' }
    for (const extra of [{}, { noRepairData: true }]) {
      electron.bodies.length = 0
      await enqueue(FROM_APP, { ...client, nzbContent, selection: { files: ['[G] Show - 05.mkv'], archive: false }, ...extra })
      const handed = electron.bodies.find((body) => body.includes('<nzb'))
      assert.ok(handed, 'an NZB was handed to the download program')
      const inIt = names.filter((name) => handed.includes(`&quot;${name}&quot;`))
      assert.deepEqual(inIt, ['[G] Show - 05.mkv', '[G] Show - 05.ass', '[G] Show - 05.mkv.par2', '[G] Show - 05.mkv.vol00+01.par2'], `${JSON.stringify(extra)}: the episode, what belongs to it, and its repair set; no other episode, no program`)
    }
  }

  // A file the app never downloads is never in what the download program is handed, whatever was asked for; and an automatic
  // download the server proved no files for takes the post's videos and what belongs to them, or nothing (security audit
  // 2026-11-12: with no proven files the whole post went over, setup.exe included).
  {
    const enqueue = electron.handlers.get('seasonal:enqueueNzb')
    const part = (name, id) => `<file poster="p" date="1" subject="[1/1] - &quot;${name}&quot; yEnc (1/1)"><groups><group>a.b</group></groups><segments><segment bytes="100" number="1">${id}@x</segment></segments></file>`
    const post = (names) => `<nzb><head><meta type="title">[G] Show</meta></head>${names.map((name, i) => part(name, `r${i}`)).join('')}</nzb>`
    const client = { client: 'sabnzbd', url: 'http://127.0.0.1:8080', apiKey: 'k', name: '[G] Show - 05' }
    /** What reaches the download program of a post, by file name; null when nothing is handed over. */
    const handedOf = async (names, selection) => {
      electron.bodies.length = 0
      const before = electron.requests.length
      const answer = await enqueue(FROM_APP, { ...client, nzbContent: post(names), ...(selection ? { selection } : {}) })
      const handed = electron.bodies.find((body) => body.includes('<nzb'))
      if (!handed) assert.equal(electron.requests.length, before, 'nothing was sent to the download program')
      return { answer, names: handed ? names.filter((name) => handed.includes(`&quot;${name}&quot;`)) : null, text: handed }
    }
    const V = '[G] Show - 05.mkv'
    const hostile = [V, '[G] Show - 05.ass', `${V}.par2`, '[G] Show.par2', 'setup.exe', 'Play.lnk', 'run.ps1', 'extras.rar', 'cover.jpg', 'readme.txt']
    // Automatic, no proven files: the video, its subtitle, the repair set named after the video. Nothing else of the post.
    assert.deepEqual((await handedOf(hostile, { automatic: true })).names, [V, '[G] Show - 05.ass', `${V}.par2`])
    // The same post alone with its repair set: nothing is left out, so the set named after the post goes too.
    assert.deepEqual((await handedOf([V, '[G] Show.par2', '[G] Show.vol00+08.par2'], { automatic: true })).names, [V, '[G] Show.par2', '[G] Show.vol00+08.par2'])
    // Automatic, and the post names no video: an archive set, a program dressed as the episode, or only a subtitle. Not handed over.
    for (const names of [['[G] Show - 05.part1.rar', '[G] Show - 05.part2.rar', '[G] Show - 05.par2'], ['[G] Show - 05.mkv.exe', 'setup.exe'], ['[G] Show - 05.ass'], ['[G] Show - 05.mkv.lnk', '[G] Show - 05.scr']]) {
      const { answer, names: handed } = await handedOf(names, { automatic: true })
      assert.equal(handed, null, JSON.stringify(names))
      assert.deepEqual(answer, { ok: false, notAutomatic: true, error: 'This Usenet download names no video file, so it was not downloaded automatically.' })
    }
    // No selection at all (a whole post asked for by hand): everything but the files the app never downloads, and of the repair
    // sets only the one named after a file that is handed over (another could rebuild what was left out).
    assert.deepEqual((await handedOf(hostile)).names, [V, '[G] Show - 05.ass', `${V}.par2`, 'extras.rar', 'cover.jpg', 'readme.txt'])
    // A post with no such file is handed over as it is, byte for byte.
    const clean = [V, '[G] Show - 05.ass', '[G] Show.par2', 'cover.jpg']
    const whole = await handedOf(clean)
    assert.deepEqual(whole.names, clean)
    assert.ok(whole.text.includes(post(clean)), 'the NZB itself, unchanged')
    // Only programs: nothing is handed over, and the answer says why.
    const only = await handedOf(['setup.exe', 'run.bat'])
    assert.equal(only.names, null)
    assert.deepEqual(only.answer, { ok: false, error: 'This Usenet download holds only programs or scripts, which Shiro never downloads.' })
    // A hand queue's episode whose names state no episode falls back to the whole post: without the program too.
    assert.deepEqual((await handedOf(['Show.mkv', 'setup.exe', 'Show.mkv.par2'], { episodes: [5] })).names, ['Show.mkv', 'Show.mkv.par2'])
  }

  // An NZB is checked before it is read (nzbLimits.js; security audit 2026-11-11, second pass, row 27). One made to keep the reader
  // busy, or one too large, is refused on both ways in, with the plain "couldn't be read" and with nothing sent anywhere.
  {
    const enqueue = electron.handlers.get('seasonal:enqueueNzb')
    const direct = electron.handlers.get('seasonal:downloadNzbDirect')
    const made = '<nzb>' + '<file subject="x">'.repeat(50_000)
    const client = { client: 'sabnzbd', url: 'http://127.0.0.1:8080', apiKey: 'k', name: 'Show - 01' }
    const provider = { host: '127.0.0.1', port: 9, tls: false, user: 'u', pass: 'p' }
    const before = electron.requests.length
    for (const nzbContent of [made, '<nzb>' + ' '.repeat(33 * 1024 * 1024) + '</nzb>']) {
      const from = Date.now()
      assert.deepEqual(await enqueue(FROM_APP, { ...client, nzbContent }), { ok: false, reason: 'bad_nzb', error: "This Usenet download couldn't be read." })
      assert.deepEqual(await enqueue(FROM_APP, { ...client, nzbContent, selection: { files: ['a.mkv'] } }), { ok: false, reason: 'bad_nzb', error: "This Usenet download couldn't be read." })
      const refused = await direct(FROM_APP, { nzbContent, provider, destDir: userData })
      assert.deepEqual([refused.ok, refused.reason], [false, 'bad_nzb'])
      assert.ok(Date.now() - from < 5000, `refused at once (${Date.now() - from} ms)`)
    }
    assert.equal(electron.requests.length, before, 'the download program was not handed anything')
    // An NZB that keeps arriving is given up at the size the app reads, not kept whole: 32 MB, then one more piece.
    const fetched = await enqueue(FROM_APP, { ...client, nzbUrl: 'https://93.184.216.34/too-big.nzb' })
    assert.equal(fetched.ok, false)
    assert.match(fetched.error, /provider_response_too_large/)
    assert.equal(electron.big.sent, 33, 'the request was given up at the first piece past 32 MB')
    assert.deepEqual(electron.requests.slice(before), ['https://93.184.216.34/too-big.nzb'], 'and nothing was handed to the download program')
    // Private/loopback NZB URLs are refused by the SSRF guard before reaching net.request.
    const ssrf = await enqueue(FROM_APP, { ...client, nzbUrl: 'http://127.0.0.1:8789/secret.nzb' })
    assert.equal(ssrf.ok, false)
    assert.match(ssrf.error, /private|local|blocked/i)
    assert.deepEqual(electron.requests.slice(before), ['https://93.184.216.34/too-big.nzb'], 'private NZB URL never triggered net.request')
  }

  // A Usenet site says in an ordinary answer that it did not take the key. That is told apart from a download that cannot be read, and it
  // is not kept: with the key put right the same release is fetched again. Only a real NZB is kept, so its second use is no second fetch.
  {
    const direct = electron.handlers.get('seasonal:downloadNzbDirect')
    const enqueue = electron.handlers.get('seasonal:enqueueNzb')
    const nzbUrl = 'https://amenzb.moe/api?t=get&id=abc'
    const fetch = (apikey, url = nzbUrl) => direct(FROM_APP, { nzbUrl: url, apikey, provider: { host: '127.0.0.1', port: 9, tls: false }, destDir: userData, selection: { files: ['not in it.mkv'] } })
    const program = (apikey, url = nzbUrl) => enqueue(FROM_APP, { client: 'nzbget', url: 'http://127.0.0.1:6789', nzbUrl: url, apikey, name: 'Show - 01' })
    const KEY_WORDS = 'The Usenet site did not accept your key. Check it in Settings → Seasonal → Usenet.'
    for (const site of [{ status: 200, body: '<?xml version="1.0"?><error code="100" description="Incorrect user credentials"/>' }, { status: 200, body: "<error description='no' code='102' />" }, { status: 401, body: '' }]) {
      globalThis.__amenzb = site
      assert.deepEqual(await fetch('wrong'), { ok: false, reason: 'key_refused', detail: KEY_WORDS }, JSON.stringify(site))
      assert.deepEqual(await program('wrong'), { ok: false, reason: 'key_refused', error: KEY_WORDS })
    }
    globalThis.__amenzb = { status: 200, body: '<error code="501" description="Download limit reached"/>' }
    assert.equal((await fetch('right')).reason, 'day_limit')
    // A page that is no NZB and says nothing either: not read, not handed to the download program, not kept. It is the site's trouble and
    // not the download's, which an automatic download would never take again.
    globalThis.__amenzb = { status: 200, body: '<html><body>Down for maintenance</body></html>' }
    for (const body of [globalThis.__amenzb.body, '']) {
      globalThis.__amenzb = { status: 200, body }
      assert.deepEqual([(await fetch('right')).reason, (await program('right')).reason], ['site_unreachable', 'site_unreachable'], body)
    }
    globalThis.__amenzb = { status: 200, body: makePost({ size: 2_000, parts: 1, seed: 3 }).nzb }
    globalThis.__nzbget = { result: 7 }
    const before = electron.requests.filter((url) => url.includes('amenzb.moe')).length
    assert.deepEqual(await program('right'), { ok: true, id: '7' })
    assert.deepEqual(await program('right'), { ok: true, id: '7' })
    assert.equal(electron.requests.filter((url) => url.includes('amenzb.moe')).length, before + 1)
  }

  // The Usenet site and the viewer's Usenet app are told apart: a site that does not answer is not the app's refusal, nor trouble with the
  // viewer's own Usenet server.
  {
    const nzbUrl = 'https://amenzb.moe/api?t=get&id=away'
    for (const [site, reason] of [[{ status: 503, body: '' }, 'site_unreachable'], [{ status: 404, body: '' }, 'post_gone'], [{ status: 410, body: '' }, 'post_gone'], [{ status: 200, body: '<error code="300" description="No such item"/>' }, 'post_gone'], [{ status: 200, body: '<error code="900" description="Unknown error"/>' }, 'site_unreachable'], [{ status: 200, body: '<error code="500" description="Request limit reached"/>' }, 'day_limit']]) {
      globalThis.__amenzb = site
      const handed = await electron.handlers.get('seasonal:enqueueNzb')(FROM_APP, { client: 'nzbget', url: 'http://127.0.0.1:6789', nzbUrl, apikey: 'my-secret', name: 'Show - 01' })
      const direct = await electron.handlers.get('seasonal:downloadNzbDirect')(FROM_APP, { nzbUrl, apikey: 'my-secret', provider: { host: '127.0.0.1', port: 9, tls: false }, destDir: userData })
      assert.deepEqual([handed.ok, handed.reason, direct.ok, direct.reason], [false, reason, false, reason], JSON.stringify(site))
      assert.ok(!JSON.stringify([handed, direct]).includes('my-secret'), 'the key is in no answer')
    }
    // The app itself refusing has no such reason.
    const refused = await electron.handlers.get('seasonal:enqueueNzb')(FROM_APP, { client: 'sabnzbd', url: 'http://127.0.0.1:8080', nzbContent: makePost({ size: 2_000, parts: 1, seed: 3 }).nzb, name: 'Show - 01' })
    assert.deepEqual([refused.ok, refused.reason], [false, undefined])
  }

  // A pack taken by hand in which no video can be told to be the asked episode: the built-in downloader saved the largest one as it.
  // Nothing is fetched and the answer says so. A film beside its opening and a sample is one video, and is taken.
  {
    const release = makePost({ name: 'Film.mkv', size: 20_000, parts: 2, seed: 41 })
    const fake = await startFakeServer({ articles: release.articles, user: 'viewer', pass: 'right' })
    const provider = { host: '127.0.0.1', port: fake.port, tls: false, connections: 1, user: 'viewer', pass: 'right' }
    const destDir = mkdtempSync(join(userData, 'unclear-'))
    const post = (names, bytes = 900) => `<nzb>${names.map((name, i) => name === 'Film.mkv' ? /<file[\s\S]*<\/file>/.exec(release.nzb)[0] : `<file poster="p" date="1" subject="[1/1] - &quot;${name}&quot; yEnc (1/1)"><groups><group>a.b</group></groups><segments><segment bytes="${bytes + i}" number="1">u${i}@x</segment></segments></file>`).join('')}</nzb>`
    const take = (names, more = {}, bytes) => electron.handlers.get('seasonal:downloadNzbDirect')(FROM_APP, { nzbContent: post(names, bytes), provider, destDir, selection: { episodes: [3], ...more } })
    for (const names of [['[G] Show - 25.mkv', '[G] Show - 26.mkv'], ['abc.mkv', 'def.mkv', 'setup.exe']]) {
      const result = await take(names)
      assert.deepEqual([result.ok, result.reason], [false, 'episode_unclear'], names.join())
    }
    // Two parts of a film, or two versions: neither is the whole film for sure. Episodes are never told by size.
    assert.equal((await take(['Film.mkv', 'Film CD2.mkv'], { isFilm: true }, 15_000)).reason, 'episode_unclear')
    assert.equal((await take(['Film.mkv', 'Film - Making of.mkv'])).reason, 'episode_unclear')
    assert.equal(fake.stats.connections, 0)
    assert.deepEqual(readdirSync(destDir), [])
    const withExtras = await take(['Film - Making of.mkv', 'Film.mkv', 'Film - Interview.mkv'], { isFilm: true })
    assert.deepEqual([withExtras.ok, withExtras.path && withExtras.path.endsWith('Film.mkv')], [true, true], JSON.stringify(withExtras))
    rmSync(withExtras.path)
    const film = await take(['Film.mkv', 'Film - NCOP.mkv', 'Film-sample.mkv'])
    await fake.close()
    assert.deepEqual([film.ok, film.path && film.path.endsWith('Film.mkv')], [true, true], JSON.stringify(film))
  }

  // The built-in Usenet download through the window's channel, against a local fake server: progress reaches the window under the
  // download's id, cancel stops it and leaves the folder empty, and no download folder is said in words.
  {
    const download = electron.handlers.get('seasonal:downloadNzbDirect')
    const cancel = electron.handlers.get('seasonal:cancelNzbDirect')
    assert.ok(cancel, 'the cancel channel is registered')
    const release = makePost({ size: 200_000, parts: 4, seed: 11 })
    const account = { user: 'viewer', pass: 'right' }
    const sent = []
    page.listener = (channel, payload) => sent.push({ channel, payload })
    const event = FROM_APP

    const fake = await startFakeServer({ articles: release.articles, ...account })
    const provider = { host: '127.0.0.1', port: fake.port, tls: false, connections: 2, ...account }
    const done = mkdtempSync(join(userData, 'done-'))
    const ok = await download(event, { id: 'dl-1', nzbContent: release.nzb, provider, destDir: done })
    assert.equal(ok.ok, true, JSON.stringify(ok))
    assert.ok(readFileSync(ok.path).equals(release.data))
    const progress = sent.filter((s) => s.channel === 'seasonal:nzbProgress' && s.payload.id === 'dl-1').map((s) => s.payload)
    assert.ok(progress.length >= 1, 'progress reached the window')
    assert.equal(progress.at(-1).received, progress.at(-1).total, 'the last update is the whole file')

    const noFolder = await download(event, { id: 'dl-2', nzbContent: release.nzb, provider, destDir: '' })
    assert.equal(noFolder.reason, 'no_folder')
    await fake.close()

    const slow = await startFakeServer({ articles: release.articles, ...account, delayMs: 200 })
    const cancelled = mkdtempSync(join(userData, 'cancel-'))
    sent.length = 0
    page.listener = (channel, payload) => { if (payload?.id === 'dl-3') { cancel({ sender: { send: () => {} } }, 'dl-3'); cancel(FROM_APP, 'dl-3') } }
    const running = download(FROM_APP,
      { id: 'dl-3', nzbContent: release.nzb, provider: { ...provider, port: slow.port, connections: 1 }, destDir: cancelled })
    const stopped = await running
    await slow.close()
    assert.equal(stopped.reason, 'aborted', JSON.stringify(stopped))
    assert.deepEqual(readdirSync(cancelled), [], 'a cancelled download leaves no file and no .part')
    assert.equal(await cancel(FROM_APP, 'dl-3'), false, 'a finished download is no longer cancellable')
  }

  // One built-in download at a time (an account allows a fixed number of connections): the others wait, one asked for by hand goes before
  // an automatic one, and one stopped while it waits never starts. A page that is loaded again stops its own, and the record says so.
  {
    const { EventEmitter } = await import('node:events')
    const download = electron.handlers.get('seasonal:downloadNzbDirect')
    const release = makePost({ size: 60_000, parts: 8, seed: 21 })
    const account = { user: 'viewer', pass: 'right' }
    const fake = await startFakeServer({ articles: release.articles, ...account, delayMs: 40 })
    const provider = { host: '127.0.0.1', port: fake.port, tls: false, connections: 1, ...account }
    const order = []
    page.listener = (_channel, p) => { if (p.id) order.push(`${p.waiting ? 'waits' : p.received ? 'runs' : 'starts'} ${p.id}`) }
    const destDir = mkdtempSync(join(userData, 'turns-'))
    const start = (id, more = {}) => download(FROM_APP, { id, nzbContent: release.nzb, provider, destDir, ...more })
    const said = async (line) => { for (let i = 0; i < 2000 && !order.includes(line); i++) await new Promise((resolve) => setTimeout(resolve, 5)) }
    const all = []
    for (const [id, more, line] of [['one', {}, 'runs one'], ['auto', { automatic: true }, 'waits auto'], ['stopped', {}, 'waits stopped'], ['hand', {}, 'waits hand']]) {
      all.push(start(id, more))
      await said(line)
    }
    electron.handlers.get('seasonal:cancelNzbDirect')(FROM_APP, 'stopped')
    const results = await Promise.all(all)
    assert.deepEqual(results.map((r) => r.ok || r.reason), [true, true, 'aborted', true])
    const firsts = order.filter((line, i) => line.startsWith('runs') && order.indexOf(line) === i)
    assert.deepEqual(firsts, ['runs one', 'runs hand', 'runs auto'])
    assert.ok(order.lastIndexOf('runs one') < order.indexOf('runs hand') && order.lastIndexOf('runs hand') < order.indexOf('runs auto'), 'never two at once')
    assert.equal(readdirSync(destDir).length, 3)

    Object.assign(page, Object.fromEntries(['on', 'emit'].map((name) => [name, EventEmitter.prototype[name]])))
    call('seasonal:upsertGrab', { anilistId: 71, episode: 1, status: 'queued', usenetJob: 'cut' })
    const cut = start('cut')
    await said('runs cut')
    page.emit('did-navigate')
    assert.equal((await cut).reason, 'aborted')
    assert.equal(readdirSync(destDir).length, 3, 'nothing unfinished is left')
    assert.deepEqual([flags(71, 1).grabStatus, flags(71, 1).grabUsenetJob], ['failed', null])
    // Closed while one ran: the next start of the app reads the same from the record.
    call('seasonal:upsertGrab', { anilistId: 71, episode: 1, status: 'downloading', usenetJob: 'older' })
    const next = await import('./ledger.js?next-start')
    assert.deepEqual([next.getGrab(71, 1).status, next.getGrab(71, 1).detail, next.isClaimed(71, 1)], ['failed', { cause: 'usenet_interrupted' }, false])
    call('seasonal:dismissGrab', { anilistId: 71, episode: 1 })
    await fake.close()
  }

  // What a closed app left half written goes at the next start: only the very file that was noted as it was made.
  {
    const { createUnfinishedFiles } = await import('./unfinishedFiles.js')
    const list = join(mkdtempSync(join(userData, 'left-')), 'usenet-unfinished.json')
    const folder = mkdtempSync(join(userData, 'half-'))
    const [mine, replaced, finished, viewers] = ['mine.mkv.part', 'replaced.mkv.part', 'finished.mkv.part', 'viewers.mkv.part'].map((name) => join(folder, name))
    const before = createUnfinishedFiles(() => list)
    for (const file of [mine, replaced, finished]) {
      writeFileSync(file, 'half')
      await before.made(file)
    }
    writeFileSync(mine, 'half and more')
    fs.renameSync(finished, join(folder, 'finished.mkv'))
    await before.over([finished])
    // Another program put its own file at that name since.
    writeFileSync(join(folder, 'new'), 'not ours')
    rmSync(replaced)
    fs.renameSync(join(folder, 'new'), replaced)
    writeFileSync(viewers, 'somebody else downloads this')
    assert.equal(await createUnfinishedFiles(() => list).clean(), 1)
    assert.deepEqual(readdirSync(folder).sort(), ['finished.mkv', 'replaced.mkv.part', 'viewers.mkv.part'])
    assert.deepEqual(JSON.parse(readFileSync(list, 'utf8')).files, [])
  }

  // NZBGet answers a hand-over with the job's number. Any other answer is a refusal, never a job that is then waited for.
  {
    const hand = async (answer) => {
      globalThis.__nzbget = answer
      return electron.handlers.get('seasonal:enqueueNzb')(FROM_APP, { client: 'nzbget', url: 'http://127.0.0.1:6789', nzbContent: makePost({ size: 2_000, parts: 1, seed: 3 }).nzb, name: 'Show - 01' })
    }
    assert.deepEqual(await hand({ result: 42 }), { ok: true, id: '42' })
    for (const answer of [{ result: 0 }, { result: -1 }, { result: true }, { result: null }, {}]) assert.equal((await hand(answer)).ok, false, JSON.stringify(answer))
  }

  // An episode's record had no age: a row nothing touches (a show that left the lists; a row beyond the newest 100, which are
  // the only ones compared with the downloads) claimed its episode for good (audit row A38). After 60 days it claims nothing,
  // and it is dropped when the record is next loaded.
  {
    const { pruneLedger, GRAB_ROW_MAX_AGE_MS } = await import('./ledger.js')
    const clock = Date.now
    await call('seasonal:upsertGrab', { anilistId: 51, episode: 1, status: 'ready', hash: '5a'.repeat(20) })
    await call('seasonal:upsertGrab', { anilistId: 51, episode: 2, status: 'failed', reason: 'no_result' })
    assert.equal(flags(51, 1).claimedEpisode, true)
    try {
      Date.now = () => clock() + GRAB_ROW_MAX_AGE_MS - 60_000
      assert.equal(flags(51, 1).claimedEpisode, true, 'within 60 days the row still claims its episode')
      Date.now = () => clock() + GRAB_ROW_MAX_AGE_MS + 60_000
      assert.equal(flags(51, 1).claimedEpisode, false, 'after 60 days untouched it claims nothing: the episode is looked at again')
      assert.equal(flags(51, 1).grabStatus, 'ready', 'the row is still there until the record is loaded again')
      pruneLedger(Date.now())
      assert.deepEqual([flags(51, 1).grabStatus, flags(51, 2).grabStatus], [null, null], 'then both old rows are dropped')
    } finally { Date.now = clock }
    // A row that is touched starts its age again.
    await call('seasonal:upsertGrab', { anilistId: 51, episode: 3, status: 'ready', hash: '5b'.repeat(20) })
    try {
      Date.now = () => clock() + GRAB_ROW_MAX_AGE_MS - 60_000
      await call('seasonal:upsertGrab', { anilistId: 51, episode: 3, status: 'ready', hash: '5b'.repeat(20), title: 'seen again' })
      Date.now = () => clock() + GRAB_ROW_MAX_AGE_MS + 60_000
      assert.equal(flags(51, 3).claimedEpisode, true)
    } finally { Date.now = clock }
    await call('seasonal:dismissGrab', { anilistId: 51, episode: 3 })
  }

  // The record is there but cannot be read when the app starts (another program holds it): nothing is written over it, and what it says and what was recorded meanwhile both stand once it can be read.
  {
    const file = join(ledgerDir, 'ledger.json')
    const read = fs.readFileSync
    const rawOf = (path) => read(path, 'utf8')
    /** Until `letGo`, a file can be replaced but not read. */
    const holdBack = (path) => {
      fs.readFileSync = (name, ...rest) => { if (name === path) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return read(name, ...rest) }
      syncBuiltinESMExports()
    }
    const letGo = () => { fs.readFileSync = read; syncBuiltinESMExports() }
    const kept = { seenHashes: {}, seenFor: {}, stuckHashes: {}, seenGuids: {}, grabs: { '61:1': { anilistId: 61, episode: 1, status: 'ready', hash: '6a'.repeat(20), updatedAt: Date.now() }, '61:4': { anilistId: 61, episode: 4, status: 'failed', updatedAt: Date.now() } },
      declined: { '61:2': { at: Date.now(), reason: 'deleted' }, '61:3': { at: Date.now(), reason: 'deleted' } } }
    writeFileSync(file, JSON.stringify(kept))
    holdBack(file)
    const late = await import('./ledger.js?held-at-start')
    assert.equal(late.ledgerUnread(), true)
    late.upsertGrab({ anilistId: 61, episode: 5, status: 'queued', hash: '6b'.repeat(20) })
    late.declineGrab(61, 1, 'deleted')
    late.undeclineGrab(61, 3)
    late.dismissGrab(61, 4)
    assert.equal(rawOf(file), JSON.stringify(kept), 'nothing was written')
    letGo()
    assert.equal(late.ledgerUnread(), false)
    assert.deepEqual([late.isDeclined(61, 2), late.isDeclined(61, 1), late.isDeclined(61, 3)], [true, true, false], 'not wanted before, not wanted meanwhile, wanted again meanwhile')
    assert.deepEqual([late.getGrab(61, 1), late.getGrab(61, 4), late.getGrab(61, 5).status], [null, null, 'queued'])
    late.markSeen({ infoHash: '6c'.repeat(20) })
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8')).declined).sort(), ['61:1', '61:2'])
    // A damaged record is set aside before a new one is written.
    writeFileSync(file, '{"declined": {"61:2"')
    const damaged = await import('./ledger.js?damaged')
    damaged.declineGrab(61, 9)
    const aside = readdirSync(ledgerDir).filter((name) => name.startsWith('ledger.json.unreadable-'))
    assert.deepEqual(aside.map((name) => readFileSync(join(ledgerDir, name), 'utf8')), ['{"declined": {"61:2"'])

    // A record as the versions before a show's own numbers wrote it: of a show with an episode 0 by AniList's count, one too high. Once
    // the show is known to have one, episode 5 is the one that is there and 6 is free; no later start moves it again.
    const at = Date.now()
    const row = (anilistId, episode, title, status = 'ready') => ({ anilistId, episode, title, status, hash: `${anilistId}x${episode}`, updatedAt: at, firstAttemptAt: at })
    writeFileSync(file, JSON.stringify({
      seenHashes: { '146065x6': at, '146065x5': at }, seenFor: { '146065x6': { '146065:6': at }, '146065x5': { '146065:5': at } }, stuckHashes: {}, seenGuids: {},
      grabs: { '146065:5': row(146065, 5, '[Group] Some Show - 04 (1080p)'), '146065:6': row(146065, 6, '[Group] Some Show - 05 (1080p)'), '61:6': row(61, 6, '[Group] Other - 06 (1080p)') },
      declined: { '146065:3': { at, reason: 'deleted' } }
    }))
    const old = await import('./ledger.js?by-the-count')
    assert.equal(old.countFromZero({ ids: [146065], served: true }), true)
    const claimed = (from, id) => [2, 3, 4, 5, 6].filter((ep) => from.isClaimed(id, ep))
    assert.deepEqual([claimed(old, 146065), claimed(old, 61)], [[4, 5], [6]])
    assert.deepEqual([old.isDeclined(146065, 2), old.isDeclined(146065, 3)], [true, false])
    assert.deepEqual([5, 6].map((episode) => old.isSeenHash('146065x6', { anilistId: 146065, episode })), [true, false])
    old.pruneGrabsByProgress({ 146065: 4 }) // 0 to 4 watched
    const later = await import('./ledger.js?by-the-count-later')
    assert.equal(later.countFromZero({ ids: [146065], served: true }), false)
    assert.deepEqual(claimed(later, 146065), [5])

    // The day's count of an indexer's downloads: counted on, never started again from nothing and written over.
    const { USENET_INDEXERS, indexerUseDay } = await import('../../../../common/modules/seasonal/grab/usenetIndexers.js')
    const [id] = Object.keys(USENET_INDEXERS)
    const stop = USENET_INDEXERS[id].stop.nzb
    const usageFile = join(ledgerDir, 'indexer-usage.json')
    const counted = JSON.stringify({ day: indexerUseDay(Date.now()), used: { [id]: { api: 0, nzb: stop - 1 } } })
    writeFileSync(usageFile, counted)
    holdBack(usageFile)
    const { indexerBudget } = await import('./newznab.js?held')
    assert.equal(indexerBudget.take(id, 'nzb'), true)
    assert.equal(rawOf(usageFile), counted)
    letGo()
    assert.deepEqual([indexerBudget.take(id, 'nzb'), indexerBudget.take(id, 'nzb')], [true, false])
  }

  console.log(`ipc selftest ok (${electron.handlers.size} handlers, ${invoked.length} preload channels, built-in download progress and cancel)`)
} finally {
  rmSync(userData, { recursive: true, force: true })
}
