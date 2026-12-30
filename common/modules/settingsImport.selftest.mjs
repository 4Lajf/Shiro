// Loading a backup on another kind of device: who is said to need a key there. The module with a stand-in for the app around it.
//
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/settingsImport.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { makeBackup } from './settingsSecrets.js'

const source = (code) => `data:text/javascript,${encodeURIComponent(code)}`
const stubs = {
  '@/modules/cache.js': source('export const caches = { GENERAL: 1, EXTENSIONS: 2 }; export const cache = globalThis.__device.cache'),
  '@/modules/util.js': source('export const defaults = {}'),
  '@/modules/bridge.js': source('export const LOCAL_INDEX = { getStatus: () => globalThis.__device.askIndex?.() }'),
  '@/modules/themes.js': source('export const VALID_PRESET_THEMES = new Set()'),
  '@/modules/support.js': source('export const SUPPORTS = globalThis.__device.supports')
}
register(source(`const stubs = ${JSON.stringify(stubs)}; export async function resolve (name, context, next) { const at = new URL(context.parentURL || 'file:///').search; if (stubs[name]) return { shortCircuit: true, url: stubs[name] + '%0A//' + at.slice(1) }; return next(name, context) }`))

const onThePc = { theme: 'dark', rssFeedsNew: [['Mine', 'https://t.example/rss?apikey=PLAIN-5'], ['Open', 'https://o.example/rss?q=a']], trackers: ['https://t.example/announce?passkey=PLAIN-6', 'https://u.example/announce?passkey=PLAIN-7', 'udp://o.example:80/announce'], torboxApiKey: 'PLAIN-1', syncplayServerPasswords: { host: 'PLAIN-2' }, seasonal: { usenet: { clientApiKey: 'PLAIN-3' } }, extensionsNew: { 'gh:a/finder': { settings: { apiKey: 'PLAIN-4' } }, 'https://index.example.org/k3Yq8Zt1WmP0aB7c/finder': { enabled: true, settings: {} } } }
for (const [device, supports, usenet, app] of [['PC', {}, true, ['TorBox', 'Syncplay']], ['phone or TV', { isAndroid: true }, false, ['TorBox']], ['webOS', { isWebOS: true }, false, ['TorBox']]]) {
  const kept = new Map()
  let written = null
  globalThis.sessionStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) }
  globalThis.__device = { supports, cache: { getEntry: () => ({}), write: async (_, __, value) => { written = value } } }
  const { applyImportedSettingsBackup, takeLostKeys } = await import(`./settingsImport.js?${encodeURIComponent(device)}`)
  await applyImportedSettingsBackup(JSON.parse(JSON.stringify(makeBackup(onThePc))), { reload: false })
  assert.deepEqual(takeLostKeys(), { extensions: ['finder'], usenet, app, unnamed: 1, feeds: 1, trackers: 2 }, device)
  assert.deepEqual(takeLostKeys(), { extensions: [], usenet: false, app: [], unnamed: 0, feeds: 0, trackers: 0 }, 'said once')
  assert.equal(JSON.stringify(written).includes('PLAIN') || JSON.stringify(written).includes('k3Yq') || 'keysLeftOut' in written, false)
}

// An index that takes its time, or never answers: until the reload the app goes on with its old settings and writes all of them with
// every change. The backup comes after the last of these.
for (const [n, askIndex] of [() => new Promise((resolve) => setTimeout(resolve, 300, { config: {} })), () => new Promise(() => {}), () => Promise.reject(new Error('gone'))].entries()) {
  let stored = { theme: 'light' }
  let reloaded = 0
  globalThis.__device = { supports: {}, askIndex, cache: { getEntry: (_, key) => (key === 'settings' ? stored : null), write: async (_, __, value) => { stored = value } } }
  const { applyImportedSettingsBackup } = await import(`./settingsImport.js?slow-${n}`)
  globalThis.location = { reload () { reloaded++; clearInterval(change) } }
  const change = setInterval(() => { stored = { theme: 'light', volume: Math.random() } }, 50)
  const from = Date.now()
  await Promise.race([applyImportedSettingsBackup({ theme: 'dark' }), new Promise((resolve) => setTimeout(resolve, 5000))])
  clearInterval(change)
  assert.deepEqual([stored.theme, reloaded, Date.now() - from < 4500], ['dark', 1, true])
}
delete globalThis.location

{
  const { lostKeysMessage } = await import('./settingsImport.js?message')
  const none = { extensions: [], usenet: false, app: [], unnamed: 0, feeds: 0, trackers: 0 }
  assert.equal(lostKeysMessage(none).title, '')
  assert.equal(lostKeysMessage({ ...none, usenet: true }).title, 'Usenet needs its key again')
  assert.equal(lostKeysMessage({ ...none, unnamed: 2 }).title, '2 extensions have to be added again')
  assert.equal(lostKeysMessage({ ...none, feeds: 1 }).title, 'An RSS feed needs its key again')
  assert.equal(lostKeysMessage({ ...none, trackers: 2 }).title, '2 trackers need their keys again')
  assert.equal(lostKeysMessage({ ...none, app: ['TorBox'], feeds: 1, trackers: 1 }).title, 'Need their keys again: TorBox, 1 RSS feed, 1 tracker')
  assert.equal(lostKeysMessage({ ...none, feeds: 1, trackers: 1 }).title, 'Need their keys again: 1 RSS feed, 1 tracker')
  assert.equal(lostKeysMessage({ ...none, extensions: ['An extension'] }).title, 'An extension needs its key again')
  assert.equal(lostKeysMessage({ ...none, extensions: ['An extension', 'An extension'] }).title, '2 extensions need their keys again')
  assert.equal(lostKeysMessage({ ...none, extensions: ['An extension', 'Finder'] }).title, 'Need their keys again: Finder, 1 extension')
  const both = lostKeysMessage({ extensions: ['Finder'], usenet: false, app: ['TorBox'], unnamed: 1 })
  assert.deepEqual([both.title, both.description.endsWith('An extension has to be added again.')], ['Need their keys again: Finder, TorBox', true])
}

console.log('settingsImport selftest passed')
