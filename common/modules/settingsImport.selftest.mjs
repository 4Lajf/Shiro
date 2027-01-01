// Loading a backup on another kind of device: who is said to need a key there. The module with a stand-in for the app around it.
//
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/settingsImport.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { makeBackup } from './settingsSecrets.js'

/** Settings every backup has: with fewer it is none. */
const BASE = Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`setting${n}`, n]))
const source = (code) => `data:text/javascript,${encodeURIComponent(code)}`
const stubs = {
  '@/modules/cache.js': source('export const caches = { GENERAL: 1, EXTENSIONS: 2 }; export const cache = globalThis.__device.cache'),
  '@/modules/util.js': source(`export const defaults = ${JSON.stringify(BASE)}`),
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
  await applyImportedSettingsBackup({ ...BASE, ...JSON.parse(JSON.stringify(makeBackup(onThePc))) }, { reload: false })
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
  await Promise.race([applyImportedSettingsBackup({ ...BASE, theme: 'dark' }), new Promise((resolve) => setTimeout(resolve, 5000))])
  clearInterval(change)
  assert.deepEqual([stored.theme, reloaded, Date.now() - from < 4500], ['dark', 1, true])
}
delete globalThis.location

// What belongs to one device stays with it, also where an older backup still carries it.
{
  let stored
  let written
  globalThis.__device = { supports: {}, cache: { getEntry: (_, key) => (key === 'settings' ? stored : null), write: async (_, __, value) => { written = value } } }
  const { applyImportedSettingsBackup } = await import('./settingsImport.js?places')
  const load = async (backup, here) => {
    stored = structuredClone(here)
    await applyImportedSettingsBackup({ ...BASE, ...JSON.parse(JSON.stringify(backup)) }, { reload: false })
    assert.deepEqual(stored, here, 'the settings in use are not touched')
    return written
  }
  const there = {
    torrentPathNew: 'E:\\Old\\', downloadFolderAsked: true, playerAudioDevice: 'wasapi/{old}', playerCustomShaders: ['old.glsl'],
    remoteServer: { url: 'http://nas.example:5005', username: 'PLAIN-user', password: 'PLAIN-pass', wakeUrl: 'http://wake.example/PLAIN' },
    seasonal: { autoGrab: true, resolution: '720', downloadPath: 'E:\\Auto\\', usenet: { enabled: true, client: 'nzbget', clientUrl: 'http://127.0.0.1:6789', category: 'old', provider: { host: 'news.example' } } }
  }
  const made = makeBackup(there)
  for (const place of ['Old', 'Auto', 'wasapi', 'glsl', 'PLAIN', 'downloadFolderAsked']) assert.equal(JSON.stringify(made).includes(place), false, place)
  const here = {
    torrentPathNew: 'D:\\New\\', downloadFolderAsked: true, playerAudioDevice: 'wasapi/{new}', playerCustomShaders: ['new.glsl'],
    seasonal: { autoGrab: false, downloadPath: 'D:\\Mine\\', usenet: { client: 'sabnzbd', clientUrl: 'http://192.168.1.5:8080', clientApiKey: 'MINE', category: 'mine', provider: { host: '' } } }
  }
  for (const [name, backup] of [['new', made], ['older', there]]) {
    const all = await load(backup, here)
    for (const key of ['torrentPathNew', 'downloadFolderAsked', 'playerAudioDevice', 'playerCustomShaders']) assert.deepEqual(all[key], here[key], `${name}: ${key}`)
    assert.equal('remoteServer' in all, false, name)
    assert.deepEqual([all.seasonal.downloadPath, all.seasonal.autoGrab, all.seasonal.resolution], ['D:\\Mine\\', true, '720'], name)
    const { client, clientUrl, clientApiKey, category, enabled, provider } = all.seasonal.usenet
    assert.deepEqual([client, clientUrl, clientApiKey, category], ['sabnzbd', 'http://192.168.1.5:8080', 'MINE', 'mine'], `${name}: the download program here`)
    assert.deepEqual([enabled, provider.host], [true, 'news.example'], name)
    // A device that has none of it takes no folder of another one, is asked for its own, and takes the download program.
    const fresh = await load(backup, {})
    assert.deepEqual(['torrentPathNew' in fresh, 'downloadFolderAsked' in fresh, 'downloadPath' in fresh.seasonal, fresh.seasonal.usenet.clientUrl], [false, false, false, 'http://127.0.0.1:6789'], name)
  }
  const elsewhere = structuredClone(made)
  elsewhere.seasonal.usenet.clientUrl = 'http://nas.example:6789'
  const moved = (await load(elsewhere, here)).seasonal.usenet
  assert.deepEqual([moved.clientUrl, moved.clientApiKey], ['http://nas.example:6789', undefined], 'a program on another computer is taken, without the key of the one here')
  assert.deepEqual((await load({ volume: 1 }, here)).seasonal, here.seasonal, 'a backup without them changes nothing of them')
}

// Another file, a nearly empty one or a damaged one is refused and nothing is written. What a real one does not name stays as it is here.
{
  const here = { ...BASE, setting1: 'mine', newer: 'kept', torboxApiKey: 'MINE', settingsMovesDone: ['one'], seasonal: { autoGrab: true, newer: 5 }, extensionsNew: { 'gh:a/one': { enabled: true } } }
  let written = null
  globalThis.__device = { supports: {}, cache: { getEntry: (_, key) => (key === 'settings' ? here : null), write: async (_, __, value) => { written = value } } }
  const { applyImportedSettingsBackup } = await import('./settingsImport.js?refused')
  const load = (given) => applyImportedSettingsBackup(given, { reload: false })
  const wrong = Object.fromEntries(Object.keys(BASE).map((key) => [key, 'text']))
  for (const other of [{ name: 'some-package', version: '1.0.0' }, {}, { setting1: 1, setting2: 2 }, wrong]) await assert.rejects(load(other), JSON.stringify(other))
  assert.equal(written, null)
  await load({ ...BASE, setting1: 7, setting2: 'damaged', setting10: 1, seasonal: { autoGrab: false } }).catch(() => {})
  assert.equal(written, null, 'nine good ones are too few')
  await load({ ...BASE, setting1: 7, seasonal: { autoGrab: false } })
  assert.deepEqual([written.setting1, written.newer, written.torboxApiKey, written.seasonal, written.extensionsNew], [7, 'kept', 'MINE', { autoGrab: false, newer: 5 }, here.extensionsNew])
  assert.equal('settingsMovesDone' in written, false, 'a backup from before the one-time changes still gets them')
}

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
