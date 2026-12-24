// A first download of the search index that fails is tried again later: the page's module and the real index server together, joined as
// electron/src/main/localIndex/index.js joins them, over six hours of a mocked clock. Each half passed its own test while together the
// background look for new episodes kept the retry from ever coming.
//
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/extensions/localIndexRetry.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { register } from 'node:module'
import { mock } from 'node:test'

const source = (code) => `data:text/javascript,${encodeURIComponent(code)}`
const stubs = {
  '@/modules/bridge.js': source('export const LOCAL_INDEX = globalThis.__test.bridge'),
  '@/modules/support.js': source('export const SUPPORTS = { isAndroid: false }'),
  '@/modules/settings.js': source('export const settings = globalThis.__test.settings'),
  '@/modules/cache.js': source('export const caches = { EXTENSIONS: 1 }; export const cache = globalThis.__test.cache'),
  '@/modules/extensions/manager.js': source('export const extensionManager = { activeWorkers: { value: {}, subscribe: (fn) => { fn({ ext: 1 }); return () => {} } }, updateExtensionSettings: async () => {} }'),
  '@/modules/networking.js': source('export const status = { subscribe: (fn) => { fn("online"); return () => {} } }'),
  '@/modules/remoteServer/client.js': source('export const remoteHostIndexUrl = { value: "", subscribe: (fn) => { fn(""); return () => {} } }'),
  '@/modules/remoteServer/protocol.js': source('export const isShiruCompanionMode = () => false; export const remoteServerConfigured = () => false'),
  comlink: source('export const proxy = (fn) => fn')
}
register(source(`const stubs = ${JSON.stringify(stubs)}; export async function resolve (name, context, next) { return stubs[name] ? { shortCircuit: true, url: stubs[name] } : next(name, context) }`))

const { createEmbeddedLocalIndexServer } = await import('../../../electron/src/main/localIndex/server.js')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-index-retry-'))
mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.parse('2026-12-24T10:00:00Z') })
const started = Date.now()
const tries = []
let sweeps = 0
const config = { enabled: false, extensionKey: '', port: 20_000 + (process.pid % 20_000), exposeMode: 'local', sourcesUrl: '', remoteIndexUrl: '' }
let onStatus = () => {}
let onProgress = () => {}
const server = createEmbeddedLocalIndexServer({
  dataDir: path.join(root, 'data'),
  seedDir: path.join(root, 'seed'),
  port: config.port,
  autoCatchup: true,
  buildMiss: async () => null,
  detectNetwork: () => ({}),
  onStatusChange: (status) => onStatus({ config, ...status }),
  fetchImpl: async (url) => {
    if (String(url).includes('anilist')) { sweeps++; return new Response('{"data":{"Page":{"pageInfo":{"hasNextPage":false},"airingSchedules":[]}}}') }
    if (String(url).includes('sources.json')) { tries.push(Math.round((Date.now() - started) / 60_000)); return new Response('busy', { status: 503 }) }
    return new Response('', { status: 404 })
  }
})
const status = () => ({ config: { ...config }, ...server.getStatus() })
globalThis.__test = {
  bridge: {
    supported: true,
    getStatus: async () => status(),
    onStatus: (fn) => { onStatus = fn },
    onProgress: (fn) => { onProgress = fn },
    onBuildRequest () {},
    syncExtension: async () => true,
    stop: async () => status(),
    configure: async (next) => {
      Object.assign(config, { enabled: next.enabled, extensionKey: next.extensionKey, sourcesUrl: next.sourcesUrl })
      server.setSourcesUrl(next.sourcesUrl)
      if (!server.getStatus().running) await server.start({ port: config.port, sourcesUrl: config.sourcesUrl })
      if (next.downloadSeed !== false && !server.getStatus().seedReady) server.downloadAndImportSeed({ onProgress: (progress) => onProgress(progress) }).catch(() => {})
      return status()
    }
  },
  cache: {
    getEntry: () => ({ ext: { id: 'ext', version: '1', settings: [{ key: 'indexUrl', type: 'text' }, { key: 'sourcesUrl', type: 'text', default: 'http://127.0.0.1:9/sources.json' }], setup: { localIndex: { indexSetting: 'indexUrl', sourcesSetting: 'sourcesUrl', defaultPort: config.port } } } }),
    cachedEntry: async () => 'code'
  },
  settings: { value: { extensionsNew: { ext: { enabled: true, setupDone: true, settings: {} } } }, subscribe (fn) { fn(this.value); return () => {} }, update (fn) { this.value = fn(this.value) } }
}

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)) }
try {
  const { initLocalIndexBridge } = await import('./localIndex.js')
  await initLocalIndexBridge()
  await settle()
  for (let minute = 0; minute < 6 * 60; minute++) { mock.timers.tick(60_000); await settle() }
  assert.ok(sweeps > 0, 'this device looks for new episodes meanwhile')
  // The failed download is counted and tried again, each time after a longer wait.
  const waits = tries.slice(1).map((minute, i) => minute - tries[i])
  assert.ok(tries.length >= 4 && tries.length <= 8, `tried at minutes ${tries}`)
  assert.ok(waits.slice(2).every((wait, i) => wait >= waits[i + 1]), `waits ${waits}`)
} finally {
  mock.timers.reset()
  await server.destroy()
  fs.rmSync(root, { recursive: true, force: true })
}
console.log(`localIndexRetry selftest passed (tried at minutes ${tries.join(', ')})`)
process.exit(0)
