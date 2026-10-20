/**
 * The strict benchmark probe runs without the app's outage monitor (auto/determinism, review
 * finding "networking.js offline monitor"). No network: every answer is scripted.
 *
 *   - a process whose entry is `library-search-audit.mjs` (every probe, lane worker and offline
 *     re-execution child) gets the always-online stub for common/modules/networking.js, however
 *     it is imported: no ping, no fetch wrapper, status 'online';
 *   - with a ping host that hangs at process start, SeaDex is still asked (the real monitor
 *     flips to 'offline' and `fetchSeadexTorrents` returns [] without a request);
 *   - any other entry script (the app's own modules under test) still gets the real monitor.
 *
 * Run: node --experimental-default-type=module scripts/benchmark-networking-stub-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const hooks = pathToFileURL(path.join(ROOT, 'scripts', 'shiru-node-hooks.mjs')).href
const common = pathToFileURL(path.join(ROOT, 'common') + '/').href

// The child: a fake network where the connectivity ping host hangs for the first 2.5 s (a blip
// at process start) and SeaDex answers; it imports the monitor the way the probe does (a
// relative path, through harness-style code) and the way seadex.js does (`@/`).
const child = `
const started = Date.now()
const seen = []
const original = async (input, init = {}) => {
  const url = String(input?.url || input)
  seen.push(url)
  if (/cloudflare\\.com/.test(url) && Date.now() - started < 2500) {
    return new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }))
  }
  return new Response(/cloudflare/.test(url) ? null : JSON.stringify({ page: 1, perPage: 50, totalItems: 0, totalPages: 0, items: [] }), { status: /cloudflare/.test(url) ? 204 : 200 })
}
globalThis.fetch = original
const networking = await import(${JSON.stringify(new URL('modules/networking.js', common).href)})
const wrapped = globalThis.fetch !== original
const { fetchSeadexTorrents } = await import(${JSON.stringify(new URL('modules/anime/seadex.js', common).href)})
await new Promise(resolve => setTimeout(resolve, 3000))
let status
networking.status.subscribe(value => { status = value })()
const before = seen.filter(url => /releases\\.moe/.test(url)).length
await fetchSeadexTorrents(21)
const seadex = seen.filter(url => /releases\\.moe/.test(url)).length - before
console.log(JSON.stringify({ stub: networking.BENCHMARK_NETWORKING_STUB === true, wrapped, status, seadex,
  pinged: seen.some(url => /cloudflare/.test(url)) }))
process.exit(0)
`

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-networking-stub-'))
const run = (name, env = {}) => {
  const file = path.join(tmp, name)
  fs.writeFileSync(file, child)
  const environment = { ...process.env, ...env }
  delete environment.SHIRU_BENCHMARK_NETWORKING_STUB
  Object.assign(environment, env)
  const out = spawnSync(process.execPath, ['--import', hooks, '--experimental-default-type=module', file],
    { cwd: ROOT, encoding: 'utf8', env: environment, timeout: 60_000 })
  assert.equal(out.status, 0, `${name}: ${out.stderr.slice(-1500)}`)
  return JSON.parse(out.stdout.trim().split('\n').at(-1))
}

try {
  const probe = run('library-search-audit.mjs')
  assert.deepEqual(probe, { stub: true, wrapped: false, status: 'online', seadex: 1, pinged: false },
    'a probe process gets the always-online stub: no ping, no fetch wrapper, and SeaDex is asked through a start-up blip')
  const app = run('app-module-check.mjs')
  assert.equal(app.stub, false, 'any other entry script keeps the app\'s monitor')
  assert.equal(app.wrapped, true)
  assert.equal(app.pinged, true)
  assert.deepEqual([app.status, app.seadex], ['offline', 0], 'the app\'s monitor, after a start-up blip: offline, and SeaDex is never asked (what the probe must not inherit)')
  const forced = run('app-module-check.mjs', { SHIRU_BENCHMARK_NETWORKING_STUB: '1' })
  assert.equal(forced.stub, true, 'an explicit SHIRU_BENCHMARK_NETWORKING_STUB=1 turns it on for any entry')
  const refused = run('library-search-audit.mjs', { SHIRU_BENCHMARK_NETWORKING_STUB: '0' })
  assert.equal(refused.stub, false, 'and an explicit 0 turns it off (the probe then refuses to run)')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log('benchmark networking stub selftest passed')
