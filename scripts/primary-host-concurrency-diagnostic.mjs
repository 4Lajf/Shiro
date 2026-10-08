import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { settings } from '@/modules/settings.js'
const root = process.cwd()
const sourceFile = 'common/modules/seasonal/grab/cascadeSearch.js'
const baseline = execFileSync('git', ['show', `62d0477c:${sourceFile}`], { encoding: 'utf8' })
const changed = fs.readFileSync(sourceFile, 'utf8')
fs.mkdirSync('.local/experiments', { recursive: true })
async function load (source, name) {
  source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, quote, relative) => `from ${quote}${pathToFileURL(path.resolve(path.dirname(sourceFile), relative)).href}${quote}`)
    .replace('async function fetchHost (host, target, ctx) {', 'async function fetchHost (host, target, ctx) { return globalThis.__primaryHostMock(host,target,ctx);')
  const file = path.join(root, '.local/experiments', name + '.mjs')
  fs.writeFileSync(file, source)
  return import(pathToFileURL(file))
}
const serial = await load(baseline, 'serial')
const parallel = await load(changed, 'parallel')
settings.value = { ...settings.value, adult: 'hentai' }
const target = { anilistId: 1, anidbAid: 2, anidbEid: 3, titles: ['Latency Show'], rawSearchTitles: ['Latency Show'],
  displayTitle: 'Latency Show', nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', seasonHint: 1, resolution: '1080' }
const config = { groups: [], autoGrabSize: false, usenet: { enabled: false } }
const latency = { seadex: 80, animetosho: 700, nyaa: 450 }
const item = host => ({ host, infoHash: 'a'.repeat(40), title: '[ASW] Latency Show - 01 [1080p]',
  guid: `https://nyaa.si/view/1`, link: 'magnet:?xt=urn:btih:' + 'a'.repeat(40),
  size: '500 MiB', seeders: 12, trusted: true })
async function run (module) {
  let active = 0, peak = 0
  const calls = []
  globalThis.__primaryHostMock = async (host, currentTarget, ctx) => {
    assert.equal(ctx.serial, true)
    assert.equal(ctx.requestGapMs, 600)
    assert.ok(host in latency, 'No extra provider may run')
    calls.push(host); active++; peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, latency[host]))
    active--
    return [item(host)]
  }
  module.resetHostBreakers()
  const begin = performance.now()
  const result = await module.cascadeSearch(structuredClone(target), config, { serial: true })
  return { result, calls, peak, milliseconds: performance.now() - begin }
}
const a = await run(serial), b = await run(parallel)
assert.equal(a.peak, 1)
assert.equal(b.peak, 2)
assert.deepEqual(b.calls, a.calls)
assert.deepEqual(b.result.items, a.result.items)
assert.deepEqual(b.result.pick, a.result.pick)
assert.deepEqual(b.result.skips, a.result.skips)
assert.equal(b.result.ok, true)
assert.deepEqual(b.result.debug.timings.map(x => x.host), a.result.debug.timings.map(x => x.host))
assert.ok(b.milliseconds < a.milliseconds - 800, 'Independent hosts overlap with identical controlled provider latency')
// Exercise the identity dependency without changing the configured per-host budget.
const dependencyTarget = { ...target, anidbAid: null, mediaIsAdult: true, mediaGenres: ['Hentai'] }
// Hentai skips AnimeTosho, so instead retain SFW routing and configure real Usenet readiness.
delete dependencyTarget.mediaIsAdult; delete dependencyTarget.mediaGenres
let dependencyObserved = false
globalThis.__primaryHostMock = async (host, currentTarget, ctx) => {
  if (host === 'animetosho') { await new Promise(resolve => setTimeout(resolve, 20)); currentTarget.anidbAid = 777 }
  if (host === 'amenzb' || host === 'aninzb') { assert.equal(currentTarget.anidbAid, 777); dependencyObserved = true }
  return [item(host)]
}
const dependencySettings = { ...config, usenet: { enabled: true, amenzbApiKey: 'test', aninzb: true,
  client: 'sabnzbd', clientUrl: 'http://localhost', clientApiKey: 'test' } }
// Production readiness is separately tested; assert the scheduling dependency directly
// through the exact branch when hosts are eligible in this settings schema.
await parallel.cascadeSearch(dependencyTarget, dependencySettings, { serial: true })
assert.equal(dependencyObserved, true, 'Newznab sees the identity discovered by AnimeTosho')
const measured = { controlledLatenciesMs: latency, serialMs: a.milliseconds, concurrentMs: b.milliseconds,
  serialPeak: a.peak, concurrentPeak: b.peak, sameCandidatePool: true, samePicker: true, dependencyObserved }
fs.writeFileSync('.local/experiments/primary-host-measurement.json', JSON.stringify(measured, null, 2))
console.log(JSON.stringify(measured))
