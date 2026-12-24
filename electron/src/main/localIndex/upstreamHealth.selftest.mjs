/**
 * What is known of the private index server (upstreamHealth.js), one happening after another.
 * Run: node --experimental-default-type=module electron/src/main/localIndex/upstreamHealth.selftest.mjs
 */
import assert from 'node:assert/strict'
import { createUpstreamHealth, isRefusedAddress } from './upstreamHealth.js'

const MINUTE = 60_000
const answer = (status, type) => new Response(status === 204 ? null : 'x', { status, headers: type ? { 'content-type': type } : {} })

function make ({ url = 'https://index.example/key', memory = { address: null, lastSyncAt: 1 } } = {}) {
  const o = { url, now: 1_000_000, saves: 0, changes: 0, memory }
  o.health = createUpstreamHealth({ nowFn: () => o.now, pauseMs: MINUTE, getUrl: () => o.url, isActive: () => !!o.url, memory, save: () => { o.saves++ }, onChange: () => { o.changes++ } })
  o.is = (status, paused, why) => assert.deepEqual([o.health.shown().status, o.health.isPaused()], [status, paused], why)
  return o
}

for (const [status, type, refused] of [[200, 'application/json', false], [200, 'text/html; charset=utf-8', true], [401, '', true], [403, 'application/json', true], [404, 'application/json', false], [404, '', true], [404, 'text/plain', true], [500, 'text/html', false], [429, '', false]]) assert.equal(isRefusedAddress(answer(status, type)), refused, `${status} ${type}`)
assert.equal(isRefusedAddress(null), false)

{ // answers and outages
  const o = make()
  o.is('ready', false)
  o.health.down(o.url)
  o.is('degraded', true)
  assert.deepEqual([o.health.inOutage(), o.health.isDoubtful()], [true, true])
  o.now += MINUTE
  assert.equal(o.health.isPaused(), false, 'asked again after the pause')
  assert.equal(o.health.isDoubtful(), true, 'until it answers')
  o.health.ok(o.url)
  assert.equal(o.health.isDoubtful(), false)
  o.is('ok', false)
  const { changes, saves } = o
  o.health.ok(o.url)
  assert.deepEqual([o.changes, o.saves], [changes, saves], 'nothing new, nothing written')
}
{ // hours without an answer
  const o = make()
  o.health.ok(o.url)
  o.health.down(o.url)
  assert.equal(o.health.bringsEpisodes(), true)
  o.now += 6 * 60 * MINUTE
  o.health.down(o.url)
  assert.deepEqual([o.health.bringsEpisodes(), o.health.inOutage()], [false, false], 'then this device looks itself')
}
{ // a clock that was ahead and is right again
  const o = make()
  o.now += 200 * 24 * 60 * MINUTE
  o.health.ok(o.url)
  o.health.refused(o.url, answer(403))
  o.now -= 200 * 24 * 60 * MINUTE
  assert.equal(o.health.isPaused(), false, 'it is not left out until then')
  assert.ok(o.health.since() <= o.now)
  o.now += 24 * 60 * MINUTE
  assert.equal(o.health.bringsEpisodes(), false, 'refused for a day by now')
}
{ // a server that knows no sync
  const o = make()
  o.health.ok(o.url)
  assert.equal(o.health.bringsEpisodes(), true)
  o.health.knowsSync(o.url, false)
  o.is('ok', false)
  assert.deepEqual([o.health.bringsEpisodes(), make({ memory: o.memory }).health.bringsEpisodes()], [false, false], 'then this device looks itself, after a restart as well')
  o.health.knowsSync('https://index.example/before', true)
  assert.equal(o.health.bringsEpisodes(), false)
  const { saves } = o
  o.health.knowsSync(o.url, true)
  o.health.knowsSync(o.url, true)
  assert.deepEqual([o.health.bringsEpisodes(), o.saves - saves], [true, 1])
}
{ // one refusal of a server that has worked, and nobody asks again
  const o = make()
  o.health.ok(o.url)
  o.health.refused(o.url, answer(403))
  o.now += 29 * MINUTE
  assert.equal(o.health.bringsEpisodes(), true)
  o.now += 2 * MINUTE
  assert.equal(o.health.bringsEpisodes(), false, 'it has not taken it back, so this device looks')
  o.health.ok(o.url)
  assert.equal(o.health.bringsEpisodes(), true)
}
{ // a refusal
  const o = make()
  assert.equal(o.health.refused(o.url, answer(403)).refused, true)
  o.is('refused', true, 'never worked: at once')
  assert.equal(o.health.bringsEpisodes(), true, 'one can pass')
  o.now += 31 * MINUTE
  assert.equal(o.health.bringsEpisodes(), false)
  o.health.down(o.url)
  assert.equal(o.health.shown().status, 'refused', 'a lost connection takes no refusal back')
  assert.equal(make({ memory: o.memory }).health.shown().status, 'refused', 'still known after a restart')
  o.health.ok(o.url)
  o.is('ok', false)
  assert.equal(make({ memory: o.memory }).health.shown().status, 'ready')
}
{ // an address that has worked gets a second try
  const o = make()
  o.health.ok(o.url)
  o.memory.lastSyncAt = 5
  o.health.refused(o.url, answer(403))
  o.is('degraded', true)
  o.now += MINUTE / 2
  o.health.refused(o.url, answer(403))
  o.is('degraded', true, 'too soon to count')
  assert.equal(o.memory.lastSyncAt, 5)
  o.now += MINUTE
  o.health.refused(o.url, answer(403))
  o.is('refused', true)
  assert.equal(o.memory.lastSyncAt, 0)
}
{ // the sign-in page of a network
  const o = make()
  o.health.ok(o.url)
  for (let i = 0; i < 5; i++) {
    o.health.refused(o.url, answer(200, 'text/html'))
    assert.equal(o.health.shown().status, 'degraded')
    o.now += 2 * MINUTE
  }
}
{ // titles it gave no list for
  const o = make()
  o.health.failed(o.url, '7:1', o.now)
  o.is('degraded', true, 'never worked: no time to lose')
  o.health.ok(o.url)
  for (let i = 0; i < 4; i++) {
    const askedAt = o.now
    o.now += 3500
    o.health.failed(o.url, '7:1', askedAt)
  }
  o.is('ok', false, 'the same title, however often')
  o.health.ok(o.url)
  const together = o.now
  o.now += 3500
  for (const title of ['7:1', '7:2', '7:3']) o.health.failed(o.url, title, together)
  o.is('ok', false, 'several asked for at once')
  o.now += 1
  const askedAt = o.now
  o.now += 3500
  o.health.failed(o.url, '7:2', askedAt)
  o.is('degraded', true, 'another one later')
  o.health.ok(o.url)
  o.health.failed(o.url, '7:1', o.now)
  o.now += 61 * MINUTE
  o.health.failed(o.url, '7:2', o.now)
  o.is('ok', false, 'the first was long ago')
  o.health.down(o.url)
  o.is('degraded', true, 'no connection counts at once')
}
{ // an address no longer in use, another one, none at all
  const o = make()
  o.health.ok(o.url)
  const before = o.url
  o.url = 'https://index.example/other'
  o.health.reset()
  o.memory.lastSyncAt = 5
  for (const say of [() => o.health.down(before), () => o.health.ok(before), () => o.health.failed(before, '7:1', o.now), () => o.health.refused(before, answer(403))]) say()
  o.is('ready', false)
  assert.equal(JSON.stringify(o.memory).includes('key'), false, 'the address itself is never written down')
  o.url = ''
  o.health.reset()
  o.is('off', false)
  assert.deepEqual([o.health.inOutage(), o.health.bringsEpisodes()], [false, false])
}

console.log('upstreamHealth selftest passed')
