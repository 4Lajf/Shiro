// The viewer's list is asked for again once for everyone, with a growing pause after a failure
// (common/modules/providers/listRecovery.js; coordinator 2026-11-11). Counted before: 95, 103 and 217 list requests in one to four
// minutes when AniList answered the list with nothing. This counts the fetches.
// Run: node --experimental-default-type=module scripts/list-recovery-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createListRecovery, RECOVERY_PAUSES_MS } from '../common/modules/providers/listRecovery.js'

const good = { data: { MediaListCollection: { lists: [] } } }
const empty = { data: null, errors: [{ message: 'Failed to load your AniList anime lists. The request timed out or returned no data. Try again shortly.' }] }
const hasData = (res) => !!res?.data?.MediaListCollection?.lists
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A recovery whose fetch answers what `answers` says next (the last one repeats), with a clock the test moves. */
function setUp (answers) {
  let fetches = 0
  let t = 1_000_000
  const release = []
  const recovery = createListRecovery({
    hasData,
    now: () => t,
    fetchFresh: () => new Promise((resolve, reject) => {
      const a = answers[Math.min(fetches, answers.length - 1)]
      fetches++
      release.push(() => (a instanceof Error ? reject(a) : resolve(a)))
    })
  })
  return { recovery, fetches: () => fetches, answer: async () => { for (const r of release.splice(0)) r(); await tick() }, pass: (ms) => { t += ms } }
}

// 1. Twelve callers at once (the nine Home rows, the Library, the Seasonal home, the waiting list): one fetch, one answer for all.
{
  const { recovery, fetches, answer } = setUp([empty])
  const calls = Array.from({ length: 12 }, () => recovery.recover())
  await tick()
  assert.equal(fetches(), 1, 'one fetch for twelve callers')
  assert.equal(recovery.state().running, true)
  await answer()
  for (const got of await Promise.all(calls)) assert.equal(got, empty)
}
// 2. After a failed recovery, callers get the failed answer at once and nothing is fetched until the pause has passed; each failure
// in a row waits longer. Four minutes of callers arriving every second: 4 fetches (at 0, 30, 90 and 210 s; three requests each at
// most), where there were over 200 requests.
{
  const { recovery, fetches, answer, pass } = setUp([empty])
  let total = 0
  for (let second = 0; second < 240; second++) {
    const before = fetches()
    const call = recovery.recover()
    await tick()
    if (fetches() > before) { total++; await answer() }
    assert.equal(await call, empty)
    pass(1000)
  }
  assert.equal(total, 4, `fetches in four minutes: ${total}`)
  assert.equal(fetches(), 4)
  assert.equal(recovery.state().failures, 4)
  assert.ok(recovery.state().waitMs > 0 && recovery.state().waitMs <= RECOVERY_PAUSES_MS[3])
}
assert.deepEqual(RECOVERY_PAUSES_MS, [30_000, 60_000, 120_000, 300_000, 900_000])
// The pause never grows past the last step.
{
  const { recovery, fetches, answer, pass } = setUp([empty])
  for (let i = 0; i < 9; i++) { const c = recovery.recover(); await tick(); await answer(); await c; pass(RECOVERY_PAUSES_MS[RECOVERY_PAUSES_MS.length - 1] + 1) }
  assert.equal(fetches(), 9, 'one fetch per longest pause, for ever')
}
// 3. A good answer clears it: the next failure starts from the first pause again.
{
  const { recovery, fetches, answer, pass } = setUp([empty, good, empty, empty])
  let c = recovery.recover(); await tick(); await answer(); assert.equal(await c, empty)
  pass(30_000)
  c = recovery.recover(); await tick(); await answer(); assert.equal(await c, good)
  assert.deepEqual(recovery.state(), { failures: 0, running: false, waitMs: 0 })
  c = recovery.recover(); await tick(); await answer(); assert.equal(await c, empty)
  assert.equal(recovery.state().waitMs, 30_000, 'back to the first pause')
  assert.equal(fetches(), 3)
  // reset(): a good list arrived another way.
  recovery.reset()
  c = recovery.recover(); await tick()
  assert.equal(fetches(), 4, 'asked at once after a reset')
  await answer(); await c
}
// 4. A fetch that throws (the app is offline) is a failure too: the same error for everyone, no second fetch within the pause.
{
  const offline = new Error('AniList API is temporarily disabled or network is offline')
  const { recovery, fetches, answer, pass } = setUp([offline, good])
  const calls = [recovery.recover(), recovery.recover()].map((c) => c.then(() => null, (e) => e))
  await tick(); await answer()
  for (const c of calls) assert.equal(await c, offline)
  await assert.rejects(recovery.recover(), offline)
  assert.equal(fetches(), 1)
  pass(30_000)
  const c = recovery.recover(); await tick(); await answer()
  assert.equal(await c, good)
  assert.equal(fetches(), 2)
}

// 5. Explicit manual retry (`recover({ force: true })`) bypasses active backoff pause (11.21) while still coalescing with an in-flight recovery.
{
  const { recovery, fetches, answer } = setUp([empty, good])
  let c = recovery.recover(); await tick(); await answer(); assert.equal(await c, empty)
  assert.ok(recovery.state().waitMs > 0, 'backoff is active after failure')
  // Unforced call during backoff returns cached failure without fetching.
  assert.equal(await recovery.recover(), empty)
  assert.equal(fetches(), 1)
  // Forced call during active backoff fetches immediately; concurrent calls coalesce on the same fetch.
  const forced = recovery.recover({ force: true })
  const concurrent = recovery.recover({ force: true })
  await tick()
  assert.equal(fetches(), 2, 'force: true bypasses backoff pause')
  assert.equal(recovery.state().running, true)
  await answer()
  assert.equal(await forced, good)
  assert.equal(await concurrent, good)
  assert.deepEqual(recovery.state(), { failures: 0, running: false, waitMs: 0 }, 'forced success clears backoff state')
}
// 6. Wiring: LibraryPage Try again -> loadLibraryLists({ force }) -> Helper.userLists({ force: true }) -> recover({ force }).
{
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(read('common/routes/library/LibraryPage.svelte'), /on:click=\{\(\) => refreshLists\(true\)\}>Try again<\/button>/)
  assert.match(read('common/modules/library/lists.js'), /loadLibraryLists \(\{ force = false \} = \{\}\)/)
  assert.match(read('common/modules/providers/helper.js'), /recover\(\{ force: !!variables\?\.force \}\)/)
}

console.log('list-recovery selftest: PASS')
