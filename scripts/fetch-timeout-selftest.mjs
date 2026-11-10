// The app's fetch wrapper (common/modules/networking.js) keeps the caller's own abort signal. Replacing it with the offline
// signal would stop every caller's timeout from firing: the release index's 8 s requests (the Mirrors lookup once waited 54 s
// for a 404), its existence check and /rank's 70 s cap.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/fetch-timeout-selftest.mjs
import assert from 'node:assert/strict'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

// networking.js wraps window.fetch at import: a fetch that answers when its signal aborts, or after 3 s. The one request the
// first check times out (HELD) is answered only when its signal aborts: with no signal reaching it, it answers after 10 minutes,
// which ends the run as 'answered' and fails it by name.
const HELD = '/releases/x/mirrors'
const seen = []
globalThis.location ??= { hostname: 'localhost' }
globalThis.addEventListener ??= () => {}
const slowFetch = (url, init = {}) => new Promise((resolve, reject) => {
  seen.push(init.signal || null)
  const timer = setTimeout(() => resolve(new Response('{}', { status: 200 })), String(url).includes(HELD) ? 600_000 : 3000)
  init.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal.reason ?? new DOMException('aborted', 'AbortError')) })
})
globalThis.window.fetch = slowFetch
globalThis.fetch = slowFetch
const { status } = await import('../common/modules/networking.js')

try {
  await ok('a caller\'s timeout ends an external request through the app\'s fetch wrapper', async () => {
    assert.notEqual(window.fetch, slowFetch, 'networking.js wrapped fetch')
    const outcome = await window.fetch('https://index.example.test/releases/x/mirrors', { signal: AbortSignal.timeout(100) })
      .then(() => 'answered', (e) => e?.name || 'error')
    // Ended by the caller's timeout and by nothing else: the stand-in ends only when the signal it was handed aborts. (It was
    // "within 1,500 ms" against an answer after 3 s, a margin a busy machine can use up.)
    assert.equal(outcome, 'TimeoutError', 'the caller\'s timeout fired')
    assert.ok(seen.at(-1) && seen.at(-1) !== null, 'the request carried a signal')
  })

  await ok('without a signal of its own a request still carries the offline signal (answered while the module says online)', async () => {
    const before = seen.length
    const outcome = await window.fetch('https://index.example.test/latest.json').then((r) => r.status, (e) => e?.name)
    // A sandbox without internet fails the module's own reachability ping and goes "offline": then the request is refused by
    // design (AbortedOffline / the offline answer), which is not what this test is about.
    if (status.value === 'online') assert.equal(outcome, 200)
    if (seen.length > before) assert.ok(seen.at(-1), 'the offline signal is attached')
  })

  await ok('a caller giving up is not passed to the outage checks', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../common/modules/networking.js', import.meta.url), 'utf8')
    assert.match(src, /AbortSignal\.any\(\[options\.signal, offlineController\.signal\]\)/)
    assert.match(src, /if \(error\.name !== 'AbortedOffline' && !options\.signal\?\.aborted\) fetchError\(error\)/)
  })

  console.log(`fetch-timeout-selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
