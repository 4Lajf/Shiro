/**
 * Wiring check for the seasonal IPC surface.
 *
 * Loads the real `ipc.js` against a stub `electron` module and registers its handlers. It checks that every channel the preload bridge invokes has a handler here.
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
  assert.ok(invoked.length > 5, 'preload seasonal channels were found')
  const missing = invoked.filter(channel => !electron.handlers.has(channel))
  assert.deepEqual(missing, [], 'preload invokes channels with no handler')

  // The app searches nothing and checks no listing itself (owner 2026-11-02 "App relies only on the index API", 2026-11-03 "Finder
  // only in the API"): the main process has no search, existence, Anime Tosho or ledger-dump channel left.
  for (const channel of ['seasonal:searchNyaa', 'seasonal:searchAnimetosho', 'seasonal:nyaaExists', 'seasonal:toshoFind', 'seasonal:nzbManifest',
    'seasonal:toshoByHash', 'seasonal:toshoHashRecord', 'seasonal:toshoMirrors', 'seasonal:possiblyInaccurate', 'seasonal:getStatus', 'seasonal:getLedger']) {
    assert.equal(electron.handlers.has(channel), false, `the removed ${channel} channel stays unregistered`)
    assert.ok(!invoked.includes(channel), `the preload no longer invokes ${channel}`)
  }

  // The dropped extended sources (TsukiHime, Torrentio) and the app's own searches (owner 2026-11-02) are gone the same way.
  for (const channel of ['seasonal:searchTorrentio', 'seasonal:searchTsukihime', 'seasonal:searchNyaaTop', 'seasonal:searchNyaaFirstHit', 'seasonal:fetchNyaaRss', 'seasonal:newznabCaps', 'seasonal:searchNewznab']) {
    assert.equal(electron.handlers.has(channel), false, `the removed ${channel} channel stays unregistered`)
  }
  // Tokyo Toshokan is no longer a source: nothing may register or invoke its channel.
  assert.equal(electron.handlers.has('seasonal:searchTokyoTosho'), false, 'the removed Tokyo Toshokan channel stays unregistered')

  console.log(`ipc selftest ok (${electron.handlers.size} handlers, ${invoked.length} preload channels)`)
} finally {
  rmSync(userData, { recursive: true, force: true })
}
