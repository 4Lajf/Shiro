// No sign-in token reaches the log or "Save Log" (security audit 2026-11-11, second pass, row 36). The real functions, and the
// real log library with the app's hook on it.
// Run: node --experimental-default-type=module common/modules/logSecrets.selftest.mjs
import { createHash } from 'node:crypto'
import { inspect } from 'node:util'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { tokenNote, hideTokens, hideTokensInMessage, rememberPrivate } from './logSecrets.js'
import { RULES } from './logRules.js'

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
    ['the password is: hunter2hunter2', 'hunter2hunter2'],
    ['pairing code 482913 accepted', '482913'],
    ['PIN is 4829', '4829'],
    ['pairing code: 482913', '482913'],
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
  assert.equal(hideTokens("apiKey => 'aB3dE5fG7hJ9kL1mN2pQ', lang => 'pl'"), "apiKey => '(hidden)', lang => 'pl'")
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

ok('a long run of the same letters in an address takes no time', () => {
  const from = performance.now()
  for (const run of ['X', 'Is', 'Ok', 'Ab', 'Abc', 'aB', 'x9', 'Abc1', 'S01E02', '-', 'X-', 'a.', 'X.']) for (const end of ['b', 'bb', '1b', '!', '_9x']) for (const line of [(text) => `https://a.example/${text}`, (text) => `https://${text}.example/x`, (text) => `getaddrinfo ENOTFOUND ${text}`]) hideTokens(line(run.repeat(2000) + end))
  assert.ok(performance.now() - from < 5000, `${Math.round(performance.now() - from)} ms`)
})

ok('the hook cleans the texts of one log message and keeps its other parts', () => {
  const error = new Error('boom')
  error.stack = 'Error: boom\n    at run (app.js:1:1)' // not the folder the test runs in: its name can look like a key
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

ok('a key said in a sentence is hidden, and what is said about one stays', () => {
  for (const line of ['Password is hunter2secret', 'password was hunter2secret.', 'password is "hunter2secret"', 'token is hunter2secret', 'apiKey is \'hunter2secret\'', 'the passkey is hunter2secret, sent']) assert.equal(hideTokens(line).includes('hunter2'), false, line)
  assert.equal(hideTokens('password is "only words"'), 'password is "(hidden)"')
  for (const line of ['password "hunter2secret" rejected', 'the api_key \'hunter2secret\' is old']) assert.equal(hideTokens(line).includes('hunter2'), false, line)
  for (const line of [`headers.set('X-Api-Key', 'hunter2secret')`, 'localStorage.setItem("token", "hunter2secret")', `setApiKey('hunter2secret')`]) assert.equal(hideTokens(line).includes('hunter2'), false, line)
  assert.equal(hideTokens(`t('title', 'hunter2secret')`), `t('title', 'hunter2secret')`)
  for (const line of ['token "auth" missing', 'password is wrong', 'token is expired', 'The API key is required for this source', 'token was rejected (401)', 'password is not set, code 40012']) assert.equal(hideTokens(line), line)
})

ok('what holds a key without showing it, and a code of digits, is hidden under the name of a key', () => {
  const [shown] = hideTokensInMessage({ data: [{ auth: new Headers({ 'x-own': 'PLAIN-1' }), password: new Error('PLAIN-2'), token: new Request('https://a.example/', { headers: { 'x-own': 'PLAIN-3' } }), pinCode: 123456, passcode: 654321, pin_code: 111222, count: 5 }] }).data
  assert.deepEqual(shown, { auth: '(hidden)', password: '(hidden)', token: '(hidden)', pinCode: '(hidden)', passcode: '(hidden)', pin_code: '(hidden)', count: 5 })
  assert.equal(/\d/.test(hideTokens('{"pinCode":123456,"passcode":654321}')), false)
  class Own { #key; constructor (key) { this.#key = key } toJSON () { return this.#key } [Symbol.for('nodejs.util.inspect.custom')] () { return this.#key } }
  const when = new Date(0)
  const cleaned = hideTokensInMessage({ data: [{ token: new Own('PLAIN-4'), nested: { secret: new Own('PLAIN-5') }, password: {}, tokens: [], tokenTime: when }] }).data
  assert.equal(`${JSON.stringify(cleaned)}${inspect(cleaned, { depth: 5 })}`.includes('PLAIN'), false)
  assert.deepEqual([cleaned[0].password, cleaned[0].tokens, cleaned[0].tokenTime], [{}, [], when], 'an empty one says that there is none')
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
  assert.ok(hideTokens("{ syncplayServerPasswords: Map(1) { 'sync.pl:8997' => 'PLAIN' }, ok: 'yes' }").endsWith("(hidden), ok: 'yes' }"))
  for (const line of ['signature: ok', 'https://t.example/announce/', 'https://t.example/announcements/show-2', 'bypass: yes', '{"compass":"north"}', 'passed: 12', 'postcode=12']) assert.equal(hideTokens(line), line)
  assert.equal(hideTokens('https://t.example/rss?lang_code=pl&postcode=1'), 'https://t.example/rss?lang_code=pl&postcode=1')
  for (const line of ['https://t.example/?page=rss&q=SousouNoFrieren2ndSeason1080p', 'https://t.example/rss?bypass=1&hotkey=abc', 'https://t.example/tracker/announce']) assert.equal(hideTokens(line), line)
  for (const name of ['authkey', 'torrent_pass', 'rsskey', 'auth_token', 'sig', 'code', 'auth_code', 'access_code', 'device_code', 'user-code', 'inviteCode']) {
    for (const line of [`https://t.example/rss?t=1&${name}=OWNkey9&q=show`, encodeURIComponent(`https://t.example/rss?t=1&${name}=OWNkey9&q=show`)]) {
      const shown = hideTokens(line)
      assert.ok(!shown.includes('OWNkey9') && /q(=|%3D)show/.test(shown), shown)
    }
  }
  for (const passkey of ['a1b2c3d4e5f6a7b8c9d0e1f2', 'b'.repeat(40), 'abcdefghijklmnopqrstuvwx', 'a1b2c3d4']) assert.equal(hideTokens(`https://t.example/${passkey}/announce`), 'https://t.example/(hidden)/announce')
  assert.equal(hideTokens('udp://tracker.opentrackr.org:1337/announce?keywords=one'), 'udp://tracker.opentrackr.org:1337/announce?keywords=one')
  assert.equal(hideTokens('host=a password=b port=3 kept'), 'host=a password=(hidden) port=3 kept')
  // Not only texts are logged.
  const address = `https://index.example.org/${key}/x`
  const cause = new Error('failed', { cause: new Error(`GET ${address}`) })
  const logged = hideTokensInMessage({ data: [new URL(address), new Map([['at', address], ['token', 'PLAIN-word']]), new Set([address]), cause] }).data
  assert.equal([String(logged[0]), ...logged[1].values(), ...logged[2], logged[3].cause.message].some((text) => text.includes(key) || text.includes('PLAIN-word')), false)
  const failed = Object.assign(new Error('failed'), { url: address, token: 'PLAIN-word', code: 'E1' })
  const [source, seenError] = hideTokensInMessage({ data: [{ [address]: { on: true } }, failed] }).data
  assert.equal(JSON.stringify([source, seenError.url, seenError.token]).match(/PLAIN-word|k3Yq8Z/), null, 'names of entries and what an error carries')
  assert.equal(seenError.code, 'E1')
  const loop = new Error(`round ${address}`); loop.cause = loop
  const [round] = hideTokensInMessage({ data: [loop] }).data
  assert.ok(round.cause === round && !round.message.includes(key), 'an error that names itself as its cause')
  const shared = new Error(`GET ${address}`)
  const both = { first: shared, again: [shared, { shared }] }
  const [seenTwice] = hideTokensInMessage({ data: [both] }).data
  for (const one of [seenTwice.first, seenTwice.again[0], seenTwice.again[1].shared]) assert.equal(one.message.includes(key), false, 'an object met twice is clean both times')
  const plain = { a: [1, { b: 'fine' }], e: new Error('fine') }; plain.e.stack = 'Error: fine'; plain.again = plain.a
  assert.equal(hideTokensInMessage({ data: [plain] }).data[0], plain, 'nothing to hide, nothing copied')
  for (const written of ['https://me:a%40PASS-word@t.example/rss', 'https://me:a@PASS-word@t.example/rss', encodeURIComponent('https://me:a%40PASS-word@t.example/rss'), encodeURIComponent(encodeURIComponent('https://me:PASS-word@t.example/rss')), 'https://me:PASS-word@t.example/rss', encodeURIComponent('https://me:PASS-word@t.example/rss'), 'https:\\/\\/me:PASS-word@t.example\\/rss']) {
    const shown = hideTokens(`u=${written} failed`)
    assert.ok(!shown.includes('PASS-word') && shown.includes('t.example'), shown)
  }
  assert.equal(hideTokens('https://www.youtube.com/@channel and https://a.example/x?to=me@b.example'), 'https://www.youtube.com/@channel and https://a.example/x?to=me@b.example')
  const named = { authkey: 'PLAIN-1', torrent_pass: 'PLAIN-2', rsskey: 'PLAIN-3', passphrase: 'PLAIN-4', monkeys: 'kept' }
  for (const text of [JSON.stringify(named), JSON.stringify(JSON.stringify(named)), JSON.stringify(hideTokensInMessage({ data: [named] }).data[0]), "{ authkey: 'PLAIN-1', rsskey: 'PLAIN-3', monkeys: 'kept' }"]) {
    const shown = hideTokens(text)
    assert.ok(!/PLAIN/.test(shown) && shown.includes('kept'), shown)
  }
  // A quote inside the password does not end it, at any depth, and neither does the end of a line that was cut.
  const quoted = JSON.stringify({ user: 'u', password: 'aa"PLAIN\\"PLAIN', next: 'kept' })
  for (const text of [quoted, JSON.stringify(quoted), JSON.stringify(JSON.stringify(quoted)), "{ password: 'it\\'s PLAIN', next: 'kept' }"]) {
    const shown = hideTokens(text)
    assert.ok(!shown.includes('PLAIN') && shown.includes('kept'), shown)
  }
  for (const cut of ['{"password":"PLAIN and cut', '{"password":"PLAIN\\', '{"password":"PLAIN\\\nPLAIN"}', "{ password: 'PLAIN\\"]) assert.equal(hideTokens(cut).includes('PLAIN'), false, cut)
  // No line, however long and odd, holds the app up.
  for (const piece of ['x-', 'token', '"token', '?key', '%25', '\\"token', 'https://a', 'key=', "'pass", 'bearer ', '\\\\', 'cookie', '/a1', 'eyJa.', 'token:{', '"tokens":[', 'token%3D', 'token:{}', '"token":"a",']) {
    const from = performance.now()
    hideTokens(piece.repeat(Math.ceil(100_000 / piece.length)))
    assert.ok(performance.now() - from < 1500, `${piece} took ${Math.round(performance.now() - from)} ms`)
  }
  const request = { headers: { Authorization: 'Basic PLAIN', 'Proxy-Authorization': 'Basic PLAIN', Cookie: 'sid=PLAIN', 'Set-Cookie': 'PLAIN', 'X-Auth': 'PLAIN', 'X-My-Auth': 'PLAIN', Accept: 'kept' }, serverPasswords: { 'host.example:8999': 'PLAIN' }, tokens: ['PLAIN'], tokenCount: 3 }
  const [cleanRequest, headers, query, named2] = hideTokensInMessage({ data: [request, new Headers({ authorization: 'Basic PLAIN', accept: 'kept' }), new URLSearchParams({ apikey: 'PLAIN', q: 'kept' }), new URLSearchParams('q=kept')] }).data
  assert.ok(!/PLAIN/.test(JSON.stringify([cleanRequest, headers, String(query)])) && cleanRequest.headers.Accept === 'kept' && headers.accept === 'kept' && String(query).includes('q=kept') && cleanRequest.tokenCount === 3)
  assert.equal(String(named2), 'q=kept')
  for (const text of [JSON.stringify(request), JSON.stringify(JSON.stringify(request)), "{ serverPasswords: { 'host.example:8999': 'PLAIN' }, x: 'kept' }", 'authkey=PLAIN torrent_pass=PLAIN token=PLAIN rsskey=PLAIN user_password=PLAIN my_pass=PLAIN kept', '{\\"pass\\":\\"PLAIN\\",\\"a\\":\\"kept\\"}']) {
    const shown = hideTokens(text)
    assert.ok(!shown.includes('PLAIN') && shown.includes('kept'), shown)
  }
  for (const header of ['Authorization: ApiKey PLAIN123', 'Authorization: Digest username="PLAIN", response="PLAIN"', 'authorization=Custom-Scheme PLAIN-abc.def', '{\\"x-custom-key\\":\\"PLAIN\\"}', 'Authorization: Bearer PLAIN']) assert.equal(hideTokens(header).includes('PLAIN'), false, header)
  const many = new AggregateError([new Error(`GET ${address}`)], 'all failed')
  const [oneOfMany, inMap] = hideTokensInMessage({ data: [many, { serverPasswords: new Map([['host', 'PLAIN']]), tokens: new Set(['PLAIN']) }] }).data
  assert.equal(oneOfMany.errors[0].message.includes(key), false)
  assert.equal(inspect(inMap).includes('PLAIN'), false)
  for (const header of ['Authorization: OAuth oauth_consumer_key="PLAIN", oauth_token="PLAIN"', 'Authorization: AWS4-HMAC-SHA256 Credential=PLAIN, Signature=PLAIN', "Cookie: session=PLAIN; note='PLAIN'", '{"x-custom-auth": "pre\'PLAIN"}', '{"pwd":"PLAIN","accessKey":"PLAIN","privateKey":"PLAIN","auth":"PLAIN","pin":"PLAIN"}', 'socks5://me:PLAIN@proxy.example:1080', 'X-Emby-Authorization: MediaBrowser Client="a", Token="PLAIN"', 'apiKey: PLAINvalue1', 'password: PLAIN', 'secret = PLAIN{x}', 'userPassword: a(PLAIN)b', 'pin: PLAIN', 'Api-Key: PLAIN', 'apiKey = PLAINvalue1', 'apiKey="PLAIN"', '{"code_verifier":"PLAIN"}', 'pwd=PLAIN&a=1', 'access_key=PLAIN&a=1', 'x-api-key="PLAIN"', 'authorization="Basic PLAIN"', 'Set-Cookie: "session"=PLAIN; Path=/', 'Authorization: "Basic" PLAIN', 'X-Api-Key: \\PLAIN', 'my_pass%3DPLAIN', "apiKey => 'PLAIN'", "Map(1) { 'password' => 'PLAIN' }", "URLSearchParams { 'apikey' => 'PLAIN' }", '{"name":"password","value":"PLAIN"}', JSON.stringify(JSON.stringify({ name: 'token', value: 'a"PLAIN' })), 'apiKey => PLAIN1234', 'apiKey -> PLAIN1234', 'sessionid=PLAIN12', 'a=1; SID=PLAIN12', 'PHPSESSID=PLAIN12', 'sent Basic PLAINplain12=',  "https://me:a':PLAIN@t.example/x", 'https://me:a"PLAIN@t.example/x', "token=a':PLAIN", 'indexUrl=https%3A%2F%2Findex.example.org%3A8443%2FPLAIN%2Fhealth', 'indexUrl=https%3A%2F%2F%5Bfd00%3A%3A1%5D%3A8443%2FPLAIN', 'indexUrl: https://index.example.org/PLAIN,PLAIN/health', 'indexUrl=https%3A%2F%2Findex.example.org%2FPLAIN%2Fhealth', '["indexUrl","https://index.example.org/PLAIN"]', 'password=abc"PLAIN', 'token=abc"PLAIN', 'pairingCode=PLAIN', 'run --password PLAIN', 'run --password "my PLAIN pass" -v', "run --password 'my PLAIN pass'", 'AUTHINFO PASS PLAIN', 'AUTHINFO PASS my PLAIN pass', '{"indexUrls":["https://a.example/PLAIN","https://b.example/PLAIN"]}', "indexUrls: [ 'https://a.example/PLAIN', 'https://b.example/PLAIN' ]", '<apikey>PLAIN</apikey>', 'indexUrl: https://index.example.org/PLAIN/health.json', '{"releaseIndexUrl":"https://index.example.org/PLAIN"}', JSON.stringify(JSON.stringify({ indexUrl: 'https://index.example.org/PLAIN/x' })), '{"indexUrl":"https:\\/\\/index.example.org\\/PLAIN\\/x"}', 'Authorization: [1] PLAIN', 'X-Api-Key: {a:1} PLAIN', 'serverPasswords={host:"PLAIN"}', 'access_token: PLAIN_long_without_digits', 'password: PLAIN, second PLAIN', 'password = my PLAIN phrase', 'password : my PLAIN phrase', 'password= my PLAIN phrase', 'password =my PLAIN phrase', 'password=my PLAIN, second PLAIN', 'password  =  my PLAIN phrase', 'password: (hidden) PLAIN phrase', 'password: my  PLAIN\tPLAIN', '[["authorization","Basic PLAIN"]]', "[ [ 'x-api-key', 'PLAIN' ] ]", JSON.stringify(JSON.stringify([['token', 'a"PLAIN']])), 'password=PLAIN`$PLAIN', "token=PLAIN'$PLAIN", 'https://me:a`$PLAIN@t.example/x', "https://me:it's`PLAIN@t.example/x", encodeURIComponent('https://me:x') + "'PLAIN%40t.example", 'password: (PLAIN)', 'password: true-PLAIN', 'apiKey: null-PLAIN', 'pass: PLAIN', 'auth: PLAIN', 'password: my PLAIN phrase', 'Set-Cookie: ""=PLAIN; Path=/', 'GET /remote/v1/index/PLAINplainPLAINplain/health.json', 'Cookie: `a`=PLAIN; b', 'password: `a`PLAIN', 'secret="a"PLAIN', "https://t.example/a?token=PLAIN''PLAIN", "https://t.example/a?token=PLAIN')PLAIN&z=1", 'tokens=["PLAIN"]', 'serverPasswords={"host":"PLAIN"}', 'tokens = [ "PLAIN" ]', "serverPasswords = { host: 'PLAIN' }", "https://t.example/a?token=PLAIN'PLAIN&z=1", 'https://t.example/a?pwd=PLAIN', '{ auth: `PLAIN\'"PLAIN`, a: 1 }', '{ tokens: [ `PLAIN\'"`, \'PLAIN\' ] }', 'password%3DPLAIN', 'a%26passwd%3DPLAIN', 'password=a(PLAIN)b', 'password=(PLAIN', 'token=a{PLAIN', 'X-Custom-Secret: PLAIN', 'https://hooks.example.org/PLAINa8Kd93jfQ2xLm0Z/x', 'nntps://me:PLAIN@news.example']) {
    const shown = hideTokens(`GET /\n${header}\nAccept: kept`)
    assert.ok(!shown.includes('PLAIN') && shown.endsWith('\nAccept: kept'), shown)
  }
  class Session { constructor () { this.token = 'PLAIN'; this.at = { url: address }; this.name = 'kept' } }
  const [ofClass, asked] = hideTokensInMessage({ data: [new Session(), new Request('https://a.example/', { headers: { authorization: 'Basic PLAIN' } })] }).data
  class Wide { constructor () { for (let i = 0; i < 300; i++) this[`f${i}`] = i; this.password = 'PLAIN' } }
  const deep = inspect(hideTokensInMessage({ data: [{ a: { b: { c: { d: new Session() } } } }, new Wide(), { at: new Date(0) }] }).data, { depth: 9 })
  assert.ok(!/PLAIN|k3Yq8Z/.test(deep) && deep.includes('[Session]') && deep.includes('[Wide]') && deep.includes('1970'), deep.slice(0, 300))
  assert.ok(ofClass.name === 'kept' && !inspect([ofClass, asked], { depth: 9 }).match(/PLAIN|k3Yq8Z/))
  // Classes that would not survive being copied.
  const own = (object) => Object.defineProperty(object, 'token', { value: 'PLAIN', enumerable: true, configurable: true, writable: true })
  class GetterOnly { get token () { return 'x' } }
  class WithSetter { #inside = 'a'; set token (value) { this.#inside = value } get shown () { return this.#inside } }
  const odd = hideTokensInMessage({ data: [own(new GetterOnly()), own(new WithSetter()), own(new Response('ok')), new Proxy({}, { ownKeys () { throw new Error('no') } })] }).data
  assert.equal(inspect(odd).includes('PLAIN'), false)
  assert.equal(odd[3], '(unreadable)')
  const digits = hideTokensInMessage({ data: [{ pin: 123456, password: 123456, tokenCount: 3, passkey: new URL('https://a.example/short') }] }).data[0]
  assert.deepEqual(digits, { pin: '(hidden)', password: '(hidden)', tokenCount: 3, passkey: '(hidden)' })
  for (const length of [16, 32, 40, 48, 64]) for (const line of [`request to https://srv.example/${'a1b2c3d4'.repeat(8).slice(0, length)}/health.json failed`]) assert.equal(hideTokens(line), 'request to https://srv.example/(hidden)/health.json failed')
  for (const line of [`https://nyaa.example/torrent/${'a1b2c3d4e5'.repeat(4)}.torrent`, 'Basic information', 'basic settings', 'residence=abcdefgh']) assert.equal(hideTokens(line), line)
  const indexes = { indexUrls: ['https://a.example/PLAIN', 'https://b.example/PLAIN'], indexes: { main: 'https://c.example/PLAIN', more: [{ at: 'https://d.example/PLAIN' }] }, home: 'https://e.example/kept' }
  indexes.self = indexes
  indexes.indexes.up = indexes
  const plainIndexes = { indexUrls: indexes.indexUrls, indexes: { main: indexes.indexes.main, more: indexes.indexes.more }, home: indexes.home }
  for (const shown of [inspect(hideTokensInMessage({ data: [{ first: indexes.indexes.more, ...indexes }, new Map(Object.entries(plainIndexes))] }).data, { depth: 9 }), ...[JSON.stringify(plainIndexes), JSON.stringify(plainIndexes, null, 2), JSON.stringify(JSON.stringify(plainIndexes)), inspect(plainIndexes, { depth: 9, breakLength: 20 }), inspect(new Map(Object.entries({ ...plainIndexes, indexUrl: 'https://f.example/PLAIN' })), { depth: 9 })].map(hideTokens)]) {
    assert.ok(!shown.replace(/first: \[[^\]]*\]/, '').includes('PLAIN') && shown.includes('https://e.example/kept'), shown)
  }
  for (const line of ['api key: PLAIN12', 'indexUrl https://a.example/PLAIN', "clientUsername: 'PLAIN'", 'username=PLAIN', '{"username":"PLAIN"}', '{"header":"X-Api-Key","value":"PLAIN"}', '{"name":"token","kind":"text","value":"PLAIN"}', '{"value":"PLAIN","kind":"text","name":"apiKey"}', '{"name":"indexUrl","value":"https://a.example/PLAIN"}', inspect(hideTokensInMessage({ data: [{ name: 'indexUrl', value: 'https://a.example/PLAIN' }] })), 'Failed to load extension "https:\\/\\/a.example\\/PLAIN\\/ext.json"', 'GET https://a.example/PLAIN/site.json 200', 'GET https://a.example/PLAIN/healthz', 'https://a.example/PLAIN/sources/finder.js', 'from extension https://a.example/x/PLAIN', '{"value":"PLAIN","name":"apiKey"}', "{ value: 'PLAIN', name: 'Authorization' }", JSON.stringify(JSON.stringify([{ value: 'a"PLAIN', key: 'token' }])), 'encryptionKey: PLAIN12', 'signature=PLAIN12', 'jwt=PLAIN12', 'hmac=PLAIN12', 'sourcesUrl: https://a.example/PLAIN/feed', '{"sourcesUrl":"https://a.example/PLAIN/feed"}', 'sourceUrl=https%3A%2F%2Fa.example%2FPLAIN%2Ffeed', JSON.stringify(hideTokensInMessage({ data: [{ sourcesUrl: 'https://a.example/PLAIN/feed' }, { name: 'sourcesUrl', value: 'https://a.example/PLAIN/feed' }] })), '{"sessionId":"PLAIN"}', '{"otp":"PLAIN"}', '{"jwt":"PLAIN"}', 'signature: PLAIN12345', 'jwt: PLAIN12345', 'session_id: PLAIN12345', 'authCode: PLAIN12345', 'cf_clearance=PLAIN', 'https://t.example/announce/PLAIN0123', 'https://t.example/announce.php/PLAINPLAINPLAINPLAIN', 'https://t.example/announce.php?pid=PLAIN0123', 'https://t.example/announce?a=b&uid=PLAIN0123&x=1', encodeURIComponent('https://t.example/announce/PLAIN0123'), encodeURIComponent('https://t.example/announce?a=b&uid=PLAIN0123'), 'user_pass: PLAIN', 'rpcPass=PLAIN', '{"user_pass":"PLAIN"}', '{"pinCode":"PLAIN"}', 'passcode: PLAIN', 'x-eyJPLAINabcdef.eyJzdWIiOiIx.SflKxwRJSMeK', 'otp=PLAIN12', 'password[0]=PLAIN', 'token[]=PLAIN', 'Failed to load manifest for https://my.host/PLAINmKp9/index.json: Error', 'https://my.host/PLAIN/x/sources.json', 'loaded https://my.host/PLAIN/index.json/finder', encodeURIComponent('https://my.host:8443/PLAIN1/index.json'), encodeURIComponent(encodeURIComponent('https://my.host/PLAIN1/x/rank/stream')), 'Failed to fetch extension https://index.example.org/PLAIN1/finder from https://index.example.org/PLAIN1/sources/finder.js:', 'Failed to load manifest for https://index.example.org/PLAIN1/:', 'Stored new source repository: https://index.example.org/PLAIN1', 'https://index.example.org/PLAIN1/rank/stream', 'at https://index.example.org/PLAIN1/rank', 'https://index.example.org/PLAIN1/sync/delta.ndjson?since=0', 'https://index.example.org/PLAIN1/anime/anilist/7/1.rank.json']) assert.equal(hideTokens(line).includes('PLAIN'), false, line)
  for (const line of ['https://raw.githubusercontent.com/a/b/main/index.json', 'https://a.example/Sousou-no-Frieren-S01E03-1080p-WEB-x264/', 'https://a.example/index.json', 'Failed to fetch extension gh:a/b/finder from https://raw.githubusercontent.com/a/b/main/finder.js:', 'https://a.example/rankings/2026', 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587-gHSraOSa0nBG.jpg']) assert.equal(hideTokens(line), line)
  for (const line of ['pairingCode: 481516', 'pairingCode = 481516', inspect(hideTokensInMessage({ data: [{ pairingCode: 481516, pair_code: 481516 }] }))]) assert.equal(hideTokens(line).includes('481516'), false, line)
  for (let text = 'https://idx.example/AbCdEf123456GhIjKl7890/health.json', i = 0; i < 4; i++, text = JSON.stringify(text).replaceAll('/', '\\/')) assert.equal(hideTokens(text).includes('AbCdEf123456GhIjKl7890'), false, text)
  for (const text of ['{"pin": 123456, "other": 1}', '{\\"password\\":123456}']) assert.equal(hideTokens(text).includes('123456'), false)
  const named3 = hideTokensInMessage({ data: [Object.assign(new Error('fail'), { [address]: 1 })] }).data[0]
  assert.equal(Object.keys(named3).join().includes(key), false)
  for (const line of ['`https://a.example`,user@b.example', "'https://a.example', 'me@b.example'"]) assert.equal(hideTokens(line), line)
  assert.equal(hideTokens('failed `https://t.example/a?apikey=SECRETVAL` ok'), 'failed `https://t.example/a?apikey=(hidden)` ok')
  const pairs = hideTokensInMessage({ data: [[['authorization', 'Basic PLAIN'], ['accept', 'kept']]] }).data[0]
  assert.deepEqual(pairs, [['authorization', '(hidden)'], ['accept', 'kept']])
  const reply = new Response('ok', { status: 201, headers: { 'set-cookie': 'sid=PLAIN' } })
  Object.defineProperty(reply, 'url', { value: address })
  const answer = hideTokensInMessage({ data: [reply] }).data[0]
  assert.ok(answer.status === 201 && !inspect(answer).match(/PLAIN|k3Yq8Z/))
  assert.equal(hideTokens("fetch('https://t.example/a?token=SECRET').then(ok)"), "fetch('https://t.example/a?token=(hidden)').then(ok)")
  assert.deepEqual(hideTokensInMessage({ data: [{ indexUrl: 'https://index.example.org/short', homeUrl: 'https://a.example/short' }] }).data[0], { indexUrl: 'https://index.example.org/(hidden)', homeUrl: 'https://a.example/short' })
  for (const address of ['https://index.example.org/PLAIN key/PLAIN', 'https://index.example.org/,PLAIN;PLAIN}PLAIN', ' https://index.example.org/PLAIN']) assert.equal(inspect(hideTokensInMessage({ data: [{ indexUrl: address, indexUrls: [address, 'x'] }, ['indexUrl', address]] })).includes('PLAIN'), false, address)
  assert.equal(inspect(hideTokensInMessage({ data: [{ indexUrl: new URL('https://index.example.org/PLAIN') }, ['indexUrl', 'https://index.example.org/PLAIN']] }).data).includes('PLAIN'), false)
  assert.deepEqual(hideTokensInMessage({ data: [[{ name: 'password', value: 'PLAIN' }, { name: 'lang', value: 'pl' }]] }).data[0], [{ name: 'password', value: '(hidden)' }, { name: 'lang', value: 'pl' }])
  const bytes = new Uint8Array(3)
  assert.equal(hideTokensInMessage({ data: [bytes] }).data[0], bytes)
  for (const line of ['{ password: undefined, apiKey: null, a: 1 }', 'token: none', 'keyboard: qwerty', 'gh:someone/shiru-anime-extensions-collection', 'token: received, 32 characters', 'missing token: 3 tries', 'https://a.example/SousouNoFrierenS02E05', encodeURIComponent('https://o.example#me@b.example')]) assert.equal(hideTokens(line), line)
  // The saved log is one long text: a list that does not close takes its own entry with it, not the rest of the file.
  const saved = hideTokens('[2026-12-24 01:00:00] {"tokens":["PLAIN\n[2026-12-24 01:00:01] kept\n[2026-12-24 01:00:02] tokens: [it\'s PLAIN]\n[2026-12-24 01:00:03] missing token:\n[2026-12-24 01:00:04] kept')
  assert.ok(!saved.includes('PLAIN') && saved.match(/kept/g).length === 2 && saved.match(/\[2026/g).length === 5, saved)
  for (const text of [inspect({ serverPasswords: new Map([['host', 'PLAIN']]), tokens: new Set(['PLAIN']), a: 'kept' }), JSON.stringify({ headers: { 'X-Custom-Key': 'aa"PLAIN', Accept: 'kept' } }), 'x-custom-key=PLAIN&foo=bar\nkept', 'https://t.example/feed#access_token=PLAIN and kept', JSON.stringify(JSON.stringify({ apiKey: 'PLAIN\\', next: 'kept' })), JSON.stringify({ apiKey: 'PLAIN\\', next: 'kept' })]) {
    const shown = hideTokens(text)
    assert.ok(!shown.includes('PLAIN') && shown.includes('kept'), shown)
  }
  assert.equal(hideTokens(JSON.stringify(JSON.stringify({ apiKey: 'PLAIN\\', next: 'kept' }))), JSON.stringify(JSON.stringify({ apiKey: '(hidden)', next: 'kept' })), 'the field after it stays whole')
  for (const inside of ['a"PLAIN', 'a",PLAIN', 'a"]PLAIN', 'a\\",PLAIN', "it's ',PLAIN"]) {
    const pairs = [['token', inside], ['accept', 'kept']]
    for (const text of [JSON.stringify(pairs), JSON.stringify(JSON.stringify(pairs)), JSON.stringify(JSON.stringify(JSON.stringify(pairs))), inspect(pairs)]) assert.ok(!hideTokens(text).includes('PLAIN') && hideTokens(text).includes('kept'), text)
  }
  // Brackets and quotes inside the passwords of a list, lists in lists, and one that was cut.
  const listed = { a: 'kept', serverPasswords: { one: 'x}PLAIN', two: ['{PLAIN', ']"PLAIN\\'], three: { deep: "it's PLAIN" } }, z: 'kept' }
  for (const text of [JSON.stringify(listed), JSON.stringify(JSON.stringify(listed)), JSON.stringify(JSON.stringify(JSON.stringify(listed))), inspect(listed, { depth: 5 })]) {
    const shown = hideTokens(text)
    assert.ok(!shown.includes('PLAIN') && shown.match(/kept/g).length === 2, shown)
  }
  assert.equal(hideTokens('{"serverPasswords":{"one":"PLAIN","two":"PL').includes('PL'), false)
  assert.equal(hideTokens('{"serverPasswords":{},"a":1}'), '{"serverPasswords":{},"a":1}')
  for (const text of ['x%23access_token%3DPLAIN%26a%3Dkept', 'refresh_token%3DPLAIN%26a%3Dkept', 'https%3A%2F%2Fa.example%2F%3Fa%3D1%26code_verifier%3DPLAIN%26a%3Dkept', '%2523access_token%253DPLAIN%2526a%253Dkept']) {
    const shown = hideTokens(text)
    assert.ok(!shown.includes('PLAIN') && shown.includes('kept'), shown)
  }
  // A name nobody would know, headers, and a JSON text inside another.
  const newznab = '0f1e2d3c'.repeat(4)
  for (const line of [`https://n.example/rss?t=5070&i=123&r=${newznab}`, `at https://n.example/feed/${newznab.slice(0, 24)}/x`, `Authorization: Basic ${newznab}`, `authorization: ${newznab}`, `"X-Api-Key": "${newznab}"`, `Cookie: a=1; sid=${newznab}`, `bearer ${newznab}`, `{\\"apiKey\\":\\"${newznab}\\"}`, `wss://me:${newznab}@t.example/x`]) {
    assert.equal(hideTokens(line).includes(newznab.slice(0, 24)), false, line)
  }
  for (const line of ['the bearer of this message', 'https://a.example/watch?v=dQw4w9WgXcQ&title=sousou-no-frieren-2nd-season', `magnet hash=${'a1b2c3d4e5'.repeat(4)}`]) assert.equal(hideTokens(line), line)
  // An "&" that belongs to the key does not end it.
  assert.equal(hideTokens('https://t.example/rss?token=ab%26cd&q=1'), 'https://t.example/rss?token=(hidden)&q=1')
  assert.equal(hideTokens(encodeURIComponent('https://t.example/rss?token=ab%26cd&q=1')), `${encodeURIComponent('https://t.example/rss?token=')}(hidden)%26q%3D1`)
  // Keys as they are really made: none of many slips through, however its dashes fall.
  let missed = 0
  for (let i = 0; i < 20_000; i++) {
    const made = createHash('sha256').update(String(i)).digest().subarray(0, i % 2 ? 32 : 24).toString('base64url')
    if (hideTokens(`https://index.example.org/${made}: 404`).includes(made)) missed++
  }
  assert.ok(missed <= 2, `${missed} of 20000 keys were shown`)
  let short = 0
  for (let i = 0; i < 2000; i++) {
    const made = createHash('sha256').update(`drop ${i}`).digest().subarray(0, 18).toString('base64url')
    assert.equal(hideTokens(`http://192.168.1.5:8789/remote/v1/drop/${made}/send`).includes(made), false, made)
    assert.equal(hideTokens(`http:\\/\\/192.168.1.5:8789\\/remote\\/v1\\/drop\\/${made}`).includes(made), false, made)
    if (hideTokens(`https://hooks.example.org/${made}`).includes(made)) short++
  }
  assert.ok(short <= 10, `${short} of 2000 short keys were shown`)
  assert.equal(hideTokens('https://a.example/Re-Zero-S03E05-1080p-x265'), 'https://a.example/Re-Zero-S03E05-1080p-x265') // the same 20000 every run
  for (const line of [
    'https://myanimelist.net/anime/52991/Sousou_no_Frieren_Beyond_Journeys_End_2nd_Season',
    'https://example.org/re-zero-kara-hajimeru-isekai-seikatsu-3rd-season-part-2/watch',
    `https://cache.example/torrent/${'a1b2c3d4e5'.repeat(4)}`
  ]) assert.equal(hideTokens(line), line)
})

ok('no secret shows in any way of writing it, whatever signs are in it, and what stands beside it stays', () => {
  let seed = 11 // the same tries every run
  const rnd = (k) => (seed = (seed * 48271) % 2147483647) % k
  const pick = (list) => list[rnd(list.length)]
  const names = ['token', 'apiKey', 'api_key', 'password', 'userPassword', 'passwd', 'pass', 'secret', 'access_token', 'authkey', 'rsskey', 'torrent_pass', 'passkey', 'code_verifier', 'pwd', 'auth', 'private_key']
  const signs = ['"', "'", '`', '\\', '{', '}', '[', ']', '(', ')', ',', ':', '=', '&', '%', '#', '@', '/', ' ', 'é', '+', '.', '-', ';', '\n']
  const value = (without = '') => Array.from({ length: rnd(6) }, () => pick(signs)).filter((sign) => !without.includes(sign)).reduce((text, sign) => `${text}${sign}PLAIN`, 'PLAIN')
  for (let i = 0; i < 1500; i++) {
    const name = pick(names)
    const one = { a: 1, [name]: value(), z: 'KEPT' }
    const list = { [`${name}s`]: { h: value(), i: [value()] }, z: 'KEPT' }
    const url = `https://t.example/a?b=1&${name}=${encodeURIComponent(value() + pick(['', "''PLAIN", "')PLAIN", "'))'PLAIN"]))}&z=KEPT`
    for (const text of [JSON.stringify(one), JSON.stringify(JSON.stringify(one)), inspect(one), url, encodeURIComponent(url), `run ${name}=${value(' \n"\'&;,(){}[]\\`')}\nKEPT`, ...(/^(auth|pass)$/.test(name) ? [] : [JSON.stringify(list), inspect(list)])]) {
      const shown = hideTokens(text)
      assert.ok(!shown.includes('PLAIN') && shown.includes('KEPT'), `${text}\n-> ${shown}`)
    }
    assert.equal(inspect(hideTokensInMessage({ data: [one, list] }).data, { depth: 9 }).includes('PLAIN'), /^(auth|pass)$/.test(name), name) // "auths" and "passs" are no such names
  }
})

ok('a key by the name a tool gives it is hidden without knowing the settings', () => {
  for (const name of ['pw', 'user_pw', 'session', 'nzbkey', 'nzb_key', 'torboxkey', 'torboxKey', 'jackettkey', 'indexerKey', 'licenseKey', 'authHeader', 'debrid-key']) {
    for (const line of [`${name}=PLAINabcdefgh1234567`, `${name}: PLAINabcdefgh1234567`, `{"${name}":"PLAINabcdefgh1234567"}`, `https://a.example/x?${name}=PLAINabcdefgh1234567&b=1`]) assert.equal(hideTokens(line).includes('PLAIN'), false, line)
  }
  for (const line of ['hotkey: Ctrl+K', 'sortKey: title', 'extensionKey: gh:someone/finder', 'cacheKey=shows-2026']) assert.equal(hideTokens(line), line)
})

ok('a key that comes as a part of its own behind its name is hidden, and what is said of it stays', () => {
  const clean = (...data) => hideTokensInMessage({ data }).data
  for (const name of ['apiKey:', 'the api_key =', 'password: ', 'Authorization:']) assert.deepEqual(clean(name, 'Zx9PLAINq7Lm2Kd8', 'and more'), [name, '(hidden)', 'and more'])
  for (const [name, value] of [['pin:', 482913], ['pairing code:', 482913], ['the password:', 987654], ['apiKey:', ['alpha12345', 'beta67890']], ['passwords:', { one: 'alpha12345' }]]) assert.deepEqual(clean(name, value), [name, '(hidden)'], name)
  for (const line of ['userpw: mysecret', 'dbpw: mysecret', 'user_pw: mysecret', 'pw: mysecret']) assert.equal(hideTokens(line).includes('mysecret'), false, line)
  for (const line of ['token: qWeRtYuIoPaS', 'access_token=abcdefghiJKLmno', 'jwt: AbCdEf-GhIjKlMn', '--api-key -Zx9q_Lm2Kd8Tr4', '--token -4fQ']) assert.ok(/^(?:token: |access_token=|jwt: |--api-key |--token )\(hidden\)$/.test(hideTokens(line)), hideTokens(line))
  for (const line of ['API key is Zx9q7Lm2Kd8Tr4Vb6Np1', 'Api Key "Zx9q7Lm2Kd8Tr4Vb6Np1"', 'secret key: Zx9q7Lm2Kd8Tr4Vb6Np1', 'Bearer: Zx9q7Lm2Kd8Tr4Vb6Np1']) assert.equal(hideTokens(line).includes('Zx9q'), false, line)
  for (const line of ['The API key is missing', 'API key not set for the 2nd server', 'Api Key "torbox"', 'access key denied', 'token: Unauthorized', 'token: expired-already', 'token: unauthorized', '--token --verbose', 'run --token -v --key-file']) assert.equal(hideTokens(line), line)
  for (const line of [['episode:', 12], ['files:', ['a.mkv']], ['tokens left:', { count: 5 }], ['token:', 'received, 40 characters'], ['title:', 'Zx9PLAINq7Lm2Kd8'], ['apiKey', 'is missing'], ['count:', 5]]) assert.deepEqual(clean(...line), line)
})

ok('a private address is known as people write it as well', () => {
  rememberPrivate(['https://odd.example/Secret%20Folder/x'])
  for (const line of ['at https://odd.example/Secret Folder/x now', 'at https://odd.example/Secret%20Folder/x now']) assert.equal(hideTokens(line).includes('Folder'), false, hideTokens(line))
})

ok('a list of several hundred private trackers and feeds is known whole', () => {
  const keys = Array.from({ length: 1200 }, (_, i) => `own${i}key${i * 7919}`)
  rememberPrivate(keys)
  const text = keys.join(' | ')
  assert.equal(/own\d+key/.test(hideTokens(text)), false)
})

ok('a key as the name of a server, or as a short part of an address, is hidden, and names of servers, words and titles stay', () => {
  const shows = (alphabet, length, line) => {
    let seen = 0
    for (let i = 0; i < 1000; i++) {
      const hash = createHash('sha256').update(`${length} ${i}`).digest()
      const made = Array.from({ length }, (_, at) => alphabet[hash[at] % alphabet.length]).join('')
      if (hideTokens(line(made)).includes(made)) seen++
    }
    return seen
  }
  const small = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const all = `${small}ABCDEFGHIJKLMNOPQRSTUVWXYZ`
  const server = [(key) => `GET https://${key}.tunnel.example/x failed`, (key) => encodeURIComponent(`https://${key}.tunnel.example/x`), (key) => `https:\\/\\/a.${key}.example:8443\\/x`, (key) => `getaddrinfo ENOTFOUND ${key}.tunnel.example`, (key) => `{ hostname: '${key}.tunnel.example' }`]
  for (const line of server) assert.ok(shows(small, 24, line) <= 2 && shows(small, 16, line) <= 30, line('KEY'))
  // Of the short ones some are made like a word with a number, and nothing tells them from one.
  for (const line of [(key) => `at https://server.example/${key}`, (key) => `https://server.example/${key}/rss: 404`, (key) => `https://server.example/${key}.`, (key) => `GET /${key} 404`]) assert.ok(shows(all, 10, line) <= 80 && shows(all, 16, line) <= 10, line('KEY'))
  for (const line of [
    'https://release-index.someone.workers.dev/health', 'https://store-012.wnam.tb-cdn.io/dld', 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587-qQTzQnEJJ3oB.jpg', 'getaddrinfo ENOTFOUND graphql.anilist.co',
    'connect ECONNREFUSED 192.168.1.17:8789', 'https://a.example/api/getUserInfo', 'https://a.example/title/tt12345678', 'https://a.example/dr-stone-s3p2/episode-12', 'https://github.com/someone/shiru/commit/3cee3854', 'https://a.example/anime2026/Season2Part1'
  ]) assert.equal(hideTokens(line), line)
})

ok('a pairing code or PIN is hidden however it stands beside its name', () => {
  for (const name of ['pairing code', 'Pairing-Code', 'pair_code', 'pairingCode', 'pin', 'PIN']) {
    for (const between of [' ', ': ', ':', '=', ' = ', ' is ', ' is: ', ' was ', ', ', ': "', ":'", "='", ' "', '": "', '":', '\\":\\"', ' => ', ' -> ']) assert.equal(hideTokens(`got ${name}${between}482913 now`).includes('482913'), false, `${name}${between}`)
    for (const between of [' ', ': ', ':', '=', ' = ', ' is ', ': "', '": "', '":']) for (const gap of [' ', '-']) assert.equal(/482|913/.test(hideTokens(`got ${name}${between}482${gap}913 now`)), false, `${name}${between} in halves`)
  }
  for (const line of ['pairing code (482913)', 'Pairing code: "482 913"', 'pairing code 482-913']) assert.equal(/482|913/.test(hideTokens(line)), false, line)
  for (const plain of ['pin 5 to the top', 'pinned 482913', 'port 482913', 'error code: 4040', 'spin 4829']) assert.equal(hideTokens(plain), plain)
})

ok('a password that starts with digits is hidden to its end', () => {
  for (const name of ['password', 'userPassword', 'passwd', 'passphrase', 'pwd', 'pin', 'pairing_code', 'pairingCode']) {
    for (const between of ['=', ': ', ' = ', ':', '":"', '": "', '="', ' is: ']) for (const value of ['12PLAIN', '1PLAIN', '12.PLAIN', '12@PLAIN', '1-PLAIN', '123-456-PLAIN', '482913PLAIN', '482913-PLAIN', '1234!PLAIN', '1234/PLAIN', '1234~PLAIN', '1234=PLAIN', '1234?PLAIN', '1234:PLAIN', '1234|PLAIN', '482-913/PLAIN', '1234.PLAIN']) {
      const line = `${name}${between}${value}${between.endsWith('"') ? '"' : ''}`
      assert.equal(hideTokens(line).includes('PLAIN'), false, line)
    }
  }
  // Several words, where only a password can be that.
  for (const line of ['password: 12, PLAIN', 'password: 12 PLAIN', 'password: 123 456PLAIN', 'password is: 482 PLAIN', 'password = 12, PLAIN', '{"pwd":"12, PLAIN"}', '{"pin":"482 PLAIN"}']) assert.equal(hideTokens(line).includes('PLAIN'), false, line)
})

ok('a key or password is hidden however a line says it, and what only sounds like one stays', () => {
  const [K, H, P] = ['k9Xp3Lm7Qa2WzR5t', '0f3a9c1b7d2e4a68', 'Tr0ub4dor&3']
  for (const line of [
    `apikey ${K}`, `token ${K}`, `passkey ${K}, sent`, `pairing secret ${K}`, `token of bob is ${K}`, `curl -u bob:${P} https://a.example/x`, `curl -s --user "bob:${P}" https://a.example`,
    `password\n${P}\n`, `apiKey:\n  ${K}`, `password for a.example is ${P}`, `password for a.example: ${P}`, `login failed for bob:${P}`, `hasło: ${P}`, `haslo to ${P}`, `PASS ${P}`,
    `GET /${K}/rank`, `GET /${H}/rank HTTP/1.1`, `https://a.example/dl/${K}/file.mkv`, `https://a.example/x?ticket=${K}`, `code=${K}`, `key=${K}`, `{"key":"${K}"}`, `{\\"key\\":\\"${K}\\"}`,
    `Sec-WebSocket-Protocol: ${K}`, `setApiKey(1, '${K}')`, `setApiKey(${K})`, `token: (${K})`, `<add key="apikey" value="${K}"/>`, `<add value="${K}" name="apikey"/>`, `rtmp://a.example/live/${K}`
  ]) assert.equal([K, H, P].some((one) => hideTokens(line).includes(one)), false, line)
  assert.equal(hideTokens('password is hunterhunter').includes('hunter'), false)
  // What decides whether a rule is tried lets through all that the rule finds.
  for (const line of [`password1:\n${K}`, `api_key_2\r\n  - "${K}"`, `password\n[${K}`, `code    = ${K}`, `login failed (for bob:${P}`, `sign-in/as bob:${P}`, `ticket \t: ${K}`, `login to the server that was chosen before in the settings failed for ${'b'.repeat(64)}:${P}`, `sign-in ${'x'.repeat(50)} as ${'b'.repeat(60)}:${P}`]) assert.equal([K, P].some((one) => hideTokens(line).includes(one)), false, line)
  for (const line of [
    'password is wrong', 'password for a.example is wrong', 'token of bob is expired', 'token refresh 2026-12-26T20:15:00', 'apikey missing', 'session restored', 'cookie banner closed', 'login failed for a.example:8080',
    'curl exited with 7', 'PASS 12 of 12', 'tests PASS', 'code=ECONNREFUSED', 'code: 404', 'key=details_extra:154587', 'key: SubsPlease', 'setToken(value)', 'Sec-WebSocket-Protocol: graphql-ws',
    'GET /remote/v1/library 200', 'https://a.example/anime/frieren-beyond-journeys/episode', 'https://a.example/x?page=2&lang=pl', `code=${'a1b2c3d4e5'.repeat(4)}`, 'password\nnext line of a note'
  ]) assert.equal(hideTokens(line), line)
})

ok('every rule hides the example it is for, and none of them is needless', () => {
  for (let i = 0; i < RULES.length; i++) {
    const { name, example, key = 'PLAIN' } = RULES[i]
    assert.equal(hideTokens(example).includes(key), false, name)
    const [taken] = RULES.splice(i, 1)
    try { assert.ok(hideTokens(example).includes(key), `${name}: hidden without it as well`) } finally { RULES.splice(i, 0, taken) }
  }
  assert.equal(new Set(RULES.map((rule) => rule.name)).size, RULES.length)
  // However often what a rule starts with stands in a line, it does not take the app seconds.
  for (const { name, example } of RULES) for (const length of [4, 6, 9, 14]) for (const before of ['', '-']) {
    const line = before + example.replace(/^(?:got|sent|run) /, '').slice(0, length)
    const from = process.cpuUsage()
    hideTokens(line.repeat(Math.ceil(100_000 / line.length)))
    const { user, system } = process.cpuUsage(from)
    assert.ok(user + system < 2_000_000, `${name}: ${Math.round((user + system) / 1000)} ms for "${line}"`)
  }
})

console.log(`logSecrets selftest: ${passed} passed`)
