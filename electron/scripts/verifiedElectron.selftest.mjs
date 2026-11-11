// The packaged app's Electron is used only when it is the pinned file (electron/scripts/verifiedElectron.cjs; security audit
// 2026-11-11, row 8). A local stand-in for the server answers here; no real download.
// Run: node electron/scripts/verifiedElectron.selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { verifiedElectronDir } = require('./verifiedElectron.cjs')
const realPins = require('../electron-checksums.json')

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const GOOD = Buffer.from('the pinned electron build')
const BAD = Buffer.from('something else under the same name')
const NAME = 'electron-v1.2.3-win32-x64.zip'
const pins = { mirror: 'https://server.test/electron/', dir: '1.2.3', files: { [NAME]: sha(GOOD) } }
const root = mkdtempSync(path.join(tmpdir(), 'shiru-electron-check-'))
let calls = []
const serving = (bytes, status = 200) => async (url) => { calls.push(String(url)); return new Response(status === 200 ? bytes : 'no', { status }) }
const ask = (cacheDir, fetchImpl, over = {}) => verifiedElectronDir({ version: '1.2.3', platformName: 'win32', arch: 'x64', cacheDir, pins, fetchImpl, ...over })

try {
  await ok('the pinned file is fetched from the pinned address, checked and kept', async () => {
    const cacheDir = path.join(root, 'a')
    calls = []
    const dir = await ask(cacheDir, serving(GOOD))
    assert.deepEqual(calls, ['https://server.test/electron/1.2.3/electron-v1.2.3-win32-x64.zip'])
    assert.deepEqual(readdirSync(dir), [NAME])
    assert.ok(readFileSync(path.join(dir, NAME)).equals(GOOD))
    // The checked copy is used again without asking the server.
    calls = []
    assert.equal(await ask(cacheDir, serving(BAD)), dir)
    assert.deepEqual(calls, [])
  })

  await ok('a file that is not the pinned one stops the build and is not left behind', async () => {
    const cacheDir = path.join(root, 'b')
    await assert.rejects(ask(cacheDir, serving(BAD)), /is not the pinned file: SHA-256 [0-9a-f]{64}, pinned [0-9a-f]{64}/)
    assert.deepEqual(readdirSync(path.join(cacheDir, '1.2.3')), [], 'nothing for electron-builder to pick up')
  })

  await ok('a kept copy that was changed is not trusted: it is fetched and checked again', async () => {
    const cacheDir = path.join(root, 'c')
    mkdirSync(path.join(cacheDir, '1.2.3'), { recursive: true })
    writeFileSync(path.join(cacheDir, '1.2.3', NAME), BAD)
    calls = []
    const dir = await ask(cacheDir, serving(GOOD))
    assert.equal(calls.length, 1)
    assert.ok(readFileSync(path.join(dir, NAME)).equals(GOOD))
    writeFileSync(path.join(dir, NAME), BAD)
    await assert.rejects(ask(cacheDir, serving(BAD)), /is not the pinned file/)
    assert.ok(!existsSync(path.join(dir, NAME)))
  })

  await ok('a platform with no pin, and a server that does not answer, stop the build', async () => {
    calls = []
    await assert.rejects(ask(path.join(root, 'd'), serving(GOOD), { arch: 'arm64' }), /No pinned SHA-256 for electron-v1\.2\.3-win32-arm64\.zip/)
    assert.deepEqual(calls, [], 'nothing is fetched for a file that cannot be checked')
    await assert.rejects(ask(path.join(root, 'e'), serving(GOOD, 404)), /answered 404/)
  })

  await ok("the repo's own pins name the Electron the app is built on, for every platform the release builds", () => {
    const version = require('../package.json').devDependencies.electron
    assert.equal(realPins.dir, version, 'the pinned folder is the installed Electron version')
    for (const [platform, arch] of [['win32', 'x64'], ['linux', 'x64'], ['darwin', 'x64'], ['darwin', 'arm64']]) {
      assert.match(realPins.files[`electron-v${version}-${platform}-${arch}.zip`] || '', /^[0-9a-f]{64}$/, `${platform} ${arch}`)
    }
    assert.match(realPins.mirror, /^https:\/\//)
  })

  await ok('the step electron-builder runs before packaging checks the real pins: a server sending other bytes fails the build', async () => {
    const beforePack = require('./verifiedElectron.cjs')
    const projectDir = path.join(root, 'project')
    const realFetch = globalThis.fetch
    const asked = []
    globalThis.fetch = async (url) => { asked.push(String(url)); return new Response(BAD) }
    try {
      await assert.rejects(beforePack({ arch: 1, electronPlatformName: 'win32', packager: { projectDir } }), /is not the pinned file/)
      assert.deepEqual(asked, [`${realPins.mirror}${realPins.dir}/electron-v${realPins.dir}-win32-x64.zip`])
      asked.length = 0
      await assert.rejects(beforePack({ arch: 4, electronPlatformName: 'darwin', packager: { projectDir } }), /is not the pinned file/)
      assert.match(asked[0], /darwin-x64\.zip$/, 'a universal macOS build checks each of its two files')
    } finally {
      globalThis.fetch = realFetch
    }
    // The folder that step fills is the one the build is told to take Electron from, and nothing in the build config downloads one.
    const config = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
    const from = /^electronDist:\s*(\S+)\s*$/m.exec(config)?.[1]
    assert.equal(path.resolve(projectDir, from), path.join(projectDir, 'node_modules', '.cache', 'shiru-electron', realPins.dir))
    assert.ok(!/^electronDownload:/m.test(config), 'no second, unchecked way to fetch Electron')
  })

  console.log(`verifiedElectron selftest: ${passed} passed`)
} finally {
  // Only the exact directory returned by mkdtemp.
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('shiru-electron-check-')) rmSync(root, { recursive: true, force: true })
}
