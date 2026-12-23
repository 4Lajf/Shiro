// No sign-in token reaches the log or "Save Log" (security audit 2026-11-11, second pass, row 36). The real functions, and the
// real log library with the app's hook on it.
// Run: node --experimental-default-type=module common/modules/logSecrets.selftest.mjs
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { tokenNote, hideTokens, hideTokensInMessage } from './logSecrets.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

// Made-up values in the real shapes: nothing here signs in anywhere.
const ACCESS = `eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.${'a1B2c3D4'.repeat(40)}.${'Zz9_-x'.repeat(30)}`
const REFRESH = `def50200${'0a1b2c3d4e5f'.repeat(60)}`
const ODD = 'not-a-usual-shape-0123456789'

ok('a log line may say a token is there and how long it is, never any part of it', () => {
  assert.equal(tokenNote(ACCESS), `received, ${ACCESS.length} characters`)
  assert.equal(tokenNote(''), 'none')
  assert.equal(tokenNote(undefined), 'none')
  assert.equal(tokenNote(null), 'none')
  for (const token of [ACCESS, REFRESH, ODD]) {
    const note = tokenNote(token)
    for (let at = 0; at + 6 <= token.length; at += 3) assert.ok(!note.includes(token.slice(at, at + 6)), 'no run of the token is in the note')
  }
})

ok('the two lines an older version wrote come out of "Save Log" without their tokens', () => {
  const old = [
    `[2026-11-10 21:14:03.118] [debug] ui:settings Attempting to refresh authorization token ${ACCESS} with the refresh token ${REFRESH}`,
    `[2026-11-10 21:14:03.911] [debug] ui:settings Successfully refreshed authorization token, updated to token ${ACCESS} with the refresh token ${REFRESH}`,
    `[2026-11-10 21:14:04.000] [debug] ui:settings Attempting to refresh authorization token ${ODD} with the refresh token ${ODD}x`
  ].join('\n')
  const clean = hideTokens(old)
  for (const secret of [ACCESS, REFRESH, ODD, ACCESS.slice(40, 80), REFRESH.slice(20, 60)]) assert.ok(!clean.includes(secret))
  assert.equal(clean.split('\n').length, 3, 'the lines themselves stay')
  assert.ok(clean.includes('Attempting to refresh authorization token (hidden) with the refresh token (hidden)'))
  assert.ok(clean.includes('[2026-11-10 21:14:03.911] [debug] ui:settings Successfully refreshed'))
})

ok('a token, key or password is hidden in whatever line shows it', () => {
  const cases = [
    [`shiru://alauth/#access_token=${ACCESS}&token_type=Bearer&expires_in=31536000`, ACCESS],
    [`POST body refresh_token=${REFRESH}&grant_type=refresh_token`, REFRESH],
    [`{"token_type":"Bearer","access_token":"${ODD}","refresh_token":"${ODD}2"}`, ODD],
    [`headers: {"Authorization":"Bearer ${ODD}"}`, ODD],
    [`GET https://indexer.example/api?t=get&id=5&apikey=0123456789abcdef0123 failed`, '0123456789abcdef0123'],
    [`nntp login password=hunter2hunter2 refused`, 'hunter2hunter2'],
    [`token in the open ${ACCESS} mid-line`, ACCESS],
    [`refresh token alone ${REFRESH}`, REFRESH],
    ['remote token shiru-AbCdEf0123456789_xyz12345 leaked', 'shiru-AbCdEf0123456789_xyz12345'],
    ['GET https://user:supersecret@tracker.example/rss?passkey=myPassKey999 failed', 'supersecret'],
    ['GET https://user:supersecret@tracker.example/rss?passkey=myPassKey999 failed', 'myPassKey999']
  ]
  for (const [line, secret] of cases) {
    const clean = hideTokens(line)
    assert.ok(!clean.includes(secret), line.slice(0, 40))
    assert.ok(clean.includes('(hidden)'))
  }
  assert.equal(hideTokens('GET https://x.example/api?t=get&apikey=abc123&id=5'), 'GET https://x.example/api?t=get&apikey=(hidden)&id=5', 'the rest of the line stays')
})

ok('ordinary lines are left exactly as they are', () => {
  for (const line of [
    '[2026-11-11 20:00:00.000] [debug] ui:torrent Adding torrent {"torrentID":"magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&dn=Show"}',
    'Failed to refresh MyAnimeList User Token the refresh token has likely expired: {}',
    'Failed to refresh MyAnimeList User Token as the refresh token could not be fetched!',
    'Refreshing the MyAnimeList sign-in (access token: received, 912 characters; refresh token: received, 720 characters)',
    'requesting {"headers":{"Authorization":"[redacted]"}}',
    'Searching {"search":"password of the token bearer","page":1}',
    ''
  ]) assert.equal(hideTokens(line), line)
  for (const value of [null, undefined, 42, { access_token: 'x' }]) assert.equal(hideTokens(value), value, 'what is not a text is handed back')
})

ok('the hook cleans the texts of one log message and keeps its other parts', () => {
  const error = new Error('boom')
  const message = { level: 'debug', data: [`updated to token ${ACCESS} with the refresh token ${REFRESH}`, 7, error, `Bearer ${ODD}`] }
  const out = hideTokensInMessage(message)
  assert.equal(out, message)
  assert.deepEqual(out.data, ['updated to token (hidden) with the refresh token (hidden)', 7, error, 'Bearer (hidden)'])
  assert.equal(hideTokensInMessage(null), null)

  // Errors and plain objects carrying secrets are also scrubbed without mutating clean Error references.
  const leakyErr = new Error(`request failed with Bearer ${ODD}`)
  const leakyObj = { url: `https://user:supersecret@tracker.example/rss?passkey=${ODD}`, nested: { token: ACCESS } }
  const msg2 = { level: 'error', data: [leakyErr, leakyObj] }
  hideTokensInMessage(msg2)
  assert.ok(!String(msg2.data[0].message).includes(ODD))
  assert.ok(!String(msg2.data[0].stack).includes(ODD))
  assert.ok(!JSON.stringify(msg2.data[1]).includes('supersecret'))
  assert.ok(!JSON.stringify(msg2.data[1]).includes(ODD))
  assert.ok(!JSON.stringify(msg2.data[1]).includes(ACCESS))
})

// The app's log library itself (its Node build), with the hook attached the way electron/src/main/debugger.js attaches it.
ok('with the hook on the real log library, a line that prints a token is written without it', () => {
  const require = createRequire(new URL('../../electron/package.json', import.meta.url))
  const log = require('electron-log/node')
  const logger = log.create({ logId: 'logSecrets-selftest' })
  for (const name of Object.keys(logger.transports)) delete logger.transports[name] // nothing goes to a file or the console here
  const written = []
  const capture = (message) => { written.push(message.data.map(String).join(' ')) }
  capture.level = 'silly'
  capture.transforms = []
  logger.transports.capture = capture
  logger.hooks.push(hideTokensInMessage)
  logger.debug(`Successfully refreshed authorization token, updated to token ${ACCESS} with the refresh token ${REFRESH}`)
  logger.info('answer', `shiru://alauth/#access_token=${ACCESS}&token_type=Bearer`)
  assert.equal(written.length, 2)
  for (const line of written) for (const secret of [ACCESS, REFRESH]) assert.ok(!line.includes(secret))
  assert.equal(written[0], 'Successfully refreshed authorization token, updated to token (hidden) with the refresh token (hidden)')
  // Fault check: the same library without the hook writes the token, so the check above is the hook's doing.
  const bare = log.create({ logId: 'logSecrets-selftest-bare' })
  for (const name of Object.keys(bare.transports)) delete bare.transports[name]
  const bareWritten = []
  const bareCapture = (message) => { bareWritten.push(message.data.map(String).join(' ')) }
  bareCapture.level = 'silly'
  bareCapture.transforms = []
  bare.transports.capture = bareCapture
  bare.debug(`updated to token ${ACCESS}`)
  assert.ok(bareWritten[0].includes(ACCESS))
})

ok('B2-7: wol tokens, single-quoted secrets, and secret-named object keys are scrubbed', () => {
  const wolTok = 'wol-' + 'a1b2c3d4'.repeat(4)
  assert.equal(hideTokens(`wake relay header ${wolTok}`).includes(wolTok), false)
  assert.equal(hideTokens(`{ token: 'secretSingleQuote123' }`).includes('secretSingleQuote123'), false)
  const msg = { level: 'debug', data: [{ wolToken: wolTok, clientApiKey: 'nzbSecretKey99', safeField: 'keep-me' }] }
  hideTokensInMessage(msg)
  assert.equal(JSON.stringify(msg.data[0]).includes(wolTok), false)
  assert.equal(JSON.stringify(msg.data[0]).includes('nzbSecretKey99'), false)
  assert.equal(msg.data[0].safeField, 'keep-me')
})

ok('a key in the path of an address is hidden, ordinary addresses are not', () => {
  const key = 'k3Yq8Zt1WmP0aB7cD4eF6gH9jK2lM5nO_rS-uVxXyZ1'
  for (const line of [`fetch https://index.example.org/${key}/health.json failed`, `at "https://index.example.org/${key}"`, `http://192.168.1.5:8789/remote/v1/index/${'0f1e2d3c'.repeat(6)}/site.json`]) {
    const shown = hideTokens(line)
    assert.equal(shown.includes(key) || shown.includes('0f1e2d3c0f1e'), false, shown)
    assert.ok(shown.includes('(hidden)'))
  }
  for (const after of [': timeout', '.', ' ', '|x', '&a=1', '%20', '\\"}', '?q=1', '#x', ')']) {
    const shown = hideTokens(`GET https://index.example.org/${key}${after}`)
    assert.equal(shown.includes(key), false, JSON.stringify(after))
  }
  for (const scheme of ['udp', 'wss', 'http']) assert.equal(hideTokens(`${scheme}://tracker.example:80/${key}/announce`).includes(key), false, scheme)
  for (const tracker of [`https://tracker.example/${key}/announce`, 'https://tracker.example/announce?passkey=OWN-passkey-1']) {
    const magnet = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Show&tr=udp%3A%2F%2Fopen.example%3A80&tr.1=${encodeURIComponent(tracker)}&ws=${encodeURIComponent(tracker)}&as=${encodeURIComponent(tracker)}&xs=${encodeURIComponent(tracker)}&xl=7`
    const shown = hideTokens(`torrent added ${magnet}`)
    assert.equal(shown.includes(key) || shown.includes('OWN-passkey-1'), false, shown)
    assert.ok(shown.includes('a'.repeat(40)) && shown.includes('&dn=Show') && shown.endsWith('&xl=7'), 'the rest of the link stays readable')
  }
  const escaped = `https://index.example.org/${key}/health.json`
  for (const written of [encodeURIComponent(escaped), encodeURIComponent(encodeURIComponent(escaped)), escaped.replaceAll('/', '\\/')]) {
    const shown = hideTokens(`proxy ?u=${written} failed`)
    assert.equal(shown.includes(key), false, shown)
    assert.ok(shown.includes('health.json'), 'the rest of the address stays readable')
  }
  for (const name of ['authkey', 'torrent_pass', 'rsskey', 'auth_token', 'sig']) {
    for (const line of [`https://t.example/rss?t=1&${name}=OWNkey9&q=show`, encodeURIComponent(`https://t.example/rss?t=1&${name}=OWNkey9&q=show`)]) {
      const shown = hideTokens(line)
      assert.ok(!shown.includes('OWNkey9') && /q(=|%3D)show/.test(shown), shown)
    }
  }
  for (const passkey of ['a1b2c3d4e5f6a7b8c9d0e1f2', 'b'.repeat(40), 'abcdefghijklmnopqrstuvwx']) assert.equal(hideTokens(`https://t.example/${passkey}/announce`), 'https://t.example/(hidden)/announce')
  assert.equal(hideTokens('udp://tracker.opentrackr.org:1337/announce?keywords=one'), 'udp://tracker.opentrackr.org:1337/announce?keywords=one')
  // Not only texts are logged.
  const address = `https://index.example.org/${key}/x`
  const cause = new Error('failed', { cause: new Error(`GET ${address}`) })
  const logged = hideTokensInMessage({ data: [new URL(address), new Map([['at', address], ['token', 'PLAIN-word']]), new Set([address]), cause] }).data
  assert.equal([String(logged[0]), ...logged[1].values(), ...logged[2], logged[3].cause.message].some((text) => text.includes(key) || text.includes('PLAIN-word')), false)
  const loop = new Error('round'); loop.cause = loop
  assert.equal(hideTokensInMessage({ data: [loop] }).data[0], loop)
  // Keys as they are really made: none of many slips through, however its dashes fall.
  let missed = 0
  for (let i = 0; i < 20_000; i++) {
    const made = createHash('sha256').update(String(i)).digest().subarray(0, i % 2 ? 32 : 24).toString('base64url')
    if (hideTokens(`https://index.example.org/${made}: 404`).includes(made)) missed++
  }
  assert.ok(missed <= 2, `${missed} of 20000 keys were shown`) // the same 20000 every run
  for (const line of [
    'https://myanimelist.net/anime/52991/Sousou_no_Frieren_Beyond_Journeys_End_2nd_Season',
    'https://example.org/re-zero-kara-hajimeru-isekai-seikatsu-3rd-season-part-2/watch',
    `https://cache.example/torrent/${'a1b2c3d4e5'.repeat(4)}`
  ]) assert.equal(hideTokens(line), line)
})

console.log(`logSecrets selftest: ${passed} passed`)
