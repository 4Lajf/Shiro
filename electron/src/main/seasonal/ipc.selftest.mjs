/**
 * Wiring check for the seasonal IPC surface.
 *
 * Loads the real `ipc.js` against a stub `electron` module, registers its handlers, and
 * invokes every provider handler with the network answering 404. Each one must come back
 * with that transport error, not with a ReferenceError: a handler that calls a provider
 * it never imported fails exactly the same way in the packaged app, and its `catch`
 * hides the cause behind `{ ok: false }`. A provider once shipped like that.
 *
 * It also checks that every channel the preload bridge invokes has a handler here.
 *
 * Run: node --experimental-default-type=module electron/src/main/seasonal/ipc.selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
    req.abort = () => {}
    req.write = () => {}
    req.end = () => {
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
const hook = `
export async function resolve (specifier, context, next) {
  if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(stubUrl)} }
  return next(specifier, context)
}
`
register('data:text/javascript,' + encodeURIComponent(hook))

// No real request may leave the process even if a provider bypasses electron.net.
globalThis.fetch = async () => { throw new Error('stub network: fetch disabled') }

const electron = await import(stubUrl)
const { registerSeasonalIpc } = await import('./ipc.js')

try {
  registerSeasonalIpc({ seasonal: {} })

  // Every channel the renderer can invoke must be registered.
  const preload = readFileSync(join(here, '..', '..', 'preload', 'preload.js'), 'utf8')
  const invoked = [...preload.matchAll(/ipcRenderer\.invoke\('(seasonal:[^']+)'/g)].map(m => m[1])
  assert.ok(invoked.length > 10, 'preload seasonal channels were found')
  const missing = invoked.filter(channel => !electron.handlers.has(channel))
  assert.deepEqual(missing, [], 'preload invokes channels with no handler')

  /** Provider handlers with arguments that reach the network. */
  const calls = {
    'seasonal:searchNyaa': ['Frieren', {}],
    'seasonal:searchNyaaTop': ['Frieren', {}],
    'seasonal:searchNyaaFirstHit': [['Frieren'], {}],
    'seasonal:fetchNyaaRss': [{}],
    'seasonal:searchAnimetosho': [{ q: 'Frieren' }],
    // Anime Tosho NEW's Torznab route by MAL id: a separate call below (object keys are unique).
    'seasonal:searchNewznab': [{ q: 'Frieren', apikey: 'selftest' }],
    // The user's own indexer: an https base and its caps, through the same budgeted client.
    'seasonal:newznabCaps': [{ indexer: { id: 'custom:example.org', baseUrl: 'https://example.org', limits: { api: 10, nzb: 1 } }, apikey: 'selftest' }],
    'seasonal:toshoMirrors': ['https://animetosho.org/view/selftest'],
    'seasonal:toshoByHash': [['0123456789abcdef0123456789abcdef01234567']],
    'seasonal:toshoHashRecord': ['https://feed.animetosho.net/json?show=torrent&hash=0123456789abcdef0123456789abcdef01234567'],
    'seasonal:nyaaExists': ['https://nyaa.si/view/1']
  }
  for (const [channel, args] of Object.entries(calls)) {
    const handler = electron.handlers.get(channel)
    assert.ok(handler, `${channel} is registered`)
    let result
    try {
      result = await handler({}, ...args)
    } catch (error) {
      result = { thrown: error }
    }
    const message = String(result?.thrown?.message || result?.error || '')
    assert.doesNotMatch(message, /is not defined|ReferenceError|is not a function/, `${channel} handler is wired: ${message}`)
    assert.ok(!result?.thrown, `${channel} handler resolves instead of throwing`)
  }

  // The Torznab route and the deletion check reach their hosts through electron.net too.
  const torznab = await electron.handlers.get('seasonal:searchAnimetosho')({}, { torznab: true, malId: 52991, episode: 1 })
  assert.doesNotMatch(String(torznab?.error || ''), /is not defined|ReferenceError|is not a function/)
  assert.ok(electron.requests.some(url => url.startsWith('https://feed.animetosho.net/api?t=tvsearch&malid=52991')), 'torznab requested its host')
  const exists = await electron.handlers.get('seasonal:nyaaExists')({}, 'https://nyaa.si/view/1')
  assert.deepEqual(exists, { ok: true, status: 404, error: null }, 'the deletion check reports the status nyaa answered')

  // The dropped extended sources (TsukiHime, Torrentio) are gone the same way.
  for (const channel of ['seasonal:searchTorrentio', 'seasonal:searchTsukihime']) {
    assert.equal(electron.handlers.has(channel), false, `the removed ${channel} channel stays unregistered`)
  }
  assert.ok(!electron.requests.some(url => /torrentio|tsukihime/i.test(url)), 'nothing asks TsukiHime or Torrentio')
  // Tokyo Toshokan is no longer a source: nothing may register or invoke its channel.
  assert.equal(electron.handlers.has('seasonal:searchTokyoTosho'), false, 'the removed Tokyo Toshokan channel stays unregistered')
  assert.ok(!electron.requests.some(url => /tokyotosho/i.test(url)), 'nothing asks Tokyo Toshokan')

  console.log(`ipc selftest ok (${electron.handlers.size} handlers, ${invoked.length} preload channels)`)
} finally {
  rmSync(userData, { recursive: true, force: true })
}
