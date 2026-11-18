// The Japanese TV listing comes from the release index's one file (owner R431, 2026-11-14: "the TV listing is read by the server once
// and served to every app"): which reads the app makes (common/modules/seasonal/syoboiCore.js), and that the poster's module
// (syoboi.js) no longer asks the listing site, the main process's reader of it, or the AniList-to-Syoboi list.
// Run: node --experimental-default-type=module common/modules/seasonal/syoboiServed.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServedSyoboi, syoboiShowsOf, wantedForSyoboi, REFRESH, RETRY } from './syoboiCore.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

const MIN = 60 * 1000
const BASE = 'https://server.example'
const show = (id, extra = {}) => ({ id, countryOfOrigin: 'JP', status: 'RELEASING', ...extra })
// The server's shape (its docs/api.md `/syoboi.json`); Pop Pap Polters' first-run break of 11/1 (delayNotice.selftest.mjs).
const FILE = {
  at: '2026-11-18T09:00:00.000Z', from: '2026-10-28T09:00:00.000Z', to: '2026-12-04T09:00:00.000Z',
  shows: { 180001: [{ tid: 7425, chId: 6, st: Date.parse('2026-10-25T10:00:00+09:00'), count: 4, comment: '!11/1は放送休止' }], 180002: [] },
  counts: { shows: 2, programs: 1 }
}
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

function world ({ answer = () => reply(200, FILE), base = BASE } = {}) {
  const w = { t: Date.parse('2026-11-18T10:00:00Z'), asked: [], published: [], base }
  w.served = createServedSyoboi({
    base: () => w.base,
    fetchFile: async (at) => { w.asked.push(`${at}/syoboi.json`); const a = answer(); if (a === 'down') throw new Error('down'); return a },
    publish: (byMedia) => w.published.push(byMedia),
    now: () => w.t
  })
  return w
}

await ok('one read of the server file fills every show', async () => {
  const w = world()
  await w.served.request(show(180001))
  w.served.request(show(180002))
  assert.deepEqual(w.asked, [`${BASE}/syoboi.json`])
  assert.equal(w.published.length, 1)
  assert.deepEqual(Object.keys(w.published[0]).sort(), ['180001', '180002'])
  assert.equal(w.published[0][180001][0].comment, '!11/1は放送休止')
})

await ok('read again only after an hour', async () => {
  const w = world()
  await w.served.request(show(1))
  w.t += REFRESH - MIN
  await w.served.request(show(1))
  assert.equal(w.asked.length, 1)
  w.t += 2 * MIN
  await w.served.request(show(1))
  assert.equal(w.asked.length, 2)
})

await ok('a failure is asked again after 15 minutes; a 404 after an hour', async () => {
  for (const [answer, wait] of [[() => 'down', RETRY], [() => reply(500, null), RETRY], [() => reply(404, null), REFRESH]]) {
    const w = world({ answer })
    await w.served.request(show(1))
    assert.equal(w.published.length, 0)
    w.t += wait - MIN
    await w.served.request(show(1))
    assert.equal(w.asked.length, 1)
    w.t += 2 * MIN
    await w.served.request(show(1))
    assert.equal(w.asked.length, 2)
  }
})

await ok('nothing is read with no server connected, or for a show that is not Japanese and airing', async () => {
  const w = world({ base: '' })
  assert.equal(w.served.request(show(1)), null)
  w.base = BASE
  assert.equal(w.served.request(show(1, { countryOfOrigin: 'KR' })), null)
  assert.equal(w.served.request(show(1, { status: 'FINISHED' })), null)
  assert.equal(w.asked.length, 0)
  assert.equal(wantedForSyoboi(show(1, { status: 'NOT_YET_RELEASED', nextAiringEpisode: { episode: 1 } })), true)
})

await ok('the file is read as the server writes it; bad rows left out', async () => {
  assert.deepEqual(syoboiShowsOf(null), {})
  assert.deepEqual(syoboiShowsOf({ shows: { x: [], 5: 'no', 6: [{ tid: 1, chId: 2, st: 10, count: null }, { tid: 0, st: 1 }, { tid: 3 }] } }),
    { 6: [{ tid: 1, chId: 2, st: 10, count: null, comment: '' }] })
})

await ok('the poster module asks only the server', async () => {
  const src = readFileSync(new URL('./syoboi.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
  assert.match(src, /\/syoboi\.json/)
  for (const gone of ['syoboiPrograms', 'cal.syoboi.jp', 'kawaiioverflow', 'COMMON']) assert.ok(!src.includes(gone), `syoboi.js still names ${gone}`)
})

console.log(`syoboi served: ${passed} passed`)
