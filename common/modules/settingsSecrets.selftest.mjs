import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_SEASONAL } from './seasonal/defaults.js'
import { hideSecrets, withoutSecrets, keepLocalSecrets, isSecretKey } from './settingsSecrets.js'

// A settings object as this device holds it: every secret filled with a value that must never leave the app.
const secrets = ['SECRET-syncplay', 'SECRET-extension', 'SECRET-client-key', 'SECRET-client-user', 'SECRET-amenzb', 'SECRET-provider-user', 'SECRET-provider-pass']
const local = {
  volume: 1,
  torrentPathNew: 'D:/Anime',
  syncplayUsername: 'viewer',
  syncplayServerPasswords: { 'my.server:8999': 'SECRET-syncplay' },
  extensionsNew: { someSource: { enabled: true, settings: { apiKey: 'SECRET-extension', strictMatching: true } } },
  seasonal: {
    ...DEFAULT_SEASONAL,
    usenet: {
      ...DEFAULT_SEASONAL.usenet,
      enabled: true,
      clientUrl: 'http://admin:SECRET-in-address@127.0.0.1:8080',
      clientApiKey: 'SECRET-client-key',
      clientUsername: 'SECRET-client-user',
      amenzbApiKey: 'SECRET-amenzb',
      provider: { ...DEFAULT_SEASONAL.usenet.provider, host: 'news.example.org', user: 'SECRET-provider-user', pass: 'SECRET-provider-pass' }
    }
  }
}

// The bug-report copy and the log: no secret value, everything else as it was.
const shown = hideSecrets(local)
assert.equal(JSON.stringify(shown).includes('SECRET'), false, JSON.stringify(shown))
assert.equal(shown.seasonal.usenet.provider.pass, '(hidden)')
assert.equal(shown.seasonal.usenet.provider.host, 'news.example.org')
assert.equal(shown.seasonal.usenet.clientUrl, 'http://127.0.0.1:8080')
assert.equal(shown.extensionsNew.someSource.settings.strictMatching, true)
assert.equal(shown.syncplayUsername, 'viewer')
assert.equal(shown.torrentPathNew, 'D:/Anime')
// A secret that is not filled in stays empty, so a report shows it was never set.
assert.equal(hideSecrets({ seasonal: DEFAULT_SEASONAL }).seasonal.usenet.amenzbApiKey, '')
assert.deepEqual(hideSecrets({ syncplayServerPasswords: {} }).syncplayServerPasswords, {})

// A backup: the secrets are left out, and nothing else is.
const backup = withoutSecrets(local)
for (const secret of secrets) assert.equal(JSON.stringify(backup).includes(secret), false, secret)
assert.equal('pass' in backup.seasonal.usenet.provider, false)
assert.equal(backup.seasonal.usenet.provider.host, 'news.example.org')
assert.equal(backup.seasonal.usenet.enabled, true)
assert.equal(backup.seasonal.resolution, DEFAULT_SEASONAL.resolution)
assert.equal(local.seasonal.usenet.provider.pass, 'SECRET-provider-pass', 'the settings in use are not touched')

// Loading that backup on a device keeps the device's own secrets and takes the backup's other settings.
const device = JSON.parse(JSON.stringify(local))
device.volume = 0.2
device.seasonal.usenet.provider.pass = 'DEVICE-pass'
device.seasonal.usenet.amenzbApiKey = ''
const loaded = keepLocalSecrets(backup, device)
assert.equal(loaded.volume, 1)
assert.equal(loaded.seasonal.usenet.provider.pass, 'DEVICE-pass')
assert.equal(loaded.seasonal.usenet.provider.user, 'SECRET-provider-user')
assert.equal(loaded.seasonal.usenet.amenzbApiKey, '')
assert.deepEqual(loaded.syncplayServerPasswords, { 'my.server:8999': 'SECRET-syncplay' })
assert.equal(loaded.extensionsNew.someSource.settings.apiKey, 'SECRET-extension')
// A secret typed into the pasted text is never taken over the device's own.
const pasted = JSON.parse(JSON.stringify(backup))
pasted.seasonal.usenet.provider.pass = 'PASTED-pass'
pasted.seasonal.usenet.clientApiKey = 'PASTED-key'
const guarded = keepLocalSecrets(pasted, device)
assert.equal(guarded.seasonal.usenet.provider.pass, 'DEVICE-pass')
assert.equal(guarded.seasonal.usenet.clientApiKey, 'SECRET-client-key')

// Every default setting that holds a secret is known here, and no ordinary default is mistaken for one.
const names = (source) => [...source.matchAll(/^ +([A-Za-z0-9_]+): /gm)].map((m) => m[1])
const util = readFileSync(new URL('./util.js', import.meta.url), 'utf8')
const appKeys = names(util.slice(util.indexOf('export const defaults = {'), util.indexOf('export const generalDefaults')))
const seasonalKeys = names(readFileSync(new URL('./seasonal/defaults.js', import.meta.url), 'utf8'))
assert.ok(appKeys.includes('syncplayServerPasswords') && seasonalKeys.includes('amenzbApiKey'), 'the default settings were read')
assert.deepEqual([...new Set([...appKeys, ...seasonalKeys].filter(isSecretKey))].sort(), ['amenzbApiKey', 'clientApiKey', 'clientUsername', 'jimakuApiKey', 'pass', 'syncplayServerPasswords', 'token', 'user'])

console.log('settingsSecrets selftest passed')
