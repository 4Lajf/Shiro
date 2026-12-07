/**
 * Wiring check for the seasonal IPC surface.
 *
 * Loads the real `ipc.js` against a stub `electron` module and registers its handlers. It checks that every channel the preload bridge invokes has a handler here.
 *
 * Run: node --experimental-default-type=module electron/src/main/seasonal/ipc.selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const userData = mkdtempSync(join(tmpdir(), 'shiru-ipc-selftest-'))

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
        res.statusCode = 404
        res.headers = {}
        req.emit('response', res)
        setImmediate(() => res.emit('end'))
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
    res.statusCode = 404
    res.statusMessage = 'Not Found'
    setImmediate(() => {
      cb(res)
      setImmediate(() => res.emit('end'))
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
    assert.deepEqual(only.answer, { ok: false, error: 'This Usenet download holds only programs or scripts, which Shiru never downloads.' })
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
      assert.deepEqual(await enqueue(FROM_APP, { ...client, nzbContent }), { ok: false, error: "This Usenet download couldn't be read." })
      assert.deepEqual(await enqueue(FROM_APP, { ...client, nzbContent, selection: { files: ['a.mkv'] } }), { ok: false, error: "This Usenet download couldn't be read." })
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

  console.log(`ipc selftest ok (${electron.handlers.size} handlers, ${invoked.length} preload channels, built-in download progress and cancel)`)
} finally {
  rmSync(userData, { recursive: true, force: true })
}
