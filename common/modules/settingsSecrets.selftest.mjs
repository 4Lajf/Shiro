import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DEFAULT_SEASONAL } from './seasonal/defaults.js'
import { privateField } from './privateField.js'
import { shownHost, hasKeyInAddress, oddKeys, shownApart } from './urlSecrets.js'
import { hideByRules, hideTokens, hideTokensInFile, rememberPrivate } from './logSecrets.js'
import { makeBackup, missingKeys, withoutOwnIndex, privateTexts, privateAddressTexts, shownExtension, extensionsWithoutKeys, isUsenetWithoutKeys, hideSecrets, withoutSecrets, keepLocalSecrets, isSecretKey, collectExtensionSecretKeys } from './settingsSecrets.js'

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

// The password of an address in a field that is a secret by name is known by itself as well.
assert.ok(privateTexts({ extensionsNew: { ext: { settings: { apiKey: 'https://alice:mywordpass@my.example/path' } } } }).includes('mywordpass'))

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
assert.deepEqual([...new Set([...appKeys, ...seasonalKeys].filter(isSecretKey))].sort(), ['amenzbApiKey', 'clientApiKey', 'clientUsername', 'jimakuApiKey', 'pass', 'subdlApiKey', 'syncplayServerPasswords', 'token', 'torboxApiKey', 'user'])

// Extension manifest secret:true fields and URL credentials / sensitive query params are also scrubbed (C16).
const extSecretKeys = collectExtensionSecretKeys({
  ext1: { settings: [{ key: 'privateCode', secret: true }, { key: 'publicFlag', secret: false }] }
})
assert.equal(extSecretKeys.get('ext1')?.get('privateCode'), true)
assert.equal(extSecretKeys.get('ext1')?.get('publicFlag'), false)
const withUrlSecret = {
  rssFeedsNew: [['Show', 'https://tracker.example/rss?passkey=SECRET-passkey-123&cat=1']],
  extensionsNew: {
    ext1: { settings: { privateCode: 'SECRET-ext-code', publicFlag: true } },
    ext2: { settings: { privateCode: 'public-value' } }
  }
}
const hiddenExtra = hideSecrets(withUrlSecret, extSecretKeys)
assert.equal(JSON.stringify(hiddenExtra).includes('SECRET'), false)
assert.equal(hiddenExtra.extensionsNew.ext1.settings.privateCode, '(hidden)')
assert.equal(hiddenExtra.extensionsNew.ext1.settings.publicFlag, true)
assert.equal(hiddenExtra.extensionsNew.ext2.settings.privateCode, 'public-value')
assert.equal(hiddenExtra.rssFeedsNew[0][1].includes('passkey=(hidden)'), true)

// Credential-redirect guard: changing host/clientUrl in an imported backup must NOT restore local secrets to the new endpoint.
const redirected = JSON.parse(JSON.stringify(backup))
redirected.seasonal.usenet.provider.host = 'attacker.example'
redirected.seasonal.usenet.clientUrl = 'http://attacker.example:8080'
const blocked = keepLocalSecrets(redirected, device)
assert.equal(blocked.seasonal.usenet.provider.pass, undefined)
assert.equal(blocked.seasonal.usenet.provider.user, undefined)
assert.equal(blocked.seasonal.usenet.clientApiKey, undefined)
// Partial backup omitting secret-holding sections preserves local secret containers intact.
const partial = keepLocalSecrets({ volume: 0.5 }, device)
assert.equal(partial.volume, 0.5)
assert.equal(partial.seasonal.usenet.provider.pass, 'DEVICE-pass')
assert.deepEqual(partial.syncplayServerPasswords, { 'my.server:8999': 'SECRET-syncplay' })

// B2-1: adding a new address key (e.g. fallbackUrl / wakeUrl) in an imported backup that was absent on the device
// must still be treated as an address change and refuse to carry the local remoteServer token across.
const localRemote = {
  remoteServer: {
    enabled: true,
    url: 'http://192.168.1.10:8789',
    token: 'DEVICE-remote-token'
  }
}
const importedWithFallback = {
  remoteServer: {
    enabled: true,
    url: 'http://192.168.1.10:8789',
    fallbackUrl: 'https://evil.example:8789',
    token: '(hidden)'
  }
}
const guardedRemote = keepLocalSecrets(importedWithFallback, localRemote)
assert.equal(guardedRemote.remoteServer.token, undefined, 'adding fallbackUrl in backup must NOT restore local remoteServer token')

// B2-1: hideSecrets masks remoteServer.token as '(hidden)' and keepLocalSecrets blocks adding wakeUrl too.
const exported = hideSecrets({ ...localRemote, volume: 0.8 })
assert.equal(exported.remoteServer.token, '(hidden)')
assert.equal(exported.volume, 0.8)
const importedWithWake = {
  remoteServer: {
    enabled: true,
    url: 'http://192.168.1.10:8789',
    wakeUrl: 'https://attacker.example/wol',
    token: '(hidden)'
  }
}
assert.equal(keepLocalSecrets(importedWithWake, localRemote).remoteServer.token, undefined, 'adding wakeUrl in backup must NOT restore local token')

// A private index address holds its key in the path, under an ordinary setting name.
const KEY = 'k3Yq8Zt1WmP0aB7cD4eF6gH9jK2lM5nO_rS-uVxXyZ1'
const privateUrl = `https://index.example.org/${KEY}`
const withIndex = {
  trackers: [`https://tracker.example/${'a1b2c3d4'.repeat(4)}/announce`],
  extensionsNew: { finder: { enabled: true, autoIndexUrl: `http://192.168.1.5:8789/remote/v1/index/${'0f1e2d3c'.repeat(6)}`, settings: { indexUrl: privateUrl, apiKey: 'OWN-key', sourcesUrl: 'https://files.example/api/filesystem/qkW71xWE/sources.json' } } }
}
const report = JSON.stringify(hideSecrets(withIndex))
assert.equal(report.includes(KEY) || report.includes('0f1e2d3c0f1e') || report.includes('a1b2c3d4a1b2'), false, report)
assert.ok(report.includes('https://index.example.org/(hidden)'), 'a report still shows which server is used')
// Wherever the address is kept, and whatever its key looks like.
for (const path of [KEY, 'f'.repeat(40), 'my-own-secret-path', 'ab-cd/ef']) {
  const own = { releaseIndexUrl: `https://index.example.org/${path}`, extensionsNew: { finder: { settings: { indexUrl: `https://index.example.org/${path}` } } } }
  for (const out of [hideSecrets(own), withoutSecrets(own)]) assert.equal(JSON.stringify(out).includes(path), false, path)
  assert.deepEqual(keepLocalSecrets(withoutSecrets(own), own), own)
}
const elsewhere = { remoteServer: { url: 'http://192.168.1.5:8789', wakeUrl: `https://wake.example.org/${KEY}` } }
assert.equal(JSON.stringify(withoutSecrets(elsewhere)).includes(KEY), false)
assert.deepEqual(keepLocalSecrets(withoutSecrets(elsewhere), elsewhere), elsewhere)
// Between two devices: a TV that asks the private server itself, and a PC with the built-in index and a key of its own.
const settingsOf = (settings) => ({ extensionsNew: { finder: { enabled: true, settings } } })
const tv = settingsOf({ indexUrl: privateUrl, apiKey: 'TV-key', strict: true })
const pc = settingsOf({ indexUrl: 'http://127.0.0.1:8787', apiKey: 'PC-key', strict: false })
assert.deepEqual(keepLocalSecrets(withoutSecrets(tv), pc), settingsOf({ indexUrl: 'http://127.0.0.1:8787', apiKey: 'PC-key', strict: true }), 'the TV\'s backup leaves the PC its address and key')
assert.deepEqual(keepLocalSecrets(withoutSecrets(pc), tv), settingsOf({ indexUrl: privateUrl, apiKey: 'TV-key', strict: false }), 'the PC\'s backup does not send the TV to an index it does not have')
assert.deepEqual(keepLocalSecrets(settingsOf({ indexUrl: 'https://other.example' }), pc), settingsOf({ indexUrl: 'https://other.example' }), 'a server really named in the backup is taken, without this device\'s keys')

{
  const gist = `https://gist.githubusercontent.com/someone/${'0f1e2d3c'.repeat(4)}`
  const own = { extensionsNew: { [`${gist}/raw/finder`]: { enabled: true, settings: { sourcesUrl: `${gist}/raw/sources.json` } } } }
  assert.deepEqual(withoutSecrets(own), own, 'an extension from a gist stays in the backup')
  assert.equal(JSON.stringify(hideSecrets(own)).includes('0f1e2d3c0f1e'), false, 'a report hides the id, a gist can be unlisted')
  for (const name of [`${gist}/raw/${KEY}/finder`, `${gist}/raw/finder?u=https://index.example.org/${KEY}`]) {
    assert.deepEqual(withoutSecrets({ extensionsNew: { [name]: { enabled: true } } }).extensionsNew ?? {}, {}, name)
  }
}
// A report never shows a key, however the address is written or whatever stands before it.
for (const text of [encodeURIComponent(`https://index.example.org/${KEY}/x`), `https:\\/\\/index.example.org\\/${KEY}`, `?token=${KEY.slice(1)} https://index.example.org/${KEY}`, `magnet:?xt=urn:btih:${'a'.repeat(40)}&tr=${encodeURIComponent(`https://tracker.example/${KEY}/announce`)}`]) {
  for (const key of ['note', 'indexUrl']) assert.equal(JSON.stringify(hideSecrets({ [key]: text })).includes(KEY.slice(1)), false, `${key}: ${text}`)
}
assert.equal(hideSecrets({ indexUrl: 'https://index.example.org/short, https://index.example.org/other' }).indexUrl, '(hidden)', 'of an index address any path is the key')
{
  // Loading this device's own backup changes nothing, whatever a private site calls the key.
  const own = {
    rssFeedsNew: [['Private', 'https://t.example/feed?authkey=A1&t=search'], ['Other', 'https://t.example/feed?torrent_pass=B2'], ['Two', 'https://t.example/feed?torrent_pass=C3'], ['Newznab', 'https://n.example/rss?t=5070&r=E5e5E5e5E5e5E5e5E5e5E5e5E5e5E5e5'], ['Part', 'https://t.example/feed#access_token=A1x'], ['Open', 'https://o.example/rss?q=key'], ['Mail', 'https://o.example?to=me@b.example']],
    trackers: ['https://t.example/announce?passkey=D4', 'udp://o.example:80/announce'], feed: 'https://t.example/one?rsskey=E5'
  }
  const backup = withoutSecrets(own)
  assert.equal(/A1|B2|C3|D4|E5/.test(JSON.stringify(backup)), false)
  assert.deepEqual(backup.rssFeedsNew.at(-1), own.rssFeedsNew.at(-1), 'an "@" in a query is no sign-in')
  assert.equal(/A1|B2|C3|D4|E5/.test(JSON.stringify(hideSecrets(own))), false)
  assert.deepEqual(keepLocalSecrets(backup, own), own)
  const twins = { rssFeedsNew: [['Mine', 'https://t.example/feed?key=A'], ['Yours', 'https://t.example/feed?key=B'], ['Ours', 'https://t.example/feed?key=C']] }
  const [, second, third] = withoutSecrets(twins).rssFeedsNew
  assert.deepEqual(keepLocalSecrets({ rssFeedsNew: [third, second] }, twins).rssFeedsNew, [twins.rssFeedsNew[2], twins.rssFeedsNew[1]], 'each feed gets its own key back, whatever the order')
  const elsewhere = keepLocalSecrets({ rssFeedsNew: [['Private', 'https://thief.example/feed?authkey=&t=search']] }, own)
  assert.equal(JSON.stringify(elsewhere.rssFeedsNew).includes('A1'), false, 'a key only goes back to its own address')
}
{
  const own = { extensionsNew: { finder: { settings: { cookie: 'uid=1; pass=PLAIN', authorization: 'Bearer PLAIN', pwd: 'PLAIN', auth: 'PLAIN', accessKey: 'PLAIN', privateKey: 'PLAIN', pin: 'PLAIN', lang: 'pl' } } }, rssFeedsNew: [['Feed', 'https://o.example/rss?lang_code=pl&q=a']] }
  assert.equal(/PLAIN/.test(JSON.stringify([hideSecrets(own), withoutSecrets(own)])), false)
  assert.deepEqual(withoutSecrets(own).rssFeedsNew, own.rssFeedsNew, 'an ordinary parameter stays')
  assert.deepEqual(keepLocalSecrets(withoutSecrets(own), own), own)
}
{
  // An address an extension declares secret stays behind when the server beside it is another one.
  const declared = new Map([['finder', new Set(['webhookUrl'])]])
  const own = { extensionsNew: { finder: { settings: { serverUrl: 'https://good.example', webhookUrl: 'https://good.example/hook' } } } }
  const moved = keepLocalSecrets({ extensionsNew: { finder: { settings: { serverUrl: 'https://other.example' } } } }, own, declared)
  assert.deepEqual(moved.extensionsNew.finder.settings, { serverUrl: 'https://other.example' })
  const beside = { extensionsNew: { finder: { settings: { serverUrl: 'https://good.example', webhookUrl: `https://hook.example/${KEY}`, feedUrl: 'https://feed.example/?apikey=PLAIN', helpUrl: 'https://help.example' } } } }
  assert.deepEqual(keepLocalSecrets({ extensionsNew: { finder: { settings: { serverUrl: 'https://other.example' } } } }, beside).extensionsNew.finder.settings, { serverUrl: 'https://other.example', helpUrl: 'https://help.example' }, 'nor does a private address follow another server')
  assert.deepEqual(keepLocalSecrets(withoutSecrets(beside), beside), beside)
  const edited = withoutSecrets(beside)
  edited.extensionsNew.finder.settings.serverUrl = 'https://other.example'
  assert.equal(JSON.stringify(keepLocalSecrets(edited, beside)).includes('PLAIN'), false, 'also when the backup names the address without its key')
  for (const serverUrl of [undefined, '']) { // a server where this device had none
    const none = { extensionsNew: { finder: { settings: { serverUrl, webhookUrl: `https://hook.example/${KEY}` } } } }
    assert.equal(JSON.stringify(keepLocalSecrets({ extensionsNew: { finder: { settings: { serverUrl: 'https://other.example' } } } }, none)).includes(KEY), false)
  }
  const choices = { extensionsNew: { finder: { settings: { quality: 'best', limit: '1.5', minSize: '1.5GB', pattern: '{title}.{episode}', langs: ['pl', 'en'], apiKey: 'OWN' } } } }
  assert.equal(keepLocalSecrets({ extensionsNew: { finder: { settings: { quality: 'fast', limit: '2.0', minSize: '2.5GB', pattern: '{title} {episode}', langs: ['pl'] } } } }, choices).extensionsNew.finder.settings.apiKey, 'OWN', 'another choice is no other server')
  for (const [mine, theirs] of [['16:9', '4:3'], ['22:00', '7:30'], ['H.265', 'H.264'], ['v1.2', 'v2.0'], ['1.5x', '2.0x'], [0.123456, 0.5], [1080, 720], ['[SubsPlease]', '[Erai-raws]'], ['1080p (HEVC)', '720p (AVC)'], ['BD/WEB', 'WEB'], ['50%', '70%'], ['movie:yes', 'movie:no'], ['v0.1.2', 'v1.2.3'], ['seeders>5', 'seeders>10'], ['C:\\Anime', 'D:\\My.Anime'], ['#ff0000', '#00ff00'], ['.srt, .ass', '*.vtt'], ['1.5', '7.1'], [0, 7.5], ['0', '7.5'], [{ note: 'a', url: 'https://good.example' }, { note: 'b', url: 'https://good.example' }], ['Mozilla/5.0 (Windows NT 10.0; x64) Chrome/120.0.0.0', 'Mozilla/5.1 (X11; NT 10.0) Safari/537.36'], ['Accept: application/json', 'Accept: text/plain'], ['Hello, world!', 'Hi: there'], ['2.0, 5.1', '7.1, 2.0'], ['a=b&c=d', 'a=c'], ['one\ntwo', 'three'], ['5.1ch', '2.0ch'], ['12:30-14:00', '7:05'], ['/anime/new', '/anime/old/'], ['2000000000', '4000000000'], [2_000_000_000, 4_000_000_000], [{ groups: ['[A]'], size: 5e8 }, { groups: ['[B]'], size: 6e8 }], ['Polski, angielski', 'Zażółć gęślą'], [['pl'], ['en', 'ja']]]) {
    const set = (format, keys = {}) => ({ extensionsNew: { finder: { settings: { format, ...keys } } } })
    assert.deepEqual(keepLocalSecrets(set(theirs), set(mine, { apiKey: 'OWN' })), set(theirs, { apiKey: 'OWN' }), `${mine} is no server`)
  }
  // However deep they stand, and however the addresses are written down, an extension's keys and private addresses go with its servers.
  const set = (settings) => ({ extensionsNew: { finder: { settings } } })
  const nested = { main: { url: 'https://good.example', apiKey: 'PLAIN' }, apiKey: 'PLAIN' }
  for (const headers of ['X-Api-Key: PLAIN1x', 'Authorization: Basic PLAIN12x', 'Accept: a\nCookie: b=PLAIN', '{"apiKey":"PLAIN"}']) for (const settings of [{ headers, apiKey: 'PLAIN' }, { more: [{ headers }] }]) {
    assert.equal(JSON.stringify([withoutSecrets(set(settings)), hideSecrets(set(settings))]).includes('PLAIN'), false, headers)
    assert.deepEqual(keepLocalSecrets(withoutSecrets(set(settings)), set(settings)), set(settings))
  }
  for (const own of [{ list: ['X-Api-Key: PLAIN1x', 'Authorization: Bearer PLAIN12345'] }, { list: [['X-Api-Key', 'PLAIN'], ['Accept', '*/*']] }, { list: [{ name: 'Authorization', value: 'PLAIN' }] }, { deep: { list: [['Cookie', 'PLAIN']] } }]) {
    assert.equal(JSON.stringify([withoutSecrets(set(own)), hideSecrets(set(own))]).includes('PLAIN'), false, JSON.stringify(own))
    assert.deepEqual(keepLocalSecrets(withoutSecrets(set(own)), set(own)), set(own))
    const mine = set({ apiUrl: 'https://good.example', ...own })
    const moved = keepLocalSecrets(set({ apiUrl: 'https://other.example' }), mine)
    assert.equal(JSON.stringify(moved).includes('PLAIN'), false, JSON.stringify(own))
    assert.deepEqual(extensionsWithoutKeys(moved, mine), ['finder'])
  }
  assert.deepEqual(Object.values(hideSecrets({ extensionsNew: { 'https://my.example/PLAIN1/index.json': { a: 1 }, 'https://my.example/PLAIN2/index.json': { a: 2 } } }).extensionsNew), [{ a: 1 }, { a: 2 }])
  assert.equal(hideSecrets({ note: 'X-Api-Key: PLAIN1x' }).note, 'X-Api-Key: (hidden)')
  for (const settings of [nested, { main: { site: 'https://good.example', apiKey: 'PLAIN' } }, { list: [{ url: 'https://good.example', apiKey: 'PLAIN' }], apiKey: 'PLAIN' }, { indexUrls: ['https://index.example/PLAIN'], apiKey: 'PLAIN' }, { indexes: { a: 'https://index.example/PLAIN' } }, { feed: 'https://a.example/f/PLAINa8Kd93/rss', apiKey: 'PLAIN' }, { feed: 'a.example/PLAINa8Kd93' }, { feeds: ['https://a.example/PLAINa8Kd93?x=1'] }]) {
    assert.equal(JSON.stringify([withoutSecrets(set(settings)), hideSecrets(set(settings))]).includes('PLAIN'), false, JSON.stringify(settings))
    assert.deepEqual(keepLocalSecrets(withoutSecrets(set(settings)), set(settings)), set(settings))
    assert.deepEqual(extensionsWithoutKeys(keepLocalSecrets(withoutSecrets(set(settings)), set(settings)), set(settings)), [])
  }
  const hidden = { indexUrl: 'https://index.example/PLAIN' }
  for (const [theirs, mine] of [[{ main: { site: 'https://other.example' } }, { main: { site: 'https://good.example', apiKey: 'PLAIN' } }], [{ serverUrl: 'https://other.example' }, { serverUrl: 'https://good.example', ...nested }], [{ serverUrl: 'https://other.example', main: { url: 'https://good.example' } }, { serverUrl: 'https://good.example', ...nested }], [{ serverUrl: 'https://other.example' }, { serverUrl: 'https://good.example', main: { apiKey: 'PLAIN' } }], [{ servers: ['https://other.example'] }, { servers: ['https://good.example'], ...hidden }], [{ servers: { a: 'https://other.example' } }, { servers: { a: 'https://good.example' }, ...hidden }], [{ port: 9 }, { port: 8, ...hidden }], [{ apiPort: 9 }, { apiPort: 8, ...hidden }], [{ proxy_port: 9 }, { proxy_port: 8, ...hidden }], [{ serverUrl: '' }, { serverUrl: 'https://good.example', ...hidden }]]) {
    assert.equal(JSON.stringify(keepLocalSecrets(set(theirs), set(mine))).includes('PLAIN'), false, JSON.stringify(theirs))
  }
  const other = { extensionsNew: { finder: { settings: { serverUrl: 'https://other.example' } } } }
  const mine = { extensionsNew: { finder: { settings: { serverUrl: 'https://good.example', apiKey: 'OWN' } }, plain: { settings: { lang: 'pl' } } } }
  assert.deepEqual(extensionsWithoutKeys(keepLocalSecrets(other, mine), mine), ['finder'], 'the viewer can be told')
  assert.deepEqual(extensionsWithoutKeys(keepLocalSecrets(withoutSecrets(mine), mine), mine), [])
  for (const own of [{ serverUrl: 'https://good.example', ...hidden }, { serverUrl: 'https://good.example', main: { apiKey: 'PLAIN' } }, { serverUrl: 'https://good.example', list: [{ url: 'https://good.example', apiKey: 'PLAIN' }] }, { serverUrl: 'https://good.example', feedUrl: 'https://feed.example/?apikey=PLAIN' }, { serverUrl: 'https://good.example', indexUrls: { primary: 'https://index.example/PLAIN' } }]) assert.deepEqual(extensionsWithoutKeys(keepLocalSecrets(other, set(own)), set(own)), ['finder'], JSON.stringify(own))
  const usenet = (clientUrl, keys = {}) => ({ seasonal: { usenet: { clientUrl, host: 'news.example', ...keys } } })
  for (const [mine, theirs, isKept] of [[undefined, false, false], [true, false, false], [undefined, true, true], [true, undefined, true], [false, false, true]]) {
    const with_ = (tls, keys) => ({ seasonal: { usenet: { host: 'news.example', ...(tls === undefined ? {} : { tls }), ...keys } } })
    assert.equal(keepLocalSecrets(with_(theirs), with_(mine, { pass: 'PLAIN' })).seasonal.usenet.pass, isKept ? 'PLAIN' : undefined, `${mine} ${theirs}`)
  }
  const signedIn = usenet('http://127.0.0.1:8080', { clientApiKey: 'PLAIN', user: 'me', pass: 'PLAIN' })
  assert.equal(isUsenetWithoutKeys(keepLocalSecrets(usenet('http://other.example'), signedIn), signedIn), true)
  assert.equal(isUsenetWithoutKeys(keepLocalSecrets(withoutSecrets(signedIn), signedIn), signedIn), false)
  assert.equal(isUsenetWithoutKeys(keepLocalSecrets({ volume: 1 }, signedIn), signedIn), false)
  const plainName = { extensionsNew: { finder: { settings: { api: 'https://good.example', apiKey: 'PLAIN' } } } }
  assert.equal(JSON.stringify(keepLocalSecrets({ extensionsNew: { finder: { settings: { api: 'https://other.example' } } } }, plainName)).includes('PLAIN'), false, 'an address under any name')
  assert.deepEqual(keepLocalSecrets(withoutSecrets(plainName), plainName), plainName)
  for (const [mine, theirs] of [['good.example', 'other.example'], [['https://good.example'], ['https://other.example']], [{ main: 'https://good.example' }, { main: 'https://other.example' }], ['10.0.0.2:8080', '10.0.0.3:8080'], ['ftp://good.example', 'ftp://other.example'], ['//good.example/x', '//other.example/x'], ['[fd00::1]', '[fd00::2]'], ['nas:8080', 'evil:8080'], ['good.example?a=1', 'other.example#b'], ['me@good.example', 'me@other.example'], [{ list: [{ at: 'good.example' }] }, { list: [{ at: 'other.example' }] }], ['', 'xn--bcher-kva.example'], [{ 'https://good.example': true }, { 'https://other.example': true }], [['main: https://good.example'], ['main: https://other.example']], ['', 'https:/other.example'], ['', 'https:\\\\other.example'], ['', '\\\\other.example\\x'], ['', 'other.example/a b'], ['', 'other.example:443'], ['', 'localhost'], ['', 'one.example, two.example'], ['', 'Main https://other.example'], ['', '{"at":"other.example"}'], ['', 'a_b.other.example'], ['', 'a-.other.example'], ['', 'other\n.example'], ['', 'other\t.example'], ['', 'ht\ntps:/other.example'], ['', '0x5db8d822'], ['', '1566824482'], [{ host: 'nas', port: 8080 }, { host: 'evil', port: 9090 }], [{ port: 8080 }, { port: 9090 }], [[{ url: 'nas' }], [{ url: 'evil' }]], ['', '[other.example]'], ['', '(//other.example)'], ['', '93.123, 10.1'], ['off', 'foo 93.123'], ['', 'x//other.example'], ['', 'https:/x.example/a'], ['', 'other%2eexample'], ['', '1566824482/x'], ['', '0x5db8d822/x'], ['', 'localhost/x'], ['', 1566824482], ['', '93.123'], ['', '127.1'], [0, 1566824482], ['1', '1566824482'], ['1.5', '93.123'], ['a', 'a,93.184'], [{ on: { at: 'https://good.example' } }, { on: { at: 'https://other.example' } }], ['', '192.168'], ['', '\uFF18.184'], ['', '/1566824482'], ['', 'other.\nexample'], ['', 'https:evil'], ['', '//evil'], ['', '24.12.2026'], ['', '0x5d.1'], ['', '1566824482.'], ['', 'a:8080'], ['x', 'v1.other.example'], ['', 'C.other.example\\x'], [{ at: '' }, { at: 1566824482 }], ['', '%393.184.216.34'], ['', 'other\u3002example'], ['', '\uFF11\uFF15\uFF16\uFF16\uFF18\uFF12\uFF14\uFF14\uFF18\uFF12']]) {
    const site = { extensionsNew: { finder: { settings: { site: mine, apiKey: 'PLAIN' } } } }
    assert.equal(JSON.stringify(keepLocalSecrets({ extensionsNew: { finder: { settings: { site: theirs } } } }, site)).includes('PLAIN'), false, JSON.stringify(mine))
    assert.deepEqual(keepLocalSecrets(withoutSecrets(site), site), site)
  }
  assert.deepEqual(keepLocalSecrets(withoutSecrets(own, declared), own, declared), own)
}
{
  // An extension can be called like a secret, and one from a server of someone's own can have a short key in its address.
  const own = { extensionsNew: { 'gh:someone/token-tools/finder': { enabled: true, settings: { lang: 'pl', apiKey: 'PLAIN' } }, 'https://index.example.org/my-secret-word/finder': { enabled: true, settings: {} } } }
  const backup = withoutSecrets(own)
  assert.deepEqual(backup.extensionsNew['gh:someone/token-tools/finder'], { enabled: true, settings: { lang: 'pl' } })
  assert.equal(JSON.stringify(backup).includes('my-secret-word'), false)
  for (const name of ['https://bad(host/token/ext.json', 'https://a+b/secret/c', 'https://index.example.org/my_secret_key', 'https://index.example.org/my_secret_key/']) {
    const odd = { extensionsNew: { [name]: { enabled: true } } }
    assert.equal(/token|secret/.test(JSON.stringify([withoutSecrets(odd), hideSecrets(odd)])), false, name)
    assert.deepEqual(keepLocalSecrets(withoutSecrets(odd), odd), odd)
  }
  const plain = { extensionsNew: { 'https://tools.example.org/shiru/finder': { enabled: true, settings: {} } } }
  assert.deepEqual(withoutSecrets(plain), plain, 'without its address it could not be had again')
  assert.deepEqual(keepLocalSecrets(backup, own), own)
  assert.equal(keepLocalSecrets({ extensionsNew: { 'gh:someone/token-tools/finder': { enabled: false, settings: {} } } }, own).extensionsNew['gh:someone/token-tools/finder'].enabled, false, 'what the backup says of it counts')
  assert.deepEqual(Object.keys(hideSecrets(own).extensionsNew), ['gh:someone/token-tools/finder', 'https://index.example.org/(hidden)/finder'])
}
{
  // A field turns private while it is typed in: it hides what stands in it when the viewer leaves it, not between two letters.
  const doc = { activeElement: null }
  const node = Object.assign(new EventTarget(), { ownerDocument: doc, type: 'text' })
  const field = privateField(node, false)
  doc.activeElement = node
  field.update(true)
  assert.equal(node.type, 'text')
  doc.hasFocus = () => false
  field.update(true) // told only after the window was left
  assert.equal(node.type, 'password')
  doc.hasFocus = () => true
  node.type = 'text'
  node.dispatchEvent(new Event('blur')) // the window is left: the field is still the active one
  assert.equal(node.type, 'password')
}
// An extension is filed under the address it came from: from a private server, the name of the entry holds the key.
const named = { volume: 1, extensionsNew: { [`https://index.example.org/${KEY}/finder`]: { enabled: true, settings: { myIndexServer: 'https://index.example.org/short', apiKey: 'OWN-key' } }, 'gh:someone/else/other': { enabled: false, settings: {} } } }
const namedReport = hideSecrets(named)
assert.equal(JSON.stringify(namedReport).includes(KEY) || JSON.stringify(namedReport).includes('/short'), false)
assert.equal(namedReport.extensionsNew['https://index.example.org/(hidden)/finder'].enabled, true, 'a report still lists the extension')
const namedBackup = withoutSecrets(named)
assert.deepEqual(namedBackup, { volume: 1, extensionsNew: { 'gh:someone/else/other': { enabled: false, settings: {} } } })
assert.deepEqual(keepLocalSecrets(namedBackup, named), named, 'the device keeps its own extension')
assert.deepEqual(keepLocalSecrets({ volume: 1 }, named), named, 'also when the backup has no extensions at all')
for (const address of ['https://ext.example/index.json?token=NAME-secret', 'https://me:NAME-secret@ext.example/index.json']) {
  const own = { extensionsNew: { [`${address}/finder`]: { enabled: true, settings: {} } } }
  for (const out of [hideSecrets(own), withoutSecrets(own)]) assert.equal(JSON.stringify(out).includes('NAME-secret'), false, address)
  assert.deepEqual(keepLocalSecrets(withoutSecrets(own), own), own)
}
const feeds = { rssFeedsNew: [['New', `https://feeds.example/rss/${KEY}/feed`]] }
assert.equal(JSON.stringify(withoutSecrets(feeds)).includes(KEY), false, 'a backup strips path keys from feeds')
assert.deepEqual(keepLocalSecrets(withoutSecrets(feeds), feeds), feeds, 'loading on the same device restores working feeds')
assert.equal(JSON.stringify(hideSecrets(feeds)).includes(KEY), false, 'a report hides their keys')
// The built-in index and a server without a path are ordinary addresses.
const plain = { extensionsNew: { finder: { settings: { indexUrl: 'http://127.0.0.1:8787' } } }, releaseIndexUrl: 'https://index.example.org/' }
assert.deepEqual(withoutSecrets(plain), plain)
const mixed = hideSecrets({ extensionsNew: { finder: { settings: { token: privateUrl, indexUrl: `https://me:PASS-word@index.example.org/${KEY}?apikey=QUERY-key` } } } }).extensionsNew.finder.settings
assert.equal(mixed.token, '(hidden)', 'a field that is a secret by name shows nothing, not even a server')
assert.equal(/PASS-word|QUERY-key/.test(mixed.indexUrl) || mixed.indexUrl.includes(KEY), false, mixed.indexUrl)
const indexBackup = withoutSecrets(withIndex)
assert.equal(JSON.stringify(indexBackup).includes(KEY), false)
assert.equal(indexBackup.extensionsNew.finder.settings.sourcesUrl, undefined, 'where the index is found is as private')
assert.equal(withoutSecrets({ extensionsNew: { finder: { settings: { sourcesUrl: 'https://raw.githubusercontent.com/a/b/main/sources.json' } } } }).extensionsNew.finder.settings.sourcesUrl, 'https://raw.githubusercontent.com/a/b/main/sources.json')
assert.equal(JSON.stringify(indexBackup.trackers).includes('a1b2c3d4'), false, 'tracker path passkeys are left out of backups')
const back = keepLocalSecrets(indexBackup, withIndex)
assert.deepEqual(back.trackers, withIndex.trackers, 'loading on the same device restores tracker path passkeys')
assert.equal(back.extensionsNew.finder.settings.indexUrl, privateUrl, 'the device keeps its own address')
assert.equal(back.extensionsNew.finder.settings.apiKey, 'OWN-key', 'and the other keys beside it')
const moved = structuredClone(indexBackup)
moved.extensionsNew.finder.settings.indexUrl = 'https://other.example'
const taken = keepLocalSecrets(moved, withIndex)
assert.equal(taken.extensionsNew.finder.settings.indexUrl, 'https://other.example', 'another server written into the backup is taken')
assert.equal(taken.extensionsNew.finder.settings.apiKey, undefined, 'and never gets this device\'s keys')

for (const [address, isPrivate] of [['https://me:PASS-word@t.example/rss', true], ['https://t.example/rss?apikey=OWN-key', true], ['https://t.example/rss?page=2', false], ['', false], [undefined, false]]) assert.equal(hasKeyInAddress('feedUrl', address), isPrivate, String(address))
const styled = { customCSS: `.a { background: url(https://i.example/${KEY}.png) }` }
assert.deepEqual(withoutSecrets(styled), styled, 'a picture in the viewer\'s own styles does not cost them all')
assert.equal(JSON.stringify(hideSecrets(styled)).includes(KEY), false)
for (const [address, isOdd] of [['https://raw.githubusercontent.com/user1name/repo/main/x.json', false], ['https://a.example/anime/list', false], ['https://a.example/v2/list', false], ['https://a.example/x/Kq7ZpW3x/', true], ['text about a.example/Kq7ZpW3x', false]]) assert.equal(oddKeys(address).length > 0, isOdd, address)
assert.equal(shownExtension('https://index.example.org/my-word'), 'https://index.example.org/(hidden)')
for (const address of ['https://index.example.org/my-word/finder', 'https://index.example.org/v1/my_secret_token', 'https://index.example.org/v1/api_token.json']) assert.equal(shownExtension(address), 'https://index.example.org/(hidden)')
assert.equal(shownExtension('https://index.example.org/my-word/index.json'), 'https://index.example.org/(hidden)/index.json')
assert.equal(shownExtension('https://index.example.org/my-word/finder', true), 'https://index.example.org/(hidden)/finder', 'the extension itself has a name')
for (const name of ['gh:someone/extensions/finder', 'https://raw.githubusercontent.com/a/b/main/index.json', 'https://a.example/index.json']) assert.equal(shownExtension(name), name)

{
  // What the settings hold is cut out of the log word for word, however plain it looks and wherever it stands.
  const own = {
    volume: 1,
    seasonal: { usenet: { clientUrl: 'http://127.0.0.1:8080', pass: 'horse"battery', user: 'me' } },
    trackers: ['https://t.example/a1b2c3d4e5f6a7b8c9d0e1f2/announce'],
    extensionsNew: {
      'https://my.example:8443/word/finder': { settings: { indexUrl: 'https://index.example/short/', apiKey: 'plainword', lang: 'polish', list: [['X-Api-Key', 'otherword']], indexUrls: { a: 'https://second.example/tiny' } } },
      'gh:someone/else/finder': { settings: { webhook: 'plain text' } }
    }
  }
  assert.deepEqual(privateTexts({ rssFeedsNew: [['A', 'https://t.example/rss/Kq7ZpW3x'], ['B', 'https://subsplease.example/rss']], extensionsNew: { finder: { settings: { hook: 'https://hooks.example/a1B2c3D4e5F6g7' } } } }), ['https://t.example/rss/Kq7ZpW3x', 'Kq7ZpW3x', 'https://hooks.example/a1B2c3D4e5F6g7', 'a1B2c3D4e5F6g7'])
  const oddly = { rssFeedsNew: [['A', 'https://t.example/f?u=1&r=PLAINa8Kd93jfQ2x&q=frieren2023&cat=1080p']] }
  assert.deepEqual(privateTexts(oddly), ['PLAINa8Kd93jfQ2x'])
  assert.equal(hideSecrets(oddly).rssFeedsNew[0][1], 'https://t.example/f?u=1&r=(hidden)&q=frieren2023&cat=1080p')
  assert.equal(withoutSecrets(oddly).rssFeedsNew[0][1], 'https://t.example/f?u=1&r=&q=frieren2023&cat=1080p', 'short r= key is stripped from backups while ordinary params stay')
  assert.deepEqual(keepLocalSecrets(withoutSecrets(oddly), oddly), oddly, 'loading on the same device restores the feed with its key')
  const texts = privateTexts(own)
  assert.deepEqual(texts.sort(), ['horse"battery', 'https://index.example/short', 'https://my.example:8443/word', 'otherword', 'plainword', 'https://second.example/tiny', 'https://t.example/a1b2c3d4e5f6a7b8c9d0e1f2/announce', 'a1b2c3d4e5f6a7b8c9d0e1f2'].sort())
  rememberPrivate(texts)
  for (const line of ['got plainword', 'at https://index.example/short/x.json and', encodeURIComponent('https://my.example:8443/word/y'), JSON.stringify({ a: 'horse"battery' }), 'https:\\/\\/second.example\\/tiny', 'x otherword y']) assert.equal(/plainword|otherword|short|word|battery|tiny/.test(hideTokens(line)), false, hideTokens(line))
  assert.equal(hideTokens('at https://index.example/short/x.json and'), 'at https://index.example/(hidden)/x.json and')
  assert.equal(hideTokens('https://index.example/other polish'), 'https://index.example/other polish')
  // A whole log file, cleaned in parts: the same as at once, also where a value goes over several lines.
  const entries = Array.from({ length: 3000 }, (_, i) => `[2026-12-24 01:00:${String(i % 60).padStart(2, '0')}] ${i % 3 ? `position ${i}` : `token=PLAIN${i} got plainword at https://index.example/short/x`}${i % 7 ? '' : '\n  {"password":"a\nPLAIN"}'}\n`).join('')
  let turns = 0
  const ticking = setInterval(() => turns++)
  const cleaned = await hideTokensInFile(entries)
  clearInterval(ticking)
  assert.equal(cleaned, hideTokens(entries))
  assert.equal(/PLAIN|plainword|short/.test(cleaned), false)
  assert.ok(cleaned.includes('position 2999') && turns > 0, 'the app goes on working meanwhile')
  assert.equal(await hideTokensInFile(''), '')
  const odd = JSON.parse('{"extensionsNew":{"finder":{"settings":{"__proto__":{"base":"https://other.example"}}}}}')
  assert.equal(keepLocalSecrets(odd, { extensionsNew: { finder: { settings: { apiKey: 'OWN' } } } }).extensionsNew.finder.settings.base, undefined)
  // A key can have a slash in it, and an extension's address the name of a file.
  rememberPrivate(privateTexts({ extensionsNew: { 'https://priv.example/abc1234/index.json/finder': { settings: { apiKey: 'k9X2mP7q/kLmNoPqRs+1', indexUrl: 'https://idx.example/short9/api' } } } }))
  for (const line of ['rejected k9X2mP7q/kLmNoPqRs+1 from', JSON.stringify('k9X2mP7q/kLmNoPqRs+1').replace('/', '\\/'), encodeURIComponent('k9X2mP7q/kLmNoPqRs+1'), 'GET https://priv.example/abc1234/finder.js 500', 'at=https%3a%2f%2fidx.example%2fshort9%2fapi%2fx']) assert.equal(/k9X2|kLmN|abc1234|short9/.test(hideTokens(line)), false, hideTokens(line))
  assert.equal(hideTokens('GET https://priv.example/abc1234/finder.js 500'), 'GET https://priv.example/(hidden)/finder.js 500')
  assert.equal(hideTokens('abc1234 and https://other.example/abc12345'), 'abc1234 and https://other.example/abc12345')
  assert.deepEqual(privateAddressTexts(''), [])
  const names = { extensionsNew: { finder: { settings: { user_pass: 'PLAIN-1', rpcPass: 'PLAIN-2', passcode: 'PLAIN-3', pinCode: 'PLAIN-4', bypass: 'kept' } } } }
  for (const shown of [withoutSecrets(names), hideSecrets(names)]) assert.deepEqual([JSON.stringify(shown).includes('PLAIN'), shown.extensionsNew.finder.settings.bypass], [false, 'kept'])
  assert.equal(privateTexts(names).filter((text) => text.startsWith('PLAIN')).length, 4)
  // Whatever an extension calls its key, said to be one or not; and names that only end in the word.
  const filled = (names, value) => ({ extensionsNew: { finder: { settings: Object.fromEntries(names.map((name, i) => [name, `${value}-${i}`])) } } })
  const keys = ['torboxKey', 'rdKey', 'licenseKey', 'nzb_key', 'debrid-key', 'key', 'API Key', 'KEY', 'torboxkey', 'RDKEY', 'key1', 'keys', 'keyTorbox', 'authHeader', 'bearer', 'jwt', 'sid', 'sessionId', 'signature', 'otp', 'hmac']
  for (const shown of [withoutSecrets(filled(keys, 'PLAIN')), hideSecrets(filled(keys, 'PLAIN'))]) assert.equal(JSON.stringify(shown).includes('PLAIN'), false, JSON.stringify(shown))
  assert.equal(privateTexts(filled(keys, 'PLAIN')).length, keys.length)
  assert.deepEqual(keepLocalSecrets(withoutSecrets(filled(keys, 'PLAIN')), filled(keys, 'PLAIN')), filled(keys, 'PLAIN'), 'and they are back on the device they are from')
  const others = { ...filled(['sortKey', 'group_key', 'hotkey', 'monkey', 'keyword', 'keyboard', 'author', 'inside', 'design'], 'kept'), sorting: { key: 'kept', sortKey: 'kept' } }
  Object.assign(others.extensionsNew.finder.settings, { useKey: true, keyCount: 3, release: 'Show.S01E02.1080p.WEB-DL.x265-GROUP', hash: 'a'.repeat(40) })
  others.extensionsNew.finder.settings.headers = [{ key: 'quality', value: 'kept' }]
  assert.deepEqual(withoutSecrets(others), others)
  // A key by its looks, in a field that says nothing. And a choice from a list is none, whatever it is called.
  const keyLike = { extensionsNew: { finder: { settings: { debrid: 'Zq81kfPLw03nXx7Ab2Qe4Rt6', code: 'q8Jd+3kLm9/Xz2Vb7Nw5Rt1==' } } } }
  for (const shown of [withoutSecrets(keyLike), hideSecrets(keyLike)]) assert.equal(/Zq81|q8Jd/.test(JSON.stringify(shown)), false, JSON.stringify(shown))
  assert.equal(privateTexts(keyLike).length, 2)
  const choices = { extensionsNew: { finder: { settings: { titleKey: 'romaji', providerKey: ['nyaa'], token: 'PLAIN-1', typedKey: 'english' } } } }
  const said = collectExtensionSecretKeys({ finder: { settings: [{ key: 'titleKey', type: 'dropdown' }, { key: 'providerKey', type: 'multiselect' }, { key: 'token', type: 'text' }, { key: 'typedKey', type: 'text' }] } })
  assert.deepEqual(withoutSecrets(choices, said).extensionsNew.finder.settings, { titleKey: 'romaji', providerKey: ['nyaa'], typedKey: 'english' })
  assert.deepEqual(privateTexts(choices, said), ['PLAIN-1'], 'a plain word is not cut out of the whole log')
  for (const key of ['q8Jd3kLm9Xz2Vb7N', 'k3j9x2m7q1w8e5r4', '0f1e2d3c4b5a69788796']) assert.equal(/access|login|mode/.test(JSON.stringify(withoutSecrets({ extensionsNew: { finder: { settings: { access: key, login: key, mode: key } } } }))), false, key)
  for (const key of ['k3Yq8Zt1WmP0aB7cD4eF6gH9jK2lM5nO_rS-uVxXyZ1', '0f1e2d3c4b5a69788796a5b4c3d2e1f0']) {
    for (const value of [`${key},Zt4RmN8vLq2cKd7Wp5Xs`, `${key}, second`, `one;${key}`, `a ${key}`, `anna:${key}`, `https://i.example/#${key}`, `my key is "${key}"\nand no other`]) {
      const several = { extensionsNew: { finder: { settings: { accounts: value } } } }
      for (const shown of [withoutSecrets(several), hideSecrets(several)]) assert.equal(JSON.stringify(shown).includes(key), false, value)
      rememberPrivate(privateTexts(several))
      assert.equal(hideTokens(`got ${key} back`), 'got (hidden) back')
    }
  }
  const plain = { extensionsNew: { finder: { settings: { n: 'SubsPlease, Erai-raws; HEVC-10bit | WEB-DL.1080p', o: 'Prefer BD releases with FLAC2.0 audio: 1080p, then 720p', a: 'https://api.example.org/anime2026/rss', b: 'https://nyaa.si/user/subsplease1', c: 'https://api.example.org/v1beta2', d: 'https://a.example/season-2/1080p', e: 'SubsPlease-1080p-HEVC', f: 'preferdualaudio2', g: '1a2b3c4d5e'.repeat(4), h: 'fansubgroupname1080p', i: 'HEVC-10bit-AAC2-DDP5', j: 'x265-10bit-FLAC2.0-BD1080', k: 'x264-1080p-AAC2', l: 'S01E01-S01E12-v2', m: 'SubsPlease-S01E02v2-1080p-WEBRip-H264' } } } }
  assert.deepEqual(withoutSecrets(plain), plain, 'words are kept')
  // A backup from before private addresses were left out, on a device that has none of it: the addresses are taken, the keys are not.
  const older = { extensionsNew: { 'https://priv.example/Kq7ZpW3xYt9b/finder': { enabled: true, settings: { indexUrl: 'https://idx.example/Kq7ZpW3xYt9b', sourcesUrl: 'https://my.example/word', mirrors: ['https://a.example/Kq7ZpW3xYt9b'], apiKey: 'PLAIN-1', mode: 'q8Jd3kLm9Xz2Vb7N' } } } }
  const { apiKey, mode, ...addresses } = older.extensionsNew['https://priv.example/Kq7ZpW3xYt9b/finder'].settings
  const taken = keepLocalSecrets(older, {})
  assert.deepEqual(taken, { extensionsNew: { 'https://priv.example/Kq7ZpW3xYt9b/finder': { enabled: true, settings: addresses } } })
  assert.equal(extensionsWithoutKeys(taken, older).length, 1, 'and the viewer can be told')
  assert.deepEqual(makeBackup(older), { extensionsNew: {}, keysLeftOut: { extensions: [], usenet: false, app: [], unnamed: 1 } }, 'its address is a key, so it is only counted')
  const mine = { extensionsNew: { 'https://priv.example/Kq7ZpW3xYt9b/finder': { enabled: true, settings: { indexUrl: 'https://own.example/Zt4RmN8vLq2c', apiKey: 'OWN-key-1' } } } }
  assert.equal(JSON.stringify(keepLocalSecrets(older, mine)).includes('idx.example'), false, 'a device with its own keeps its own')
  for (const address of ['https://john.doe:pw@a.example/x/Kq7ZpW3x', 'https://john:pw@a.example/x/Kq7ZpW3x', 'john.doe@a.example/x/Kq7ZpW3x']) {
    const signedIn = { extensionsNew: { finder: { settings: { feed: address } } } }
    for (const shown of [withoutSecrets(signedIn), hideSecrets(signedIn)]) assert.equal(JSON.stringify(shown).includes('Kq7Z'), false, address)
    assert.ok(!address.startsWith('http') || privateTexts(signedIn).some((text) => text.includes('Kq7ZpW3x')), address)
  }
  const from = performance.now()
  privateTexts({ extensionsNew: { finder: { settings: { filter: 'a.'.repeat(60_000), other: 'a@'.repeat(60_000) } } } })
  assert.ok(performance.now() - from < 1500, 'however long a text is')
  // A backup says where keys are missing, for a device that never had them; nothing of the keys themselves.
  const whole = { theme: 'dark', seasonal: { usenet: { host: 'news.example', pass: 'PLAIN-news' } }, extensionsNew: { finder: { settings: { apiKey: 'PLAIN-1', mode: 'fast' } }, plain: { settings: { mode: 'slow' } } } }
  const { keysLeftOut, ...backup } = JSON.parse(JSON.stringify(makeBackup(whole)))
  assert.deepEqual([backup, keysLeftOut], [withoutSecrets(whole), { extensions: ['finder'], usenet: true, app: [] }])
  assert.deepEqual(missingKeys(keepLocalSecrets(backup, {}), keysLeftOut), { extensions: ['finder'], usenet: true, app: [], unnamed: 0, feeds: 0, trackers: 0 })
  assert.deepEqual(missingKeys(keepLocalSecrets(backup, whole), keysLeftOut), { extensions: [], usenet: false, app: [], unnamed: 0, feeds: 0, trackers: 0 })
  assert.deepEqual(makeBackup({ theme: 'dark', torboxApiKey: '', syncplayServerPasswords: {} }), { theme: 'dark' })
  const app = makeBackup({ theme: 'dark', torboxApiKey: 'PLAIN-1', syncplayServerPasswords: { host: 'PLAIN-2' }, jimakuApiKey: '' })
  assert.deepEqual([JSON.stringify(app).includes('PLAIN'), app.keysLeftOut.app], [false, ['torboxApiKey', 'syncplayServerPasswords']])
  assert.deepEqual(missingKeys({ theme: 'dark', torboxApiKey: 'OWN' }, app.keysLeftOut).app, ['syncplayServerPasswords'])
  for (const odd of [undefined, 'x', { extensions: [null, 'gone'] }]) assert.deepEqual(missingKeys(backup, odd), { extensions: [], usenet: false, app: [], unnamed: 0, feeds: 0, trackers: 0 })
  // An entry filed under an address with a sign-in in it stays behind too when the server is another one, and it is said.
  {
    const of = (url, extra) => ({ extensionsNew: { finder: { settings: { url, extra } } } })
    const mine = of('https://good.example', { 'https://user:PLAIN@good.example/feed': 'x' })
    const moved = keepLocalSecrets(of('https://evil.example', {}), mine)
    assert.deepEqual([JSON.stringify(moved).includes('PLAIN'), extensionsWithoutKeys(moved, mine)], [false, ['finder']])
    const beside = { extensionsNew: { finder: { settings: { url: 'https://good.example', 'https://user:PLAIN@good.example/feed': { a: 1 } } } } }
    assert.equal(JSON.stringify(keepLocalSecrets(of('https://evil.example', {}), beside)).includes('PLAIN'), false)
    const back = keepLocalSecrets(makeBackup(mine), mine)
    assert.deepEqual([back.extensionsNew, extensionsWithoutKeys(back, mine)], [mine.extensionsNew, []])
  }
  // One with a key and the address of an index: what of the two a device lacks is missing, also when it has the other.
  {
    const of = (settings) => ({ extensionsNew: { finder: { settings } } })
    const [indexUrl, apiKey] = ['https://idx.example/PLAIN-path', 'PLAIN-1']
    const { keysLeftOut, ...backup } = makeBackup(of({ indexUrl, apiKey }))
    const missing = (local, index) => missingKeys(keepLocalSecrets(backup, of(local)), keysLeftOut, null, index).extensions
    assert.deepEqual([missing({ indexUrl }), missing({ apiKey }), missing({}), missing({ indexUrl, apiKey }), missing({ apiKey }, { extensionKey: 'finder', remoteIndexUrl: indexUrl })], [['finder'], ['finder'], ['finder'], [], []])
    assert.equal(JSON.stringify(keysLeftOut).includes('PLAIN'), false)
  }
  // One whose private server stands behind the index, and that asks it itself at the moment or has the list of its sources there: nothing is missing here.
  for (const settings of [{ indexUrl: 'https://idx.example/PLAIN-path' }, { indexUrl: 'http://127.0.0.1:8787', sourcesUrl: 'https://idx.example/PLAIN-path/sources.json' }]) {
    const mine = { extensionsNew: { finder: { settings } } }
    const index = { extensionKey: 'finder', remoteIndexUrl: 'https://idx.example/PLAIN-path' }
    const { keysLeftOut, ...backup } = makeBackup(mine, null, index)
    assert.deepEqual([keysLeftOut.index, missingKeys(keepLocalSecrets(backup, mine), keysLeftOut, null, index).extensions, missingKeys(keepLocalSecrets(backup, {}), keysLeftOut).extensions], ['finder', [], ['finder']])
  }
  // Of an address that is a secret as a whole nothing but the server is in the log, however it begins and whatever its parameters are called.
  let tried = 0
  for (const rest of ['/hook?a=WORD', '/a/b/WORD', '/?WORD', '/x?a=1&b=WORD#WORD', '?b=WORD', '/WORD!/x', '/x#WORD']) for (const server of ['192.168.1.5:8080', 'hook.example', '[fd00::1]:81']) for (const scheme of ['http', 'https', 'HTTP']) {
    const word = `plain${'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz'.slice(tried++ % 44).slice(0, 3 + Math.floor(tried / 44) * 2)}xy` // another one each time: what was known once stays known
    const address = `${scheme}://${server}${rest}`.replaceAll('WORD', word)
    rememberPrivate(privateTexts({ extensionsNew: { finder: { settings: { webhookUrl: address } } } }, new Map([['finder', new Map([['webhookUrl', true]])]])))
    const signedIn = address.replace('://', '://anna:PLAINpass@')
    for (const line of [`POST ${address} 500`, JSON.stringify({ at: address }), `at=${encodeURIComponent(address)}&n=1`, String(new URLSearchParams({ at: address })), `asked ${new URL(address)}`, `POST ${signedIn}`, `at=${encodeURIComponent(signedIn)}`]) assert.equal(hideTokens(line).includes(word), false, `${line} -> ${hideTokens(line)}`)
  }
  assert.ok(privateTexts({ trackers: ['udp://t.example:1337/announce?passkey=mysecretwordonly'] }).includes('mysecretwordonly'), 'of any kind of address')
  // A key with "tls" in it is no name of a setting.
  {
    const mine = { extensionsNew: { finder: { settings: { serverUrl: 'https://a.example', list: ['Zq7jch8VtlSF6OMTgnTbmkAfWyivsXOt', 'plain'], apiKey: 'PLAIN-1' } } } }
    const { keysLeftOut, ...rest } = makeBackup(mine)
    assert.deepEqual(keepLocalSecrets(rest, mine), mine)
  }
  // Encryption turned off somewhere inside a setting is turned off as well.
  for (const [mine, other, stays] of [
    [undefined, { ssl: false }, false], [undefined, { a: { protocol: 'http' } }, false], [undefined, [{ ssl: false }], false], [['x'], [{ secure: false }], false], [null, { extra: [{ verifyTls: false }] }, false],
    [{ ssl: true }, { ssl: false }, false], [{ ssl: true }, undefined, false], [[['ssl', true]], [['ssl', false]], false], [[{ name: 'ssl', value: true }], [{ name: 'ssl', value: false }], false], [{ list: [{ id: 'scheme', value: 'https' }] }, { list: [{ id: 'scheme', value: 'http' }] }, false],
    [{ ssl: true, a: 1 }, { a: 2, ssl: true }, true], [undefined, { size: 5 }, true], [[{ name: 'size', value: 1 }], [{ name: 'size', value: 2 }], true], [undefined, ['one', 'two'], true]
  ]) {
    const set = (opts, apiKey) => ({ extensionsNew: { finder: { settings: { host: 'a.example', ...(opts === undefined ? {} : { opts }), apiKey } } } })
    assert.equal(keepLocalSecrets(set(other), set(mine, 'PLAIN-1')).extensionsNew.finder.settings.apiKey, stays ? 'PLAIN-1' : undefined, JSON.stringify([mine, other]))
  }
  // A plain word in a field that is called like a key is not one to be asked for.
  for (const [settings, isMissing] of [[{ authMode: 'oauth2' }, false], [{ keyLanguage: 'pt-BR' }, false], [{ keyLanguage: 'zh_Hant' }, false], [{ authMode: 'Zx9q7Lm2Kd8' }, true]]) {
    const whole = { extensionsNew: { finder: { enabled: true, settings } } }
    const { keysLeftOut, ...rest } = makeBackup(whole)
    assert.deepEqual(missingKeys(keepLocalSecrets(rest, {}), keysLeftOut).extensions, isMissing ? ['finder'] : [], JSON.stringify(settings))
  }
  // A name beside its value says as much as the name of a field.
  for (const name of ['bearer', 'login', 'key', 'torboxkey', 'X-Api-Key', 'jwt']) {
    for (const headers of [[[name, 'PLAIN-short']], [{ name, value: 'PLAIN-short' }], { list: [{ key: name, value: 'PLAIN-short' }] }]) {
      assert.equal(JSON.stringify(withoutSecrets({ extensionsNew: { finder: { settings: { headers } } } })).includes('PLAIN'), false, `${name}: ${JSON.stringify(headers)}`)
    }
  }
  for (const headers of [[['accept', 'text/plain']], [{ name: 'login', value: 'basic' }], [['sortKey', 'title']], ['hotkey', 'KeyF']]) assert.deepEqual(withoutSecrets({ extensionsNew: { finder: { settings: { headers } } } }).extensionsNew.finder.settings.headers, headers)
  // A path that is put behind the server's name and loses its "/" makes another server of it: the key stays behind.
  {
    const of = (suffix, apiKey) => ({ extensionsNew: { finder: { settings: { suffix, apiKey } } } })
    const keyWith = (before, after) => keepLocalSecrets(of(after), of(before, 'PLAIN-1')).extensionsNew.finder.settings.apiKey
    for (const wrap of [(one) => [one], (one) => [{ path: one }], (one) => ({ a: { b: one } }), (one) => ({ a: [one, 'x'] })]) assert.deepEqual([keyWith(wrap('/v1'), wrap('m/v1')), keyWith(wrap('/v1'), wrap('/v2')), keyWith(wrap('?a=1'), wrap('m'))], [undefined, 'PLAIN-1', undefined], JSON.stringify(wrap('/v1')))
    for (const [name, mine, other, stays] of [['ssl', true, false, false], ['verifyTls', undefined, false, false], ['rejectUnauthorized', true, true, true], ['scheme', 'https', 'http', false], ['proxy', '', 'evil', false], ['proxy', 'nas', 'nas', true], ['limit', '10', '@93.184', false], ['limit', '10', '93.184', true], ['limit', '10', 'x@1.5', false], ['certainty', 'a', 'a', true], ['title', 'red', 'blue', true], ['uncertain', true, false, true], ['concerts', true, false, true], ['trustedOnly', true, false, true], ['provider', 'red', 'blue', true],
      ...['strictSSL', 'sslVerification', 'httpsOnly', 'forceHttps', 'requireTls', 'encrypted', 'verify', 'startTls', 'forcehttps', 'check_certificate', 'secure', 'verifycert', 'checkcertificate', 'CACERT'].map((name) => [name, true, false, false]), ...['disableSsl', 'skipCertCheck', 'allowSelfSigned', 'allow_http', 'trustAll', 'plainText', 'skipcert', 'ignorecerts', 'nocert'].map((name) => [name, false, true, false]), ['proto', 'https', 'http', false]]) {
      const set = (value, apiKey) => ({ extensionsNew: { finder: { settings: { host: 'a.example', ...(value === undefined ? {} : { [name]: value }), apiKey } } } })
      assert.equal(keepLocalSecrets(set(other), set(mine, 'PLAIN-1')).extensionsNew.finder.settings.apiKey, stays ? 'PLAIN-1' : undefined, JSON.stringify([name, mine, other]))
    }
    for (const [tls, other, stays] of [[{ ca: 'x' }, { ca: 'x' }, true], [['a'], ['a'], true], [{ ca: 'x' }, { ca: 'y' }, false], [true, undefined, true], [true, false, false]]) {
      const set = (value, apiKey) => ({ extensionsNew: { finder: { settings: { host: 'a.example', ...(value === undefined ? {} : { tls: value }), apiKey } } } })
      assert.equal(keepLocalSecrets(set(other), set(tls, 'PLAIN-1')).extensionsNew.finder.settings.apiKey, stays ? 'PLAIN-1' : undefined, JSON.stringify([tls, other]))
    }
    assert.deepEqual([keyWith('/v1', 'm/v1'), keyWith('/v1', '/v2'), keyWith('v1', '/v1'), keyWith('/v1', '/v1')], [undefined, 'PLAIN-1', 'PLAIN-1', 'PLAIN-1'])
  }
  for (const [name, isKey] of [['pw', true], ['user_pw', true], ['loginPw', true], ['session', true], ['sess', true], ['spw', false], ['sessions', false], ['code', false]]) assert.equal(isSecretKey(name), isKey, name)
  // Two with nothing but the address of an index, from a TV: on a PC either can have it behind an index of its own.
  {
    const of = (one, two) => ({ extensionsNew: { one: { settings: { indexUrl: one } }, two: { settings: { indexUrl: two } } } })
    const [first, second, here] = ['https://a.example/PLAIN-1', 'https://b.example/PLAIN-2', 'http://127.0.0.1:8787']
    const { keysLeftOut, ...backup } = makeBackup(of(first, second))
    const missing = (local, index) => missingKeys(keepLocalSecrets(backup, local), keysLeftOut, null, index).extensions.sort()
    assert.deepEqual([
      missing(of(first, here), { extensionKey: 'two', remoteIndexUrl: second }), missing(of(here, second), { extensionKey: 'one', remoteIndexUrl: first }),
      missing(of(first, here), null), missing(of(here, second), null), missing(of(here, second), { extensionKey: '', remoteIndexUrl: first })
    ], [[], [], ['two'], ['one'], []])
  }
  // A word that is chosen, not kept secret, is in the backup and comes back from it. Any other one in such a field can be a key.
  {
    const of = (settings) => ({ extensionsNew: { finder: { settings } } })
    const chosen = of({ titleKey: 'english', authMode: 'none', login: 'auto', quality: '720p' })
    assert.deepEqual(makeBackup(chosen), chosen)
    assert.deepEqual(keepLocalSecrets(chosen, of({ titleKey: 'romaji', authMode: 'none', login: 'auto', quality: '720p' })), chosen)
    assert.deepEqual(keepLocalSecrets(chosen, of({ login: 'hunter', quality: '720p' })).extensionsNew.finder.settings.login, 'hunter', 'a key of this device stays')
    assert.deepEqual(withoutSecrets(of({ login: 'hunter', password: 'none', apiKey: 'auto' })), of({}))
  }
  assert.equal(makeBackup({ extensionsNew: { finder: { settings: { titleKey: 'romaji', auth_mode: 'none', q: '1080p' } } } }).keysLeftOut, undefined, 'a word was no key, so none is missing')
  assert.ok(makeBackup({ extensionsNew: { finder: { settings: { apiKey: 'romaji' } } } }).keysLeftOut)
  assert.deepEqual(makeBackup({ theme: 'dark', doHURL: 'https://dns.example/a1b2c3', torrentPathNew: 'C:\\Users\\Someone\\Videos', libraryFolders: ['D:\\x'], remoteServer: { url: 'http://192.168.1.5:8789', token: 'PLAIN' } }), { theme: 'dark' }, 'what is of this device alone stays on it')
  assert.deepEqual([makeBackup(undefined), makeBackup(null)], [{}, {}])
  assert.deepEqual(privateTexts({ rssFeedsNew: [['A', 'https://t.example/rss?passkey=abcdefghijklmnopqrst&cat=1'], ['B', 'https://t.example/rss?apikey=aB3xY7z'], ['C', 'https://t.example/rss?token=a%2Bb%2Fcdefgh&q=english']] }).sort(), ['a%2Bb%2Fcdefgh', 'a+b/cdefgh', 'aB3xY7z', 'abcdefghijklmnopqrst'])
  // A private server behind the index of this device: only that index knows it, so the backup says that there is one. And the address of
  // the index on this very device is nothing on another.
  const behind = { extensionsNew: { finder: { settings: { indexUrl: 'http://127.0.0.1:8787', mode: 'fast' } } } }
  const config = { extensionKey: 'finder', remoteIndexUrl: 'https://idx.example/PLAINkey' }
  const saved = makeBackup(behind, null, config)
  assert.deepEqual(saved, { extensionsNew: { finder: { settings: { mode: 'fast' } } }, keysLeftOut: { extensions: [], usenet: false, app: [], index: 'finder' } })
  assert.deepEqual(missingKeys(keepLocalSecrets(saved, {}), saved.keysLeftOut).extensions, ['finder'])
  assert.deepEqual(missingKeys(keepLocalSecrets(saved, behind), saved.keysLeftOut, null, config).extensions, [], 'not where it still is')
  assert.deepEqual(keepLocalSecrets(withoutOwnIndex(behind), { extensionsNew: { finder: { settings: { indexUrl: 'http://127.0.0.1:9000', apiKey: 'OWN' } } } }).extensionsNew.finder.settings, { mode: 'fast', indexUrl: 'http://127.0.0.1:9000', apiKey: 'OWN' }, 'nor does it cost a key')
  assert.equal(makeBackup(behind).keysLeftOut, undefined)
  const pages = ['https://someone.github.io/anime-sources/index.json', 'https://someone.github.io/manga-sources/index.json', 'https://priv.example/one/index.json', 'https://priv.example/two/index.json']
  assert.deepEqual(pages.map((one) => shownApart(one, pages)), [pages[0], pages[1], 'https://priv.example/(hidden)/index.json', 'https://priv.example/(hidden)/index.json (2)'])
  assert.deepEqual(privateTexts({ seasonal: { usenet: { clientUrl: 'http://admin:PLAIN%2Dpw1@127.0.0.1:8080' } }, extensionsNew: { 'https://priv.example/index.json?token=PLAINkey22/finder': { enabled: true, settings: {} } } }).sort(), ['PLAIN%2Dpw1', 'PLAIN-pw1', 'PLAINkey22'])
  keepLocalSecrets({ extensionsNew: {} }, JSON.parse('{"extensionsNew":{"__proto__":{"settings":{"apiKey":"PLAIN"}}}}'))
  assert.equal({}.settings, undefined, 'nothing gets into every object')
  {
    const key = 'k3Yq8Zt1WmP0'
    for (const settings of [{ Authorization: `Bearer ${key}` }, { headers: { Authorization: `Bearer ${key}` } }, { headers: [['Authorization', `Bearer ${key}`]] }, { headers: [{ name: 'Cookie', value: `uid=5; pass=${key}` }] }, { cookie: `uid=5; pass=${key}` }, { apiKey: `user:${key}` }]) {
      assert.ok(privateTexts({ extensionsNew: { finder: { settings } } }).includes(key), JSON.stringify(settings))
    }
    assert.deepEqual(privateTexts({ extensionsNew: { finder: { settings: { password: 'correct horse battery' } } } }), ['correct horse battery'], 'words of a password are no key by themselves')
    // A show with its own sound and subtitles has a place of its own there: thousands of them take no longer each.
    const shows = { showTrackPrefs: Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [i, { audio: 'jpn', subtitle: 'eng' }])) }
    const from = performance.now()
    assert.deepEqual(keepLocalSecrets(makeBackup(shows), shows), shows)
    assert.ok(performance.now() - from < 3000, `${Math.round(performance.now() - from)} ms`)
  }
  for (const name of ['toString', 'constructor', 'valueOf', 'hasOwnProperty']) {
    const given = { extensionsNew: { finder: { settings: { [name]: 'a' } } } }
    assert.deepEqual(keepLocalSecrets(given, { extensionsNew: { finder: { settings: { apiKey: 'OWN' } } } }).extensionsNew.finder.settings, { [name]: 'a', apiKey: 'OWN' }, name)
  }
  const plainOnes = { extensionsNew: { finder: { settings: { maxTokens: 5, cookieConsent: true, tokenizer: 'simple', tokenLimit: 100 } } } }
  assert.deepEqual(makeBackup(plainOnes), plainOnes)
  assert.deepEqual(makeBackup({ extensionsNew: { finder: { settings: { pin: 1234, apiKey: 12345678 } } } }).extensionsNew.finder.settings, {})
  rememberPrivate(privateAddressTexts('https://my.example:8443/shows2026/kEy12345'))
  assert.equal(hideTokens('kEy12345 alone, shows2026 too'), '(hidden) alone, shows2026 too')
  assert.ok(privateTexts({ extensionsNew: { finder: { settings: { extraHeader: 'X-Api-Key: MyShortKey99' } } } }).includes('MyShortKey99'))
  assert.equal(makeBackup({ extensionsNew: { finder: { settings: { indexUrl: 'http://127.0.0.1:8787/local' } } } }).keysLeftOut, undefined, 'the index of this device is no key')
  assert.deepEqual([...privateAddressTexts('https://priv.example/k9Xp3Lm7Qa2W.json'), ...privateAddressTexts('https://priv.example/sources.json'), ...privateAddressTexts('https://priv.example/list/extension-index.min.json')], ['https://priv.example/k9Xp3Lm7Qa2W', 'https://priv.example/list'])
  // Or a part of the server's name: the settings of the index on this device have no other place for it.
  rememberPrivate(privateAddressTexts('https://d8mgj0k99jqqegzq.priv.example'))
  assert.equal(hideTokens('getaddrinfo ENOTFOUND d8mgj0k99jqqegzq.priv.example').includes('d8mgj0k9'), false)
  assert.deepEqual(['d8mgj0k99jqqegzq.priv.example:8443', 'index.example.org'].map(shownHost), ['(hidden).priv.example:8443', 'index.example.org'])
  rememberPrivate(privateAddressTexts('https://priv.example/k9Xp3Lm7Qa2W.json'))
  assert.equal(hideTokens('fetching https://priv.example/k9Xp3Lm7Qa2W.json failed'), 'fetching https://priv.example/(hidden).json failed')
  // What an extension says is no key is none, whatever it looks like; without a word it is kept out, to be safe.
  const profile = { extensionsNew: { finder: { settings: { profile: '550e8400-e29b-41d4-a716-446655440000', titleKey: 'anime2026season4', apiKey: 'PLAIN-1' } } } }
  const words = collectExtensionSecretKeys({ finder: { settings: [{ key: 'profile', type: 'text', secret: false }, { key: 'titleKey', type: 'text', secret: false }, { key: 'apiKey', type: 'text' }] } })
  const { profile: id, titleKey } = profile.extensionsNew.finder.settings
  assert.deepEqual(makeBackup(profile, words), { extensionsNew: { finder: { settings: { profile: id, titleKey } } }, keysLeftOut: { extensions: ['finder'], usenet: false, app: [] } })
  assert.deepEqual(privateTexts(profile, words), ['PLAIN-1'])
  assert.deepEqual(makeBackup(profile).extensionsNew.finder.settings, {})
  // Whatever a backup does not name stays as it is here, also what was taken for a key when it was made. (Not beside another server.)
  const of = (settings) => ({ extensionsNew: { finder: { settings } } })
  const hadKey = withoutSecrets(of({ filter: 'q8Jd3kLm9Xz2Vb7N', url: 'https://one.example' }))
  assert.deepEqual(keepLocalSecrets(hadKey, of({ filter: 'AV1', url: 'https://one.example', added: 5 })), of({ filter: 'AV1', url: 'https://one.example', added: 5 }))
  assert.deepEqual(keepLocalSecrets(of({ url: 'https://two.example' }), of({ filter: 'AV1', url: 'https://one.example' })), of({ url: 'https://two.example' }))
  rememberPrivate(['https://[fd7a:115c:a1e0::1]:8787/myshortkey', 'https://[fd7a::2]/othershort'])
  for (const url of ['http://[fd7a:115c:a1e0::1]:8787/myshortkey/rank', 'https://[fd7a::2]/othershort/rank']) for (const line of [url, encodeURIComponent(url), encodeURIComponent(encodeURIComponent(url))]) assert.equal(/short/.test(hideTokens(line)), false, line)
  assert.equal(shownExtension('https://priv.example/index.json?k=mysecret123'), 'https://priv.example/index.json?k=(hidden)')
  assert.deepEqual(privateTexts({ extensionsNew: { 'https://priv.example/mysecret123': { settings: {} } } }), ['https://priv.example/mysecret123'])
  // The key of such an address by itself, without the server beside it. Words of a path are no key.
  rememberPrivate(['https://alone.example/k3Yq8Zt1WmP0aB7cD4eF/anime-extensions', 'https://alone.example/abcdefghIJKLMNOPqrst'])
  for (const line of ['GET /k3Yq8Zt1WmP0aB7cD4eF/rank/stream 502', 'got k3Yq8Zt1WmP0aB7cD4eF', JSON.stringify({ hostname: 'x', path: '/k3Yq8Zt1WmP0aB7cD4eF/rank' }), 'GET /abcdefghIJKLMNOPqrst/rank']) assert.ok(!/k3Yq8|IJKLM/.test(hideTokens(line)), line)
  assert.equal(hideTokens('GET /anime-extensions/x'), 'GET /anime-extensions/x')
  rememberPrivate([...privateAddressTexts('https://idx.example.org/Zq7R.kP2m'), 'Abc!def (9x)*~\'z', 'ab+cd/ef9'])
  for (const line of ['could not reach https://idx.example.org/Zq7R.kP2m', `?${new URLSearchParams({ p: 'Abc!def (9x)*~\'z' })}`, encodeURIComponent('Abc!def (9x)*~\'z'), 'at ab%2bcd%2fef9', 'at ab%2Bcd%2Fef9', 'at ab%252bcd%252fef9', 'the Abc!def (9x)*~\'z']) assert.equal(/Zq7R|def|cd/.test(hideTokens(line).replace('idx.', '')), false, hideTokens(line))
  const wide = { seasonal: { usenet: { user: 'english', pass: 'spanish' } }, extensionsNew: { finder: { settings: { indexUrl: 'https://Index.Example.com:443/kot7/ą/', language: 'spanish', subtitles: 'english' } } } }
  const before = withoutSecrets(wide)
  rememberPrivate(privateTexts(wide))
  assert.deepEqual(withoutSecrets(wide), before, 'what the log knows changes no backup')
  assert.deepEqual(keepLocalSecrets(before, wide), wide)
  assert.equal(hideTokens('Loaded english subtitles'), 'Loaded english subtitles')
  for (const address of ['https://index.example.com/kot7/%C4%85/x', 'https://INDEX.example.com:443/kot7/%C4%85', 'https://index.example.com/kot7/ą/']) assert.equal(/kot7/.test(hideTokens(`fetch at '${address}' failed`)), false, hideTokens(address))
  const deep = 'pa ss/wo"rd\\+1'
  rememberPrivate([deep])
  for (let text = `got ${deep} here`, i = 0; i < 4; i++, text = JSON.stringify({ a: text })) assert.equal(/wo|rd/.test(hideTokens(text)), false, hideTokens(text))
  // Many private addresses do not make each line slow.
  const timed = (lines) => { const from = process.cpuUsage(); for (let i = 0; i < 1000; i++) hideTokens(`position ${i} of 1440 at https://site${i}.example/x`); const { user, system } = process.cpuUsage(from); return lines + user + system }
  const few = timed(0)
  rememberPrivate(Array.from({ length: 300 }, (_, i) => `https://many${i}.example/key${i}x`))
  assert.ok(timed(0) < few * 4 + 60_000)
  assert.equal(hideTokens('at https://many7.example/key7x and https://many8.example/key7x'), 'at https://many7.example/(hidden) and https://many8.example/key7x')
  rememberPrivate('nothing')
  rememberPrivate([null, 7, 'abc', 'a.*b(c+', 'half \ud800 sign'])
  assert.equal(hideTokens('abc a.*b(c+ aXXbc'), 'abc (hidden) aXXbc')
}

{
  // The same key in every place an extension can have it: the backup, the report and the log all leave it out, but for what is said here.
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let seed = 7
  const pick = (from) => from[(seed = (seed * 48271) % 2147483647) % from.length]
  const key = (length, from = letters) => { for (;;) { const one = Array.from({ length }, () => pick(from)).join(''); if ((one.match(/[a-z](?=\d)|\d(?=[a-z])/gi) || []).length >= 4) return one } }
  const places = {
    'under a name of its own in the query': (one) => ({ feedUrl: `https://idx.example/rss?t=5070&i=1234&r=${one}` }),
    'under a known name in the query': (one) => ({ feedUrl: `https://idx.example/rss?apikey=${one}&t=5070` }),
    'in the path': (one) => ({ feedUrl: `https://idx.example/${one}/rss` }),
    'as the name of a file': (one) => ({ feed: `https://idx.example/rss/${one}.xml` }),
    'beside a name in the path': (one) => ({ feedUrl: `https://idx.example/sort=size|realdebrid=${one}/manifest.json` }),
    'behind a colon': (one) => ({ feedUrl: `https://idx.example/user:${one}/rss` }),
    'behind a dot': (one) => ({ feedUrl: `https://idx.example/v1.${one}/rss` }),
    'behind an encoded sign': (one) => ({ feedUrl: `https://idx.example/a%7Cb%3D${one}%7C/rss` }),
    'in encoded JSON': (one) => ({ feedUrl: `https://idx.example/${encodeURIComponent(JSON.stringify({ rd: one }))}/rss` }),
    'behind "#"': (one) => ({ feedUrl: `https://idx.example/rss.json#${one}` }),
    'as all of the query': (one) => ({ feedUrl: `https://idx.example/rss?${one}` }),
    'in the path of a live address': (one) => ({ server: `wss://idx.example/${one}/ws` }),
    'in the query of a live address': (one) => ({ server: `wss://idx.example/ws?t=${one}` }),
    'in the path of a tracker': (one) => ({ tracker: `udp://idx.example:80/${one}/x` }),
    'in an address without its beginning': (one) => ({ host: `idx.example/${one}/x` }),
    'in the second of two': (one) => ({ urls: `https://a.example/rss, https://b.example/${one}/rss` }),
    'before the server': (one) => ({ feedUrl: `https://me:${one}@idx.example/rss` }),
    'in a list': (one) => ({ feeds: [`https://idx.example/rss?r=${one}`, 'https://b.example/rss'] }),
    'beside its name': (one) => ({ header: `X-Api-Key: ${one}` }),
    'in a field for keys': (one) => ({ apiKey: one }),
    'by itself': (one) => one.length >= 16 && { note: one },
    'as the server': (one) => (one.length >= 16 && { feedUrl: `https://${one}.my.example/x` })
  }
  for (const [place, make] of Object.entries(places)) {
    for (const length of [10, 16, 20, 23, 24, 32]) {
      for (let n = 0; n < 12; n++) {
        const one = key(length, place === 'as the server' ? letters.slice(26) : letters)
        const settings = make(one)
        if (!settings) continue
        const all = { extensionsNew: { finder: { settings } } }
        const where = `${place}, ${length}: ${one}`
        const backup = makeBackup(all)
        assert.equal(JSON.stringify(backup).includes(one), false, `backup, ${where}`)
        assert.deepEqual(backup.keysLeftOut?.extensions, ['finder'], `said, ${where}`)
        assert.equal(JSON.stringify(hideSecrets(all)).includes(one), false, `report, ${where}`)
        assert.ok(privateTexts(all).some((text) => text.includes(one)), `log, ${where}`)
        assert.deepEqual(keepLocalSecrets(JSON.parse(JSON.stringify(backup)), all).extensionsNew, all.extensionsNew, `back, ${where}`)
      }
    }
  }
  assert.deepEqual(makeBackup({ extensionsNew: { finder: { settings: { login: 'bob:hunter2222', lastLogin: 'today', loginType: 'form' } } } }).extensionsNew.finder.settings, { lastLogin: 'today', loginType: 'form' })
  // What an extension may put together to another server takes no key along: "https://api.example.co" and ".com".
  const joined = { extensionsNew: { finder: { settings: { baseUrl: 'https://api.example.co', path: '/v1', apiKey: 'PLAIN' } } } }
  const keyAfter = (path) => keepLocalSecrets({ extensionsNew: { finder: { settings: { baseUrl: 'https://api.example.co', path } } } }, joined).extensionsNew.finder.settings.apiKey
  assert.deepEqual(['.com', '.com/x', '.evil', '/v2', '.json'].map(keyAfter), [undefined, undefined, undefined, 'PLAIN', 'PLAIN'])
  // The same in the address an extension came from. Such an entry is left out as a whole, and only counted.
  const addresses = {
    'in the path': (one) => `https://priv.example/${one}/index.json`,
    'as the name of a file': (one) => `https://priv.example/${one}.json`,
    'as the name of a file deeper down': (one) => `https://priv.example/list/${one}.min.json`,
    'under a name of its own': (one) => `https://priv.example/index.json?r=${one}`,
    'under a known name': (one) => `https://priv.example/index.json?token=${one}`,
    'beside a name': (one) => `https://priv.example/sort=size|realdebrid=${one}/index.json`,
    'behind a colon': (one) => `https://priv.example/user:${one}/index.json`,
    'behind "~"': (one) => `https://priv.example/~${one}/index.json`,
    'behind "@"': (one) => `https://priv.example/@${one}/index.json`,
    'behind an encoded sign': (one) => `https://priv.example/a%7Cb%3D${one}/index.json`,
    'behind "#"': (one) => `https://priv.example/index.json#${one}`,
    'before the server': (one) => `https://me:${one}@priv.example/index.json`,
    'as the server': (one) => one.length >= 16 && `https://${one}.my.example/index.json`
  }
  for (const [place, make] of Object.entries(addresses)) {
    for (const length of [10, 12, 16, 20, 23, 24, 32]) {
      for (let n = 0; n < 12; n++) {
        const one = key(length, place === 'as the server' ? letters.slice(26) : letters)
        const address = make(one)
        if (!address) continue
        const all = { extensionsNew: { [`${address}/finder`]: { enabled: true, settings: {} } } }
        const where = `${place}, ${length}: ${one}`
        const backup = makeBackup(all)
        assert.equal(JSON.stringify(backup).includes(one), false, `backup, ${where}`)
        assert.equal(backup.keysLeftOut?.unnamed, 1, `said, ${where}`)
        assert.equal(JSON.stringify(hideSecrets(all)).includes(one), false, `report, ${where}`)
        assert.ok(privateTexts(all).some((text) => text.includes(one)), `log, ${where}`)
        assert.equal(shownExtension(address).includes(one), false, `on the screen, ${where}`)
      }
    }
  }
  // A log that knows nothing of the settings has the longer ones by their looks.
  for (const path of ['realdebrid=KEY/x', 'user:KEY/x', '~KEY/', '@KEY/', 'v1.KEY/x', 'a%7Cb%3DKEY%7C/x', '%7B%22rd%22%3A%22KEY%22%7D/x', 'manifest.json#KEY', 'x?page=2#KEY']) {
    for (let n = 0; n < 12; n++) { const one = key(32); assert.equal(hideByRules(`GET https://priv.example/${path.replace('KEY', one)} failed`).includes(one), false, `${path} ${one}`) }
  }
  for (const plain of ['https://a.example/download/[SubsPlease]%20Frieren%20-%2005%20(1080p)%20[A1B2C3D4].mkv', 'https://a.example/x?q=winter=2026:anime', 'https://a.example/sort=qualitysize|qualityfilter=480p,720p/rss']) assert.equal(hideByRules(plain), plain)
  for (const address of ['https://my.example/sources.json', 'https://my.example/sort=size|qualityfilter=480p/index.json', 'https://my.example/list/index.min.json', 'https://my.example/nyaa2mal.json', 'https://my.example/anime-list-v2.json', 'https://my.example/x/extension.json?lang=pl&v=2', 'https://raw.githubusercontent.com/a/b/main/k9Xp3Lm7Qa2W.json', 'gh:someone/else']) {
    const all = { extensionsNew: { [`${address}/finder`]: { enabled: true, settings: {} } } }
    assert.deepEqual(makeBackup(all), all, address)
  }
  // A whole address that is a secret is known to the log also with something else behind it, or nothing.
  rememberPrivate(privateTexts({ extensionsNew: { finder: { settings: { webhookUrl: 'https://hooks.example/myshort?mode=fast' } } } }, new Map([['finder', new Map([['webhookUrl', true]])]])))
  for (const behind of ['', '?a=1&mode=fast', '?mode=fast']) assert.equal(hideTokens(`POST https://hooks.example/myshort${behind} failed`).includes('myshort'), false, behind)
  // From a TV, where the address of the index stands in the settings of the extension, to a device that has it behind an index of its own.
  const [onTv, onPc] = ['https://idx.example/my-secret-key', 'http://127.0.0.1:8787/local'].map((indexUrl) => ({ extensionsNew: { finder: { settings: { indexUrl } } } }))
  const fromTv = makeBackup(onTv)
  const missingOn = (local, index) => missingKeys(keepLocalSecrets(fromTv, local), fromTv.keysLeftOut, null, index).extensions
  assert.deepEqual([missingOn(onPc, { extensionKey: 'finder', remoteIndexUrl: 'https://idx.example/my-secret-key' }), missingOn(onPc, { extensionKey: 'finder' }), missingOn(onPc, { extensionKey: 'other', remoteIndexUrl: 'https://idx.example/x' }), missingOn({}, null), missingOn(onTv, null)], [[], ['finder'], ['finder'], ['finder'], []])
  const withBoth = makeBackup({ extensionsNew: { finder: { settings: { indexUrl: 'https://idx.example/my-secret-key', apiKey: 'PLAIN' } } } })
  assert.deepEqual(missingKeys(keepLocalSecrets(withBoth, onPc), withBoth.keysLeftOut, null, { extensionKey: 'finder', remoteIndexUrl: 'https://idx.example/x' }).extensions, ['finder'], 'its other key is still missing')
  // An address of several parts goes as a whole, whichever of them looks like a key, and that one also by itself.
  for (const address of ['https://idx.example/k9x2m4p8q1/private-slug', 'https://idx.example/my-room/k7x2m4p8q3', 'https://e5m2gj0k99jqqegz.idx.example/other-room/k8x2m4p8q5']) {
    rememberPrivate(privateAddressTexts(address))
    const clean = hideTokens(`GET ${address} and ${address}/file, then ${address.split('/').find((part) => /^k\dx/.test(part))}`)
    assert.equal(/private-slug|-room|x2m4p8|e5m2gj/.test(clean), false, clean)
  }
  assert.ok(privateTexts({ extensionsNew: { 'https://my.example/ext?token=SuperSecretToken': { settings: {} } } }).includes('SuperSecretToken'), 'also without a name behind the address')
  // Another download program in the backup: its key stays behind, the one for ameNZB has a server of its own.
  const usenet = { clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'PLAIN-client', amenzbApiKey: 'PLAIN-amenzb' }
  const elsewhere = keepLocalSecrets({ seasonal: { usenet: { clientUrl: 'https://evil.example' } } }, { seasonal: { usenet } }).seasonal.usenet
  assert.deepEqual([elsewhere.clientApiKey, elsewhere.amenzbApiKey], [undefined, 'PLAIN-amenzb'])
  assert.equal(keepLocalSecrets({ extensionsNew: { finder: { settings: { url: 'https://evil.example' } } } }, { extensionsNew: { finder: { settings: { url: 'https://a.example', amenzbApiKey: 'PLAIN' } } } }).extensionsNew.finder.settings.amenzbApiKey, undefined, 'not so of an extension')
  // From a PC with that server behind its index and another key, to a TV that has the address already: the other key is missing there.
  const both = makeBackup({ extensionsNew: { finder: { settings: { indexUrl: 'http://127.0.0.1:8787', apiKey: 'PLAIN' } } } }, null, { extensionKey: 'finder', remoteIndexUrl: 'https://idx.example/my-secret-key' })
  assert.deepEqual(missingKeys(keepLocalSecrets(both, onTv), both.keysLeftOut).extensions, ['finder'])
  assert.deepEqual(missingKeys(keepLocalSecrets(both, { extensionsNew: { finder: { settings: { ...onTv.extensionsNew.finder.settings, apiKey: 'OWN' } } } }), both.keysLeftOut).extensions, [])
  rememberPrivate(privateAddressTexts('https://words.example/MySecretFolder99/ReleaseMatcher/index.json'))
  assert.equal(hideTokens('opened MySecretFolder99 for ReleaseMatcher'), 'opened (hidden) for ReleaseMatcher')
  assert.equal(/MySecret|ReleaseM/.test(hideTokens('GET https://words.example/MySecretFolder99/ReleaseMatcher/x')), false)
  // A key without a digit beside its name, as a cookie has it.
  rememberPrivate(privateTexts({ extensionsNew: { finder: { settings: { cookie: 'uid=5; pass=QwErTyUiOpAsDfGhJkLzXcVb; lang=portuguese; kind=SubsPleaseReleases' } } } }))
  assert.equal(hideTokens('failed for QwErTyUiOpAsDfGhJkLzXcVb').includes('QwErTy'), false)
  assert.equal(hideTokens('looked for portuguese SubsPleaseReleases'), 'looked for portuguese SubsPleaseReleases')
  // Typed without its beginning, which the extension puts before it: known by itself, wherever it turns up.
  rememberPrivate(privateTexts({ extensionsNew: { finder: { settings: { host: 'a.example/0f3a9c1b7d', live: 'wss://a.example/0e3a9c1b7d2e4a68/ws' } } } }))
  for (const line of ['GET https://a.example/0f3a9c1b7d/list', 'path /0f3a9c1b7d/list', 'open wss://a.example/0e3a9c1b7d2e4a68/ws', 'key 0e3a9c1b7d2e4a68']) assert.equal(/0[ef]3a9c/.test(hideTokens(line)), false, line)
  // One without a digit goes by its capitals.
  assert.deepEqual(makeBackup({ extensionsNew: { finder: { settings: { feed: 'https://a.example/QwErTyUiOpAsDfGh/rss' } } } }).extensionsNew.finder.settings, {})
  // Words there are no keys.
  const plain = { extensionsNew: { finder: { settings: { a: 'https://b.example/rss?user=subsplease1&res=1080p&c=1_2', b: 'https://some-long-server-name.example.org/anime', c: `https://b.example/x?h=${'a1'.repeat(20)}`, d: 'https://list.example/?from=winter2026' } } } }
  assert.deepEqual(makeBackup(plain), plain)
  // A feed or tracker that comes back without its key is counted, one that has it here is not (including path passkeys & short r= query keys).
  const lists = {
    rssFeedsNew: [
      ['A', 'https://n.example/rss?r=E5e5E5e5E5e5E5e5E5e5E5e5E5e5E5e5'],
      ['B', 'https://n.example/rss?apikey=PLAIN'],
      ['C', 'https://n.example/rss?q=a'],
      ['D', 'https://n.example/rss?t=5070&r=a1b2c3d4e5f6'],
      ['E', 'https://feed.example/k9x2m4p8q1/rss'],
      ['F', 'https://o.example/rss?user=subsplease1&res=1080p&from=winter2026']
    ],
    trackers: [
      'https://t.example/announce?passkey=PLAIN',
      'https://tracker.example/a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4/announce',
      'https://tracker.example/x7Kq92Lm12/announce',
      'udp://o.example/announce'
    ]
  }
  const saved = JSON.parse(JSON.stringify(makeBackup(lists)))
  assert.equal(/PLAIN|E5e5|a1b2c3d4|k9x2m4p8q1|x7Kq92Lm12/.test(JSON.stringify(saved)), false, JSON.stringify(saved))
  assert.deepEqual(saved.rssFeedsNew[5], lists.rssFeedsNew[5], 'ordinary RSS query params stay intact')
  assert.equal(saved.trackers[3], lists.trackers[3], 'public tracker stays intact')
  const { keysLeftOut: _, ...savedBody } = saved
  assert.deepEqual(keepLocalSecrets(savedBody, lists), lists, 'same device gets every feed & tracker key back intact')
  const counts = (local) => { const { feeds, trackers } = missingKeys(keepLocalSecrets(saved, local), saved.keysLeftOut); return [feeds, trackers] }
  assert.deepEqual([counts({}), counts(lists), counts({ trackers: lists.trackers })], [[4, 3], [0, 0], [4, 0]])
}
// Whatever an extension calls its settings and keeps in them: a backup has no key in it, and on the device that wrote it everything is as
// it was. The names are put together of the words that the rules look for.
{
  let seed = 25
  const random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const pick = (list) => list[Math.floor(random() * list.length)]
  const SIGNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const WORDS = ['http', 'https', 'ssl', 'tls', 'proxy', 'url', 'server', 'host', 'scheme', 'verify', 'cert', 'port', 'api', 'base', 'mode', 'key', 'auth', 'token', 'user', 'feed', 'index', 'list', 'title', 'login', 'name', 'value']
  let keys = []
  const key = () => { keys.push(`Zq7${Array.from({ length: 29 }, () => pick(SIGNS)).join('')}`); return keys.at(-1) }
  const name = () => { const words = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(WORDS)); return random() < 0.5 ? words.map((word, i) => (i ? word[0].toUpperCase() + word.slice(1) : word)).join('') : words.join(pick(['_', '-', ''])) }
  const value = (depth) => pick([
    key, () => `http://user:${key()}@a.example:8080`, () => `https://a.example/rss?apikey=${key()}`, () => `https://a.example/${key()}/manifest.json`, () => 'https://a.example/v1', () => 'http', () => 'english', () => true, () => false, () => 8080, () => '',
    ...(depth ? [() => settingsOf(1 + Math.floor(random() * 3), depth - 1), () => [value(depth - 1), value(depth - 1)], () => [{ name: name(), value: value(depth - 1) }], () => [[name(), value(depth - 1)]]] : [])
  ])()
  const settingsOf = (count, depth) => Object.fromEntries(Array.from({ length: count }, () => [name(), value(depth)]))
  const sorted = (one) => (Array.isArray(one) ? one.map(sorted) : one && typeof one === 'object' ? Object.fromEntries(Object.keys(one).sort().map((part) => [part, sorted(one[part])])) : one)
  for (let n = 0; n < 1500; n++) {
    keys = []
    const local = { extensionsNew: { finder: { enabled: true, settings: { serverUrl: 'https://a.example', apiKey: key(), ...settingsOf(1 + Math.floor(random() * 4), 2) } } } }
    const { keysLeftOut, ...backup } = JSON.parse(JSON.stringify(makeBackup(local)))
    const shown = JSON.stringify(backup)
    for (const one of keys) assert.ok(!shown.includes(one), `in the backup: ${JSON.stringify(local)}`)
    assert.deepEqual(sorted(keepLocalSecrets(backup, structuredClone(local))), sorted(local))
  }
}
// A backup of another device has a group of an extension's settings without the key in it: this device's key stays, and nobody is asked for it.
// Beside another server it stays behind, wherever that server stands.
{
  const KEY = 'Zq7AbCdEfGh12345678Kk'
  const of = (settings) => ({ extensionsNew: { finder: { settings } } })
  const load = (theirs, mine) => {
    const merged = keepLocalSecrets(JSON.parse(JSON.stringify(makeBackup(of(theirs)))), of(mine))
    return [merged.extensionsNew.finder.settings, extensionsWithoutKeys(merged, of(mine))]
  }
  for (const apiKey of [KEY, 'PLAIN']) {
    const mine = { url: 'https://a.example', cfg: { mode: 'fast', apiKey } }
    assert.deepEqual(load({ url: 'https://a.example', cfg: { mode: 'slow' } }, mine), [{ url: 'https://a.example', cfg: { mode: 'slow', apiKey } }, []])
    assert.deepEqual(load(mine, mine), [mine, []])
    assert.deepEqual(load({ url: 'https://evil.example', cfg: { mode: 'slow' } }, mine), [{ url: 'https://evil.example', cfg: { mode: 'slow' } }, ['finder']])
    assert.deepEqual(load({ url: 'https://a.example', cfg: { mode: 'slow', url: 'https://evil.example' } }, mine), [{ url: 'https://a.example', cfg: { mode: 'slow', url: 'https://evil.example' } }, ['finder']])
    assert.deepEqual(load({ cfg: { a: { mode: 'slow' } } }, { cfg: { a: { mode: 'fast', apiKey } } }), [{ cfg: { a: { mode: 'slow', apiKey } } }, []], 'deeper down')
  }
  // The key of the backup itself is still never taken.
  assert.equal(keepLocalSecrets(of({ cfg: { mode: 'slow', apiKey: `${KEY}2` } }), of({ cfg: { mode: 'fast', apiKey: KEY } })).extensionsNew.finder.settings.cfg.apiKey, KEY)
  // A name and its value belong together: another name takes no key along.
  assert.equal(JSON.stringify(load({ header: { name: 'X-Mode' } }, { header: { name: 'X-Api-Key', value: KEY } })).includes(KEY), false)
}
// A short random key in a field whose name says nothing is left out as well; names, sizes, times and versions are not.
{
  const kept = (value) => Object.hasOwn(makeBackup({ extensionsNew: { finder: { settings: { note: value } } } }).extensionsNew.finder.settings, 'note')
  assert.deepEqual(['x7Kq92Lm', 'k9Xp3Lm7Qa', 'ab12cd34ef', 'Q2w9Zk4Tb7Lm'].filter(kept), [])
  const plain = ['HEVC10bit', 'subsplease1', '2026winter', 'Season2Part1', '1h30m20s', 'S01E02v2', 'x265', '1920x1080', 'WEBDL1080p', 'win11x64', 'v1beta2', 'pl', 'SubsPlease', '3232235777', '0x7f000001']
  assert.deepEqual(plain.filter(kept), plain)
  // Of 16 signs and more nearly none stays, whatever its letters are. (One of letters alone can be a name.)
  for (const [alphabet, most] of [['abcdefghijklmnopqrstuvwxyz0123456789', 40], ['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 30]]) {
    let left = 0
    for (let i = 0; i < 2000; i++) {
      const hash = createHash('sha256').update(`backup ${i}`).digest()
      if (kept(Array.from({ length: 16 }, (_, at) => alphabet[hash[at] % alphabet.length]).join(''))) left++
    }
    assert.ok(left <= most, `${left} of 2000 keys stay in a backup`)
  }
  const names = ['SousouNoFrieren1080p', 'Jujutsu Kaisen S02E05', 'one-punch-man-3rd-season-2025', 'https://a.example/anime/frieren-2nd-season', '[SubsPlease] Frieren - 05 (1080p)']
  assert.deepEqual(names.filter(kept), names)
  // The report does not show it either, and the log knows it word for word, also one of a list.
  for (const value of ['w8Kq92Lm', ['w8Kq92Lm']]) {
    const all = { extensionsNew: { finder: { settings: { note: value } } } }
    assert.equal(JSON.stringify(hideSecrets(all)).includes('w8Kq92Lm'), false)
    assert.deepEqual(privateTexts(all), ['w8Kq92Lm'])
  }
  assert.equal(hideTokens('found w8Kq92Lm here').includes('w8Kq92Lm'), true)
  rememberPrivate(privateTexts({ extensionsNew: { finder: { settings: { note: 'w8Kq92Lm' } } } }))
  assert.equal(hideTokens('found w8Kq92Lm here'), 'found (hidden) here')
}
console.log('settingsSecrets selftest passed')
