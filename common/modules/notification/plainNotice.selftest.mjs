// node --experimental-default-type=module common/modules/notification/plainNotice.selftest.mjs
// The feed notices of upstream's rss.js, said plainly as they are queued.
import assert from 'node:assert/strict'
import { plainNotice, plainNoticeMessage } from './plainNotice.js'
import { toldSoFar, newestNotice } from './told.js'

// Every line rss.js can build (its `message:` template), and what the viewer reads.
const lines = [
  ['Episode 5 (Sub) is out!', 'Episode 5 (Sub) is out.'],
  ['Episode 5 (Dub) is out!', 'Episode 5 (Dub) is out.'],
  ['The wait is over! Episode 12 (Sub) is out, this season is now ready to binge!', 'Episode 12 (Sub) is out. It is the last one of the season.'],
  // A film in several parts: upstream's prefix without its ending.
  ['The wait is over! Episode 3 (Dub) is out!', 'Episode 3 (Dub) is out.'],
  ['The Movie (Sub) is out!', 'The Movie (Sub) is out.'],
  ['Batch (Sub) is now ready to binge!', 'All episodes (Sub) are out.'],
  ['Batch (Dub) is now ready to binge!', 'All episodes (Dub) are out.'],
  ['Season 2 (Sub) is now ready to binge!', 'Season 2 (Sub) is out.']
]
for (const [from, to] of lines) assert.equal(plainNoticeMessage(from), to, from)

// Nothing else is touched: our own notices, other modules' lines, and what is not a string.
for (const other of ['Episode 5 is ready to watch · SubsPlease', 'Episode 5 can be downloaded now', 'Delayed · Episode 5 dub · Saturday, 14 November at 17:30', 'Newly announced.', '', 'is out!']) {
  assert.equal(plainNoticeMessage(other), other, other)
}
assert.equal(plainNoticeMessage(undefined), undefined)
assert.deepEqual(plainNoticeMessage(['a', 'b']), ['a', 'b'])

// The payload: a new object only when the message changed, every other field kept.
const feed = { id: 21, title: 'Show', message: 'Batch (Sub) is now ready to binge!', episode: undefined, dub: false }
assert.deepEqual(plainNotice(feed), { ...feed, message: 'All episodes (Sub) are out.' })
assert.equal(feed.message, 'Batch (Sub) is now ready to binge!', 'the caller\'s object is not changed')
const own = { id: 21, message: 'Episode 5 can be downloaded now' }
assert.equal(plainNotice(own), own)
assert.equal(plainNotice(null), null)

// No advert words are left in any plain line.
for (const [, to] of lines) assert.doesNotMatch(to, /binge|wait is over|!/i, to)

// Which episodes of a feed are told: each once, also one the feed's copy brings after the check that came after it.
{
  const noon = Date.UTC(2027, 0, 1, 12) / 1000
  const row = (id, minute, aired = minute) => ({ id, episode: { aired: 1, airedAt: new Date((noon + aired * 60) * 1000).toISOString(), addedAt: new Date((noon + minute * 60) * 1000).toISOString() } })
  /** A device's checks one after another, as animeschedule.js makes them. `clock`: minutes its clock is off. */
  const device = (stamp, { told = null, clock = 0 } = {}) => (minute, feed) => {
    const now = noon + (minute + clock) * 60
    const so = toldSoFar(told, stamp, now)
    const fresh = feed.filter(so.isNew)
    if (fresh.length || !stamp) { const isFirst = !stamp; told = so.with(feed); stamp = now; if (isFirst) return [] }
    return fresh.map(({ id }) => id)
  }
  const [old, a, b, c] = [row(1, -60), row(2, 0), row(3, 5), row(4, 20)]
  for (const clock of [0, 9, -5]) {
    const check = device(noon - 30 * 60, { clock })
    assert.deepEqual(check(6, [a, old]), [2], 'the stored mark of before still counts')
    assert.deepEqual(check(11, [b, a, old]), [3], 'added before the last check, seen after it')
    assert.deepEqual(check(16, [a, old]), [], 'an older copy of the feed')
    assert.deepEqual(check(21, [b, a, old]), [])
    assert.deepEqual(check(26, [c, b, a, old]), [4])
    assert.deepEqual(check(27, [row(2, 26), c, b]), [], 'the same episode with another time')
  }
  const first = device(0)
  assert.deepEqual(first(6, [a, old]), [], 'the first look tells nothing')
  assert.deepEqual(first(11, [b, a, old]), [3])
  // The update: an older copy right after it, then the newer one, whose episode was told before it.
  const updated = device(noon + 10 * 60)
  assert.deepEqual(updated(12, [row(9, 11), old]), [9])
  assert.deepEqual(updated(15, [b, a, row(9, 11), old]), [], 'told before the update')
  // Another version wrote the mark since.
  const kept = toldSoFar(null, noon, noon + 60).with([a])
  assert.equal(toldSoFar(kept, noon + 600, noon + 900).isNew(b), false)
  // Dated ahead: not now, and not forgotten. After a long time away everything new is told.
  const far = row(7, 60)
  assert.deepEqual(first(20, [far, c, b, a]), [4])
  assert.deepEqual(first(62, [far, c, b, a]), [7])
  assert.deepEqual(first(60 * 24 * 30, [row(8, 60 * 24 * 20), far]), [8])
  assert.deepEqual(first(60 * 24 * 30 + 5, [far, c, b, a]), [], 'an older copy long after')
  // AniList's own notices go by AniList's time, whatever this clock says.
  assert.equal(newestNotice(0, []), 1)
  assert.equal(newestNotice(50, [{ createdAt: 70 }, { createdAt: 60 }]), 70)
  assert.equal(newestNotice(90, [{ createdAt: 70 }]), 90, 'never back')
}

// What is said of a download (the real seasonal/grab/notify.js and Inbox, with an empty store): "ready to watch" takes the place of "was not
// downloaded" or "can be downloaded now" of that episode, in the Inbox and the system, and is told once.
await import('../../../scripts/shiro-node-hooks.mjs')
const { register } = await import('node:module')
const mod = (src) => 'data:text/javascript,' + encodeURIComponent(src)
const stubs = {
  '@/modules/cache.js': mod(`export const caches = { NOTIFICATIONS: 'notifications' }
export const mediaCache = { subscribe: () => () => {} }
export const cache = { getEntry: () => null, setEntry: () => {}, getMedia: () => null, requestMedia: async () => null }`),
  '@/modules/providers/helper.js': mod('export default { hasList: () => true }'),
  '@/modules/providers/anilist/anilist.js': mod('export const anilistClient = { title: () => "Show" }'),
  '../settings.js': mod('export const getSeasonalSettings = () => ({})')
}
register(mod(`const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  return stubs[specifier] && (specifier.startsWith('@/') || context.parentURL?.endsWith('/grab/notify.js')) ? { shortCircuit: true, url: stubs[specifier] } : next(specifier, context)
}`))
const told = []
globalThis.window.common = { notify: ({ message }) => told.push(message) }
// The Inbox gathers what comes within 15 seconds; not waited for here.
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms, ...rest) => realTimeout(fn, Math.min(ms || 0, 5), ...rest)
const settled = () => new Promise((resolve) => realTimeout(resolve, 60))
const { settings } = await import('@/modules/settings.js')
settings.value = { ...settings.value, systemNotify: true }
const { localNotifications } = await import('./manager.js')
const { notifyGrabReady, notifyForeignOnly, notifyCanDownload } = await import('../seasonal/grab/notify.js')
const inbox = () => localNotifications.value.map(({ message }) => message)
const hash = 'a'.repeat(40)
for (const [id, before, ready, opts] of [[1, notifyForeignOnly, { hash }], [2, notifyCanDownload, { hash }], [3, notifyForeignOnly, { reason: 'usenet_downloaded' }], [4, notifyCanDownload, {}, { saved: true }]]) {
  localNotifications.value = []
  told.length = 0
  await before({ anilistId: id, episode: 4 })
  await before({ anilistId: id, episode: 5 })
  await settled()
  const older = inbox().find((message) => message.startsWith('Episode 4'))
  assert.equal(inbox().length, 2)
  await notifyGrabReady({ anilistId: id, episode: 5, ...ready }, opts)
  await settled()
  assert.deepEqual(inbox().sort(), [older, 'Episode 5 is ready to watch'].sort(), 'it takes the place of the older one, and of no other episode\'s')
  assert.equal(told.at(-1), 'Episode 5 is ready to watch', 'the system says it too')
  const times = told.length
  // Found again after a restart or by another way (another release), and the older kind once more: nothing new is said.
  await notifyGrabReady({ anilistId: id, episode: 5, hash: 'b'.repeat(40) })
  await (before === notifyForeignOnly ? notifyCanDownload : notifyForeignOnly)({ anilistId: id, episode: 5 })
  await settled()
  assert.equal(told.length, times, 'told once')
  assert.equal(inbox().length, 2)
}
globalThis.setTimeout = realTimeout

console.log(`plainNotice selftest: ok (${lines.length} feed lines)`)
