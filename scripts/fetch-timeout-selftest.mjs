// The app's fetch wrapper (common/modules/networking.js) keeps the caller's own abort signal. Replacing it with the offline
// signal would stop every caller's timeout from firing: the release index's 8 s requests (the Mirrors lookup once waited 54 s
// for a 404), its existence check and /rank's 70 s cap.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/fetch-timeout-selftest.mjs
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
/** What Android's own fetch does with everything but a GET: no signal reaches it, and it has no limit. */
const DEAF = '/deaf'
const seen = []
globalThis.location ??= { hostname: 'localhost' }
globalThis.addEventListener ??= () => {}
/** Whether the connection check (a small request to one fixed address) gets an answer, and how often it was asked. */
const reach = { up: true, asked: 0 }
const slowFetch = (url, init = {}) => new Promise((resolve, reject) => {
  if (String(url).includes('generate_204')) {
    reach.asked++
    return reach.up ? resolve(new Response(null, { status: 204 })) : reject(new TypeError('Failed to fetch'))
  }
  if (String(url).includes(DEAF) || String(url).includes('graphql.anilist.co')) return
  seen.push(init.signal || null)
  const timer = setTimeout(() => resolve(new Response('{}', { status: 200 })), String(url).includes(HELD) ? 600_000 : 3000)
  init.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal.reason ?? new DOMException('aborted', 'AbortError')) })
})
globalThis.window.fetch = slowFetch
globalThis.fetch = slowFetch
const { status, isOffline, isAnilistDown } = await import('../common/modules/networking.js')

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

  await ok('the limit holds where the fetch under it pays no attention to a signal (a POST, PUT or DELETE on Android)', async () => {
    const within = (ms, promise) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms, 'still waiting'))])
    for (const url of ['https://api.example.test/deaf', 'http://192.168.1.5/deaf']) {
      const outcome = window.fetch(url, { method: 'PUT', signal: AbortSignal.timeout(100) }).then(() => 'answered', (e) => e?.name)
      assert.equal(await within(5_000, outcome), 'TimeoutError')
    }
    // The question whether AniList is down is such a request too, and every failed one waits for its answer.
    assert.equal(await within(20_000, isAnilistDown({ message: 'The AniList API is temporarily disabled' })), true)
    status.value = 'online'
  })

  await ok('without a signal of its own a request still carries the offline signal (answered while the module says online)', async () => {
    const before = seen.length
    const outcome = await window.fetch('https://index.example.test/latest.json').then((r) => r.status, (e) => e?.name)
    // A sandbox without internet fails the module's own reachability ping and goes "offline": then the request is refused by
    // design (AbortedOffline / the offline answer), which is not what this test is about.
    if (status.value === 'online') assert.equal(outcome, 200)
    if (seen.length > before) assert.ok(seen.at(-1), 'the offline signal is attached')
  })

  await ok('the connection check stops once the connection is back, whoever noticed it, and a later outage starts it again', async () => {
    const realTimeout = globalThis.setTimeout
    // The monitor looks every 3 to 5 seconds: here a hundred times as often.
    globalThis.setTimeout = (fn, ms, ...args) => realTimeout(fn, ms / 100, ...args)
    const wait = (ms) => new Promise((resolve) => realTimeout(resolve, ms))
    try {
      status.value = 'online'
      reach.up = false
      assert.equal(await isOffline({ message: 'failed to fetch' }), true)
      assert.equal(status.value, 'offline')
      reach.up = true
      status.value = 'online' // what the browser's "online" and the window shown again do
      await wait(150)
      reach.asked = 0
      await wait(600)
      assert.equal(reach.asked, 0, 'nothing is asked while online')
      reach.up = false // more than the 5 s between two checks have passed by then
      assert.equal(await isOffline({ message: 'failed to fetch' }), true)
      reach.up = true
      for (let i = 0; i < 100 && status.value !== 'online'; i++) await wait(20)
      assert.equal(status.value, 'online', 'the next outage is watched, and its end noticed')
    } finally { globalThis.setTimeout = realTimeout }
  })

  console.log(`fetch-timeout-selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
