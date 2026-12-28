// Selftest covering all 4 token-logging security surfaces:
// 1. capacitor/src/background/background.js (stdout/stderr redaction before logcat & IPC)
// 2. capacitor/src/main/debugger.js (console.info & console.trace redaction alongside log/debug/warn/error)
// 3. common/modules/urlSecrets.js + seedStore.js / server.js (shownHost isRandomPart redaction + safe normal domains)
// 4. capacitor/capacitor.config.js (loggingBehavior: "none")
//
// Run: node --experimental-default-type=module scripts/token-log-security-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { hideTokens } from '../common/modules/logSecrets.js'
import { shownHost, isRandomPart } from '../common/modules/urlSecrets.js'
import { installRedactedStreamWriters } from '../capacitor/src/background/streamRedaction.js'
import { installConsoleRedaction } from '../capacitor/src/main/consoleRedaction.js'
import { importSeed } from '../electron/src/main/localIndex/seedStore.js'
import { createEmbeddedLocalIndexServer } from '../electron/src/main/localIndex/server.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)

const JWT = `eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.${'a1B2c3D4'.repeat(12)}.${'Zz9_-x'.repeat(10)}`
const MAL_REFRESH = `def50200${'0a1b2c3d4e5f'.repeat(10)}`
const SHIRU_TOK = 'shiru-AbCdEf0123456789_xyz987654'
const WOL_TOK = 'wol-' + 'a1b2c3d4'.repeat(4)
const TORBOX_KEY = 'tb-secret-key-9876543210abcdef'
const PASSKEY = 'privTrackPassKey998877'
const RANDOM_HOST_KEY = 'a9f3k2m8x1'

let passed = 0
const ok = async (name, fn) => {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

// ---------------------------------------------------------------------------
// Surface 1: capacitor/src/background/background.js (stdout/stderr redaction)
// ---------------------------------------------------------------------------
await ok('Surface 1: background.js routes stdout/stderr through redacted stream writers before original write', () => {
  const src = fs.readFileSync(path.join(ROOT, 'capacitor/src/background/background.js'), 'utf8')
  assert.match(src, /installRedactedStreamWriters/, 'background.js must use installRedactedStreamWriters')
  assert.doesNotMatch(src, /originalStderrWrite\s*\(\s*data\b/, 'background.js must not write raw unredacted data to originalStderrWrite')
  assert.doesNotMatch(src, /originalStdoutWrite\s*\(\s*data\b/, 'background.js must not write raw unredacted data to originalStdoutWrite')
})

await ok('Surface 1: stdout/stderr redact strings and UTF-8 Buffers before logcat and IPC', () => {
  const rawOut = []
  const rawErr = []
  const ipcLogs = []
  const fakeStdout = {
    write (chunk, encoding, cb) {
      rawOut.push(chunk)
      const fn = typeof encoding === 'function' ? encoding : cb
      if (typeof fn === 'function') fn()
      return true
    }
  }
  const fakeStderr = {
    write (chunk, encoding, cb) {
      rawErr.push(chunk)
      const fn = typeof encoding === 'function' ? encoding : cb
      if (typeof fn === 'function') fn()
      return false
    }
  }

  installRedactedStreamWriters({
    stdout: fakeStdout,
    stderr: fakeStderr,
    onLog: (level, message) => ipcLogs.push({ level, message })
  })

  let cbCalled = false
  const outRet = fakeStdout.write(`[local-index] downloading from https://${RANDOM_HOST_KEY}.example.com/seed.tar.zst?token=${PASSKEY}\n`, () => { cbCalled = true })
  assert.equal(outRet, true)
  assert.equal(cbCalled, true)

  const errRet = fakeStderr.write(
    `webtorrent: Initializing TorrentClient with settings: {"apiKey":"${TORBOX_KEY}","passkey":"${PASSKEY}","token":"${JWT}"}\n`,
    'utf8'
  )
  assert.equal(errRet, false)

  fakeStdout.write(Buffer.from(`Authorization: Bearer ${TORBOX_KEY} ${SHIRU_TOK} ${WOL_TOK}\n`, 'utf8'))
  fakeStderr.write(new TextEncoder().encode(`MAL refresh_token=${MAL_REFRESH} https://user:mySecretPass@tracker.example/announce?passkey=${PASSKEY}\n`))

  const allWrittenText = [
    ...rawOut.map((c) => (typeof c === 'string' ? c : Buffer.from(c).toString('utf8'))),
    ...rawErr.map((c) => (typeof c === 'string' ? c : Buffer.from(c).toString('utf8'))),
    ...ipcLogs.map((l) => l.message)
  ].join('\n')

  for (const secret of [JWT, MAL_REFRESH, SHIRU_TOK, WOL_TOK, TORBOX_KEY, PASSKEY, 'mySecretPass', RANDOM_HOST_KEY]) {
    assert.equal(allWrittenText.includes(secret), false, `secret ${secret.slice(0, 16)} leaked to stdout/stderr/IPC`)
  }
  assert.ok(allWrittenText.includes('(hidden)'))
  assert.equal(ipcLogs.length, 4)
  assert.equal(ipcLogs[0].level, 'debug')
  assert.equal(ipcLogs[1].level, 'error')
})

await ok('Surface 1: binary / non-UTF8 Buffers pass through intact and re-entrant logger errors never loop', () => {
  const rawOut = []
  const rawErr = []
  const ipcLogs = []
  const fakeStdout = { write (chunk) { rawOut.push(chunk); return true } }
  const fakeStderr = { write (chunk) { rawErr.push(chunk); return true } }

  let reentrantCalls = 0
  installRedactedStreamWriters({
    stdout: fakeStdout,
    stderr: fakeStderr,
    onLog: (_level, message) => {
      ipcLogs.push(message)
      reentrantCalls++
      if (reentrantCalls < 5) {
        fakeStderr.write(`reentrant error with Bearer ${TORBOX_KEY}\n`)
      }
      throw new Error('IPC channel closed')
    }
  })

  const binBuf = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x01, 0x02, 0x89, 0x50, 0x4e, 0x47])
  fakeStdout.write(binBuf)
  assert.equal(rawOut.length, 1)
  assert.ok(Buffer.isBuffer(rawOut[0]))
  assert.equal(Buffer.compare(rawOut[0], binBuf), 0, 'binary Buffer must pass through byte-for-byte unchanged')
  assert.equal(ipcLogs.length, 0, 'binary Buffer should not be forwarded as corrupted text IPC')

  assert.doesNotThrow(() => {
    fakeStdout.write(`normal log with token=${PASSKEY}\n`)
  })
  const errJoined = rawErr.map((c) => String(c)).join('\n')
  assert.equal(errJoined.includes(TORBOX_KEY), false, 're-entrant stderr write must still redact secrets')
  assert.ok(reentrantCalls <= 2, `re-entrant onLog should be guarded against recursion, got ${reentrantCalls}`)

  const fallbackOut = []
  const fakeOut2 = { write (chunk) { fallbackOut.push(chunk); return true } }
  const fakeErr2 = { write () { return true } }
  installRedactedStreamWriters({
    stdout: fakeOut2,
    stderr: fakeErr2,
    sanitize: () => { throw new Error('boom') }
  })
  assert.doesNotThrow(() => fakeOut2.write(`Authorization: Bearer ${TORBOX_KEY}\n`))
  assert.equal(String(fallbackOut[0]).includes(TORBOX_KEY), false, 'sanitizer failure must not leak raw secret')
})

// ---------------------------------------------------------------------------
// Surface 2: capacitor/src/main/debugger.js (console.info & console.trace)
// ---------------------------------------------------------------------------
await ok('Surface 2: debugger.js wraps console.info and console.trace through the redaction wrapper', () => {
  const src = fs.readFileSync(path.join(ROOT, 'capacitor/src/main/debugger.js'), 'utf8')
  const hasHelper = /installConsoleRedaction/.test(src)
  const hasDirect = /console\.info\s*=/.test(src) && /console\.trace\s*=/.test(src)
  assert.ok(hasHelper || hasDirect, 'debugger.js must wrap console.info and console.trace')
})

await ok('Surface 2: console.log/info/debug/warn/error/trace all redact secrets before console and SecureLogger', () => {
  const consoleCalls = []
  const secureCalls = []
  const fakeConsole = {
    log: (...a) => consoleCalls.push(['log', ...a]),
    info: (...a) => consoleCalls.push(['info', ...a]),
    debug: (...a) => consoleCalls.push(['debug', ...a]),
    warn: (...a) => consoleCalls.push(['warn', ...a]),
    error: (...a) => consoleCalls.push(['error', ...a]),
    trace: (...a) => consoleCalls.push(['trace', ...a])
  }
  const fakeSecure = {
    info: (tag, msg) => secureCalls.push(['info', tag, msg]),
    debug: (tag, msg) => secureCalls.push(['debug', tag, msg]),
    warn: (tag, msg) => secureCalls.push(['warn', tag, msg]),
    error: (tag, msg) => secureCalls.push(['error', tag, msg]),
    trace: (tag, msg) => secureCalls.push(['trace', tag, msg])
  }

  installConsoleRedaction(fakeConsole, fakeSecure)

  fakeConsole.log(`log Bearer ${TORBOX_KEY}`)
  fakeConsole.info(`info token=${JWT}`, { apiKey: TORBOX_KEY })
  fakeConsole.debug(`\x1b[32mdebug ${SHIRU_TOK}\x1b[0m`)
  fakeConsole.warn(`warn https://${RANDOM_HOST_KEY}.workers.dev/seed.tar.zst`)
  fakeConsole.error(new Error(`boom passkey=${PASSKEY}`))
  fakeConsole.trace(`trace refresh_token=${MAL_REFRESH}`, { wolToken: WOL_TOK })

  assert.equal(consoleCalls.length, 6)
  assert.equal(secureCalls.length, 6)
  assert.deepEqual(consoleCalls.map((c) => c[0]), ['log', 'info', 'debug', 'warn', 'error', 'trace'])
  assert.deepEqual(secureCalls.map((c) => c[0]), ['info', 'info', 'debug', 'warn', 'error', 'trace'])

  const allOutput = [
    ...consoleCalls.map((c) => c.slice(1).join(' ')),
    ...secureCalls.map((c) => c[2])
  ].join('\n')

  for (const secret of [JWT, MAL_REFRESH, SHIRU_TOK, WOL_TOK, TORBOX_KEY, PASSKEY, RANDOM_HOST_KEY]) {
    assert.equal(allOutput.includes(secret), false, `secret ${secret.slice(0, 16)} leaked via console wrapper`)
  }
  assert.equal(allOutput.includes('\x1b['), false, 'ANSI escape codes must be stripped')

  const throwingSecure = {
    info: () => { throw new Error('native bridge unavailable') },
    trace: () => { throw new Error('native bridge unavailable') }
  }
  const fakeConsole2 = { log: () => {}, info: () => {}, debug: () => {}, warn: () => {}, error: () => {}, trace: () => {} }
  installConsoleRedaction(fakeConsole2, throwingSecure)
  assert.doesNotThrow(() => fakeConsole2.info(`Bearer ${TORBOX_KEY}`))
  assert.doesNotThrow(() => fakeConsole2.trace(`Bearer ${TORBOX_KEY}`))
})

// ---------------------------------------------------------------------------
// Surface 3: urlSecrets.js shownHost() isRandomPart() + seedStore/server redaction
// ---------------------------------------------------------------------------
function makeTarEntry (name, contentBuf) {
  const header = Buffer.alloc(512, 0)
  header.write(name, 0, Math.min(100, name.length), 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(contentBuf.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header[156] = 0x30
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  let sum = 0
  for (let i = 0; i < 512; i++) sum += header[i]
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  const pad = (512 - (contentBuf.length % 512)) % 512
  return Buffer.concat([header, contentBuf, Buffer.alloc(pad, 0)])
}

await ok('Surface 3: shownHost redacts 8-15 char random subdomain keys via isRandomPart and preserves normal hosts and ports', async () => {
  assert.equal(isRandomPart(RANDOM_HOST_KEY), true)
  assert.equal(shownHost(`${RANDOM_HOST_KEY}.example.com`), '(hidden).example.com')
  assert.equal(shownHost('k7p2q9w4z1b8.workers.dev:443'), '(hidden).workers.dev:443')
  assert.equal(shownHost('8f3a9c2e.cdn.example.org'), '(hidden).cdn.example.org')
  assert.equal(shownHost('seed-a9f3k2m8x1.example.com'), '(hidden).example.com')
  assert.equal(shownHost('d8mgj0k99jqqegzq.priv.example:8443'), '(hidden).priv.example:8443')

  // Ordinary hosts stay intact
  for (const host of [
    'nyaa.si',
    'sukebei.nyaa.si',
    'api.torbox.app',
    'cdn.example.com',
    'graphql.anilist.co',
    'raw.githubusercontent.com',
    'tracker.opentrackr.org:1337',
    'release-index.someone.workers.dev',
    'store-012.wnam.tb-cdn.io',
    '127.0.0.1:8787',
    'localhost:8787',
    '[::1]:8787'
  ]) {
    assert.equal(shownHost(host), host, `shownHost(${host}) must stay intact`)
  }

  assert.equal(hideTokens(`fetch https://${RANDOM_HOST_KEY}.example.com/a`).includes(RANDOM_HOST_KEY), false)

  // End-to-end seedStore + server status check
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-toksec-'))
  try {
    const seedDir = path.join(tmpDir, 'seed')
    const dataDir = path.join(tmpDir, 'cache')
    const jsonl = Buffer.from('{"anilistId":21,"episode":1,"rows":[]}\n', 'utf8')
    const tar = Buffer.concat([makeTarEntry('live/serve/live/episode-answers.jsonl', jsonl), Buffer.alloc(1024, 0)])
    const zst = zlib.zstdCompressSync(tar)

    const logs = []
    const secretUrl = `https://${RANDOM_HOST_KEY}.seed.example.org/private/seed.tar.zst?token=${PASSKEY}`
    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': String(zst.length) }),
      body: new ReadableStream({
        start (controller) {
          controller.enqueue(new Uint8Array(zst))
          controller.close()
        }
      })
    })

    const loopbackSecretUrl = `http://127.0.0.1:8787/secret-path/seed.tar.zst?token=${PASSKEY}`
    await importSeed({
      seedUrl: loopbackSecretUrl,
      seedDir,
      force: true,
      fetchImpl: fakeFetch,
      log: (...a) => logs.push(a.join(' '))
    })
    const logged = logs.join('\n')
    assert.equal(logged.includes(PASSKEY), false, 'seedStore log must not leak query token')
    assert.equal(logged.includes('secret-path'), false, 'seedStore log must not leak URL path')

    const metaFile = path.join(seedDir, 'seed-meta.json')
    const diskMeta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
    diskMeta.seedUrl = secretUrl
    fs.writeFileSync(metaFile, JSON.stringify(diskMeta))

    const srv = createEmbeddedLocalIndexServer({ dataDir, seedDir })
    try {
      const status = srv.getStatus()
      const statusText = JSON.stringify(status.seedMeta)
      assert.equal(statusText.includes(RANDOM_HOST_KEY), false, 'server.getStatus().seedMeta must redact random hostname key')
      assert.equal(statusText.includes(PASSKEY), false, 'server.getStatus().seedMeta must redact query token')
      assert.equal(status.seedMeta.seedUrl, '(hidden).seed.example.org')
    } finally {
      await srv.destroy()
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// Surface 4: Android Capacitor logging config (loggingBehavior: "none")
// ---------------------------------------------------------------------------
await ok('Surface 4: capacitor/capacitor.config.js sets loggingBehavior: "none" in production and development', () => {
  const configPath = path.join(ROOT, 'capacitor/capacitor.config.js')
  const prevNodeEnv = process.env.NODE_ENV
  try {
    for (const envMode of ['production', 'development']) {
      process.env.NODE_ENV = envMode
      delete require.cache[require.resolve(configPath)]
      const cfg = require(configPath)
      assert.equal(cfg.loggingBehavior, 'none', `top-level loggingBehavior must be "none" in ${envMode}`)
      assert.equal(cfg.android?.loggingBehavior, 'none', `android.loggingBehavior must be "none" in ${envMode}`)
    }
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prevNodeEnv
    delete require.cache[require.resolve(configPath)]
  }
})

console.log(`token-log-security selftest: ${passed} passed`)
