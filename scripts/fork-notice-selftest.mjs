// node --experimental-default-type=module scripts/fork-notice-selftest.mjs
// The note that this app is a fork (common/modules/forkNoticeCore.js): once per install, a little after the start, never over a
// question that is on screen, and it credits the original author with their support link.
import assert from 'node:assert/strict'
import { createForkNotice, FORK_NOTICE, ORIGINAL_SUPPORT_URL, FIRST_MS, RETRY_MS, MAX_TRIES } from '../common/modules/forkNoticeCore.js'

/** A stand-in install: its storage outlives `start()`, its timers run when told. */
function install () {
  const w = { seen: false, busy: false, shown: [], timers: [] }
  w.start = () => {
    w.timers = []
    createForkNotice({
      seen: () => w.seen,
      markSeen: () => { w.seen = true },
      busy: () => w.busy,
      show: (words) => w.shown.push(words),
      setTimer: (fn, ms) => { w.timers.push({ fn, ms }) }
    }).start()
    return w
  }
  /** Run the next timer; returns its delay, or null when none waits. */
  w.tick = () => { const t = w.timers.shift(); if (!t) return null; t.fn(); return t.ms }
  return w
}

// 1. A first start: nothing at once, the note after the first wait, marked seen.
{
  const w = install().start()
  assert.equal(w.shown.length, 0, 'nothing is shown while the app is still opening')
  assert.equal(w.tick(), FIRST_MS)
  assert.deepEqual(w.shown, [FORK_NOTICE])
  assert.equal(w.seen, true)
  assert.equal(w.tick(), null, 'and nothing more is scheduled')
  // 2. The next start of the same install: never again by itself.
  w.start()
  assert.equal(w.timers.length, 0)
  assert.equal(w.shown.length, 1)
}

// 3. A question is on screen (the download folder, a link, an extension): the note waits and tries again; it never covers it.
{
  const w = install()
  w.busy = true
  w.start()
  assert.equal(w.tick(), FIRST_MS)
  assert.equal(w.shown.length, 0)
  assert.equal(w.seen, false, 'not marked seen while it has not been shown')
  assert.equal(w.tick(), RETRY_MS)
  assert.equal(w.shown.length, 0)
  w.busy = false
  assert.equal(w.tick(), RETRY_MS)
  assert.equal(w.shown.length, 1)
  assert.equal(w.tick(), null)
}

// 4. A start that stays busy gives up for that start, and the next start tries again.
{
  const w = install()
  w.busy = true
  w.start()
  let ticks = 0
  while (w.tick() != null) ticks++
  assert.equal(ticks, MAX_TRIES, 'the first try and its retries, then nothing more this start')
  assert.equal(w.shown.length, 0)
  assert.equal(w.seen, false)
  w.busy = false
  w.start()
  w.tick()
  assert.equal(w.shown.length, 1)
}

// 5. Seen while it waited (the viewer read it in Settings, another window showed it): not shown.
{
  const w = install().start()
  w.seen = true
  w.tick()
  assert.equal(w.shown.length, 0)
}

// 6. start() twice in one run schedules once.
{
  const w = install()
  const n = createForkNotice({ seen: () => w.seen, markSeen: () => { w.seen = true }, busy: () => false, show: (x) => w.shown.push(x), setTimer: (fn, ms) => { w.timers.push({ fn, ms }) } })
  n.start(); n.start()
  assert.equal(w.timers.length, 1)
}

// 7. The words: a fork, the original author by name, an invitation to support them, and their own support page.
assert.match(FORK_NOTICE.title, /fork/i)
assert.match(FORK_NOTICE.text, /original Shiru by RockinChaos/)
assert.match(FORK_NOTICE.text, /support them/)
assert.match(ORIGINAL_SUPPORT_URL, /^https:\/\/github\.com\/sponsors\/RockinChaos\/?$/)
assert.ok(FORK_NOTICE.support && FORK_NOTICE.close)
assert.equal(FORK_NOTICE.cardTitle, 'About this version')

console.log('fork-notice selftest: ok (7 cases)')
