// Prelinked replay graph (benchmark-prelink.mjs): build, bind, refuse tampering, and load the
// same module surface without loader hooks as the stock hooks give.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { buildReplayPrelink, verifyReplayPrelink, replayPrelinkEntries } from './benchmark-prelink.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const workspace = path.resolve(here, '..')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-prelink-test-'))
const dir = path.join(root, 'prelink')
const seal = 'f'.repeat(64)

function removeTree (target) {
  // Files only, then the (now empty) directories: no recursive delete.
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name)
    if (entry.isDirectory()) removeTree(full)
    else fs.unlinkSync(full)
  }
  fs.rmdirSync(target)
}

try {
  const { file, manifest } = await buildReplayPrelink({ workspace, dir, sealSha256: seal })
  const entries = replayPrelinkEntries(workspace)
  assert.deepEqual(Object.keys(manifest.entries), entries)
  assert.ok(manifest.copies.length > 50, 'graph copied')
  assert.ok(manifest.sources.every(([url]) => !/node-fetch|undici|cross-fetch-ponyfill\/_node/.test(url)), 'stubbed fetch chain stays out of the graph')
  assert.ok(manifest.dynamicClosure.some(([parent, specifier]) => parent.endsWith('/hydrateSeeders.js') && specifier === '@/modules/bridge.js'),
    'unexecuted literal dynamic imports are closed over')
  const lexer = await import(pathToFileURL(createRequire(path.join(workspace, 'package.json')).resolve('es-module-lexer')).href)
  await lexer.init
  for (const [copy] of manifest.copies) {
    for (const entry of lexer.parse(fs.readFileSync(fileURLToPath(copy), 'utf8'))[0]) {
      assert.notEqual(entry.d, -2, 'import.meta replaced: ' + copy)
      assert.match(entry.n, /^(?:file|node):/, 'every specifier pre-resolved: ' + copy)
    }
  }
  assert.equal(verifyReplayPrelink(file, seal).manifestSha256, manifest.manifestSha256)
  assert.throws(() => verifyReplayPrelink(file, '0'.repeat(64)), /prelink_seal_mismatch/)
  await assert.rejects(buildReplayPrelink({ workspace, dir, sealSha256: seal }), /prelink_dir_exists/)

  // Same exports with and without hooks. The probe prints each entry's export names and the
  // type of each export, imported in the replay's order.
  const probe = path.join(root, 'probe.mjs')
  fs.writeFileSync(probe, `
    const map = process.env.SHIRU_REPLAY_PRELINK ? JSON.parse((await import('node:fs')).readFileSync(process.env.SHIRU_REPLAY_PRELINK, 'utf8')).entries : null
    const out = []
    for (const specifier of ${JSON.stringify(entries)}) {
      const ns = await import(map ? map[specifier] : specifier)
      out.push([specifier, Object.keys(ns).sort().map(key => key + ':' + typeof ns[key])])
    }
    process.stdout.write(JSON.stringify(out))
  `.replace(/^ {4}/gm, ''))
  const env = { ...process.env, SHIRU_BENCHMARK_STUBS: '1' }
  delete env.SHIRU_REPLAY_PRELINK
  const stock = spawnSync(process.execPath, ['--import', pathToFileURL(path.join(here, 'shiru-node-hooks.mjs')).href, '--experimental-default-type=module', probe],
    { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 300000, env })
  assert.equal(stock.status, 0, stock.stderr)
  const linked = spawnSync(process.execPath, ['--import', pathToFileURL(path.join(here, 'benchmark-replay-boot.mjs')).href, '--experimental-default-type=module', probe],
    { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 300000, env: { ...env, SHIRU_REPLAY_PRELINK: file } })
  assert.equal(linked.status, 0, linked.stderr)
  assert.equal(linked.stderr, '')
  assert.deepEqual(JSON.parse(linked.stdout), JSON.parse(stock.stdout))

  // A changed copy is refused.
  fs.appendFileSync(fileURLToPath(manifest.copies[0][0]), '\n')
  assert.throws(() => verifyReplayPrelink(file, seal), /prelink_file_changed/)
  console.log(`Replay prelink tests passed: ${manifest.copies.length} copies, hook-free exports match, seal and tamper binding`)
} finally {
  assert.ok(root.startsWith(path.join(os.tmpdir(), 'shiru-prelink-test-')))
  removeTree(root)
}
