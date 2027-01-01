// A change made offline that the list site refuses is not counted as sent (audit row A14; owner 2026-11-11: "doing anything as
// final is scary"; ruled 2026-11-12: kept and tried again for 7 days, then dropped with one line naming the show and episode).
// The real queue (common/modules/providers/lib/mutationqueue.js) with a made-up store and a site that refuses: no account, no
// request. Before: the queue took "the send did not throw" for "sent" and removed the change; episodes watched offline never
// reached the list.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/refused-offline-update-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { aniListTook, malTook, malRefused, afterRefusal, droppedNotice, outdatedNotice, REFUSED_KEEP_MS } from '../common/modules/providers/lib/refusedUpdates.js'

const watchdog = setTimeout(() => { console.error('refused-offline-update-selftest: hung'); process.exit(3) }, 60_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/util.js': stub('export const debounce = (fn) => (...args) => fn(...args); export const uniqueStore = (store) => store'),
  '/common/modules/cache.js': stub('const kept = globalThis.__kept; export const caches = { GENERAL: "general" }; export const cache = { getEntry: (_, key) => kept.get(key), setEntry: (_, key, value) => { kept.set(key, value) } }'),
  '/common/modules/settings.js': stub('export const profiles = globalThis.__profiles')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const kept = globalThis.__kept = new Map()
const profiles = globalThis.__profiles = { value: [] }
const { MutationQueue } = await import('../common/modules/providers/lib/mutationqueue.js')
// The queue is kept as a list (the original's "media query queue" fix); one kept as text by the build before is read too.
const saved = () => { const v = kept.get('syncQueueAni'); return typeof v === 'string' ? JSON.parse(v) : (v || []) }
const realNow = Date.now
let clock = realNow()
Date.now = () => clock
const DAY = 24 * 60 * 60_000
let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const makeQueue = () => { const queue = new MutationQueue('syncQueueAni'); queue.RATE_LIMITS.AniList = { perMinute: 100, delayMs: 0 }; return queue }

await ok('a change the site refuses stays in the queue and is sent again; once the site takes it, it leaves', async () => {
  kept.clear()
  const queue = makeQueue()
  // Watched offline: episode 5 of show 21.
  queue.enqueue('entry', 21, { id: 21, episode: 5, status: 'CURRENT' }, null, 4, false)
  assert.equal(saved().length, 1, 'saved for the next start')
  const sent = []
  // The lists load, the change is sent, AniList refuses it (an error answer, nothing thrown).
  await queue.flush(null, async () => {}, async (mutation) => { sent.push(mutation.variables.episode); return false })
  assert.deepEqual(sent, [5])
  assert.equal(queue.hasPending, true, 'not counted as sent')
  assert.equal(saved().length, 1, 'and still saved for the next start')
  assert.equal(saved()[0].refusedSince, clock, 'with the time it was first refused')
  assert.equal(saved()[0].executed, false)
  // The app starts again a day later: the saved change is sent again, refused again; the first time stands.
  const first = clock
  clock += DAY
  const again = makeQueue()
  await again.flush(null, async () => {}, async (mutation) => { sent.push(mutation.variables.episode); return false })
  assert.deepEqual(sent, [5, 5])
  assert.equal(saved()[0].refusedSince, first)
  // This time AniList takes it.
  await again.flush(null, async () => {}, async () => true)
  assert.equal(again.hasPending, false)
  assert.equal(saved().length, 0, 'sent: it leaves the queue')
})

await ok('after 7 days of refusals it is dropped, and the viewer is told once which change', async () => {
  kept.clear()
  const queue = makeQueue()
  queue.enqueue('entry', 21, { id: 21, episode: 5, status: 'CURRENT' }, null, 4, false)
  const dropped = []
  const refuse = async () => false
  const told = (mutation) => { dropped.push([mutation.type, mutation.mediaId, mutation.variables.episode]) }
  await queue.flush(null, async () => {}, refuse, told)
  clock += REFUSED_KEEP_MS - 1
  await queue.flush(null, async () => {}, refuse, told)
  assert.equal(queue.hasPending, true, 'one moment short of 7 days: still kept')
  assert.deepEqual(dropped, [])
  clock += 1
  await queue.flush(null, async () => {}, refuse, told)
  assert.equal(queue.hasPending, false, 'dropped')
  assert.equal(saved().length, 0)
  assert.deepEqual(dropped, [['entry', 21, 5]], 'the viewer is told, once')
  await queue.flush(null, async () => {}, refuse, told)
  assert.equal(dropped.length, 1)
})

await ok('as before: a send that throws keeps the change; one that answers nothing counts as sent; a newer change replaces the queued one', async () => {
  kept.clear()
  const queue = makeQueue()
  queue.enqueue('entry', 21, { id: 21, episode: 5 }, null, 4, false)
  queue.enqueue('delete', 30, { idAni: 30 }, null, null, false)
  await queue.flush(null, async () => {}, async (mutation) => { if (mutation.type === 'entry') throw new Error('offline') })
  assert.deepEqual(saved().map((mutation) => mutation.type), ['entry'], 'the thrown one stays, the other is sent')
  assert.equal('refusedSince' in saved()[0], false, 'a failed send is not a refusal: no 7-day clock')
  // Refused, then the viewer watches one more episode offline: the newer change takes its place.
  await queue.flush(null, async () => {}, async () => false)
  queue.enqueue('entry', 21, { id: 21, episode: 6 }, null, 5, false)
  assert.deepEqual(saved().map((mutation) => mutation.variables.episode), [6])
})

await ok('while sending, the client can replace the queued change with its own "already sent" copy: the refused change is still kept', async () => {
  kept.clear()
  const queue = makeQueue()
  queue.enqueue('entry', 21, { id: 21, episode: 5 }, null, 4, false)
  await queue.flush(null, async () => {}, async (mutation) => {
    // What the AniList client does after a send while its lists are being fetched: queue the answer it got (none) as sent.
    queue.isFetchingList = true
    queue.enqueue('entry', 21, mutation.variables, undefined, 4, true, { isOwn: true })
    queue.isFetchingList = false
    return false
  })
  assert.equal(saved().length, 1, 'the refused change is saved, not lost as "sent"')
  assert.equal(saved()[0].executed, false)
  assert.equal(saved()[0].variables.episode, 5)
})

await ok('what counts as taken: AniList and MyAnimeList answers, and nothing while offline', async () => {
  const savedEntry = { data: { SaveMediaListEntry: { id: 1, progress: 5 } } }
  assert.equal(aniListTook('entry', savedEntry), true)
  assert.equal(aniListTook('entry', { data: null, errors: [{ message: 'Invalid token', status: 400 }] }), false, 'an error answer')
  assert.equal(aniListTook('entry', { data: { SaveMediaListEntry: null } }), false)
  assert.equal(aniListTook('entry', undefined), false)
  assert.equal(aniListTook('entry', savedEntry, { offline: true }), false, 'offline nothing was sent: the client answered with its own copy')
  assert.equal(aniListTook('delete', { data: { DeleteMediaListEntry: { deleted: true } } }), true)
  assert.equal(aniListTook('delete', { data: null, errors: [{ message: 'Not Found.', status: 404 }] }), true, 'already gone is done')
  assert.equal(aniListTook('delete', { data: null, errors: [{ message: 'Too Many Requests.', status: 429 }] }), false)
  assert.equal(aniListTook('favourite', undefined), false, 'no answer: the favourite is kept and sent again')
  assert.equal(aniListTook('favourite', { data: { ToggleFavourite: { anime: { nodes: [] } } } }), true)
  // MyAnimeList: its client's entry() answers like a save and marks a refusal.
  assert.equal(malRefused({ status: 'watching', num_episodes_watched: 5 }), false)
  assert.equal(malRefused({ error: 'forbidden', message: '' }), true)
  assert.equal(malRefused({}), true, "the client's own \"no answer\" (a sign-in that has to be renewed)")
  assert.equal(malRefused(null), true)
  assert.equal(malRefused([]), false, 'the answer to a removal')
  assert.equal(malTook('entry', { data: { SaveMediaListEntry: {} } }), true)
  assert.equal(malTook('entry', { data: { SaveMediaListEntry: {} }, refusedBySite: true }), false)
  assert.equal(malTook('entry', null), false)
  assert.equal(malTook('entry', { data: {} }, { offline: true }), false)
  assert.equal(malTook('delete', []), true)
  assert.equal(malTook('delete', { error: 'not_found' }), true, 'already gone is done')
  assert.equal(malTook('delete', { error: 'forbidden' }), false)
  assert.equal(malTook('delete', {}), false)
})

await ok('the 7-day rule and the line the viewer reads', async () => {
  const t0 = 1_000_000
  assert.deepEqual(afterRefusal({ type: 'entry' }, t0), { drop: false, mutation: { type: 'entry', refusedSince: t0 } })
  assert.equal(afterRefusal({ refusedSince: t0 }, t0 + REFUSED_KEEP_MS - 1).drop, false)
  assert.equal(afterRefusal({ refusedSince: t0 }, t0 + REFUSED_KEEP_MS).drop, true)
  assert.equal(REFUSED_KEEP_MS, 7 * DAY)
  assert.deepEqual(droppedNotice({ site: 'AniList', type: 'entry', show: 'Frieren', episode: 5 }),
    { title: 'Frieren', message: "Episode 5 could not be saved to AniList. Shiro tried for 7 days and stopped. Set it again on the show's page." })
  assert.equal(droppedNotice({ site: 'MyAnimeList', type: 'entry', show: '', episode: 0 }).title, 'A show on your list')
  assert.match(droppedNotice({ site: 'MyAnimeList', type: 'entry', show: 'X', episode: 0 }).message, /^Episode 0 could not be saved to MyAnimeList\./)
  assert.match(droppedNotice({ site: 'AniList', type: 'delete', show: 'X' }).message, /^Removing it from your AniList list did not go through\./)
  assert.match(droppedNotice({ site: 'AniList', type: 'entry', show: 'X' }).message, /^A change you made offline could not be saved to AniList\./)
})

await ok('a queue kept as text by the build before the list form is still read and sent after the update', async () => {
  kept.clear()
  const first = makeQueue()
  first.enqueue('entry', 31, { id: 31, episode: 7, status: 'CURRENT' }, null, 4, false)
  await new Promise((resolve) => setTimeout(resolve, 60))
  const waiting = saved()
  assert.equal(waiting.length, 1)
  kept.set('syncQueueAni', JSON.stringify(waiting))
  const after = makeQueue()
  const sent = []
  await after.flush(null, async () => {}, async (mutation) => { sent.push(mutation.variables.episode) })
  assert.deepEqual(sent, [7], 'the change waiting in the old form is sent')
})

const flushed = async (queue, lists = null) => {
  const sent = []
  await queue.flush(lists, async () => {}, async ({ type, variables }) => { sent.push([type, variables.episode ?? null, variables.token ?? null]); return true })
  return sent
}
/** The account's list as AniList answers it: show 21 at this progress. */
const listAt = (progress) => ({ lists: [{ entries: [{ media: { id: 21, mediaListEntry: { progress } } }] }] })

await ok('a show edited, taken off and put back offline is sent in that order; one taken off last is only taken off', async () => {
  kept.clear()
  let queue = makeQueue()
  queue.enqueue('entry', 21, { id: 21, episode: 5 }, null, 4, false)
  queue.enqueue('delete', 21, { id: 900, idAni: 21 }, null, null, false)
  queue.enqueue('entry', 21, { id: 21, episode: 1 }, null, null, false)
  assert.deepEqual(await flushed(queue, listAt(4)), [['delete', null, null], ['entry', 1, null]], 'it ends up on the list, at episode 1')
  queue = makeQueue()
  queue.enqueue('delete', 21, { id: 900, idAni: 21 }, null, null, false)
  queue.enqueue('entry', 21, { id: 21, episode: 1 }, null, null, false)
  queue.enqueue('delete', 21, { idAni: 21 }, null, null, false)
  assert.equal(saved()[0].variables.id, 900, 'the entry the account has is still named')
  assert.deepEqual(await flushed(queue), [['delete', null, null]])
  // The delete is refused: the entry made after it waits behind it, in this flush and the next.
  queue = makeQueue()
  queue.enqueue('delete', 21, { id: 900, idAni: 21 }, null, null, false)
  queue.enqueue('entry', 21, { id: 21, episode: 1 }, null, null, false)
  const tried = []
  await queue.flush(null, async () => {}, async ({ type }) => { tried.push(type); return false })
  assert.deepEqual(tried, ['delete'])
  assert.deepEqual(saved().map(({ type }) => type), ['delete', 'entry'])
})

await ok('a change for a linked profile goes out with that profile\'s sign-in, and is dropped once the profile is logged out', async () => {
  kept.clear()
  const linked = { token: 'token-b', viewer: { data: { Viewer: { id: 202, avatar: { medium: 'b' } } } } }
  profiles.value = [linked]
  makeQueue().enqueue('entry', 21, { id: 21, episode: 5, token: 'token-b' }, null, null, false)
  assert.equal(JSON.stringify(saved()).includes('token-b'), false)
  const before = saved()
  assert.deepEqual(await flushed(makeQueue()), [['entry', 5, 'token-b']])
  // A MyAnimeList profile that happens to have the same number is another account.
  for (const left of [[], [{ token: 'mal-token', viewer: { data: { Viewer: { id: 202 } } } }]]) {
    kept.set('syncQueueAni', before)
    profiles.value = left
    const queue = makeQueue()
    assert.deepEqual(await flushed(queue), [], 'nothing is sent, least of all with another sign-in')
    assert.equal(queue.hasPending, false)
  }
  profiles.value = []
})

await ok('a show not known to be on the list when it was changed offline does not move the account back', async () => {
  kept.clear()
  const queue = makeQueue()
  queue.enqueue('entry', 21, { id: 21, episode: 3, status: 'CURRENT' }, null, null, false)
  assert.deepEqual(await flushed(queue, listAt(12)), [], 'the account is at 12')
  assert.equal(queue.hasPending, false)
  queue.enqueue('entry', 21, { id: 21, episode: 3, status: 'CURRENT' }, null, null, false)
  assert.deepEqual(await flushed(queue, listAt(2)), [['entry', 3, null]])
})

await ok('a rating and a note made with an episode the account has passed are still sent; a status lost with it is told', async () => {
  kept.clear()
  const at = (progress, status) => ({ lists: [{ entries: [{ media: { id: 21, mediaListEntry: { progress, status } } }] }] })
  const run = async (queue, lists) => {
    const [sent, told] = [[], []]
    await queue.flush(lists, async () => {}, async ({ variables }) => { sent.push(variables); return true }, (mutation, why) => { told.push([mutation.variables.status, why]) })
    return { sent, told }
  }
  // Episode 5 watched offline, then rated with a note. The phone is at 6 by the time this is sent.
  const queue = makeQueue()
  const today = { year: 2027, month: 1, day: 1 }
  queue.enqueue('entry', 21, { id: 21, episode: 5, status: 'CURRENT', startedAt: today, watched: { progress: 5 } }, null, 4, false)
  queue.enqueue('entry', 21, { id: 21, score: 80, notes: 'With Sarah' }, null, 4, false)
  assert.deepEqual([saved()[0].variables.startedAt, saved()[0].variables.guessedDates], [undefined, { startedAt: today }], 'the day playback filled in is only for an entry without one')
  assert.deepEqual(await run(queue, at(6, 'CURRENT')), { sent: [{ id: 21, score: 80, notes: 'With Sarah' }], told: [] })
  assert.equal(queue.hasPending, false)
  // Dropped by hand at episode 5: the episode is out of date, and that the show was dropped is not lost without a word.
  queue.enqueue('entry', 21, { id: 21, episode: 5, status: 'DROPPED' }, null, 4, false)
  assert.deepEqual(await run(queue, at(6, 'CURRENT')), { sent: [], told: [['DROPPED', { outdated: true }]] })
  assert.equal(queue.hasPending, false)
  // Further on than the account, though that moved as well: nothing of it is out of date.
  queue.enqueue('entry', 21, { id: 21, episode: 12, status: 'COMPLETED' }, null, 4, false)
  assert.deepEqual((await run(queue, at(6, 'CURRENT'))).sent, [{ id: 21, episode: 12, status: 'COMPLETED' }])
  // The same on MyAnimeList's list.
  queue.enqueue('entry', 21, { id: 1, idMal: 21, episode: 5, status: 'REPEATING', score: 8 }, null, 4, false)
  assert.deepEqual(await run(queue, [{ node: { id: 21, my_list_status: { num_episodes_watched: 6, status: 'watching', is_rewatching: true } } }]), { sent: [{ id: 1, idMal: 21, score: 8 }], told: [] })
  assert.deepEqual(outdatedNotice({ site: 'AniList', show: 'Frieren', status: 'DROPPED' }),
    { title: 'Frieren', message: "Your change to Dropped was not saved: your AniList list was already further on. If you still want it, set it again on the show's page." })
})

await ok('an older change is not put back over a newer one', async () => {
  kept.clear()
  const queue = makeQueue()
  // Rated 7 while the lists were being read, then 9 when they were not.
  queue.isFetchingList = true
  queue.enqueue('entry', 21, { id: 21, episode: 5, score: 70 }, { progress: 5, score: 7 }, 5)
  queue.isFetchingList = false
  queue.enqueue('entry', 21, { id: 21, episode: 5, score: 90 }, { progress: 5, score: 9 }, 5)
  const applied = []
  await queue.flush(listAt(5), async ({ result }) => { applied.push(result.score) }, async () => true)
  assert.deepEqual(applied, [], 'the 7 is not shown again')
  // A note written offline, then an episode watched online before the queue was sent: both reach the site, with the newer episode.
  queue.enqueue('entry', 21, { id: 21, episode: 5, notes: 'With Sarah' }, null, 5, false)
  queue.enqueue('entry', 21, { id: 21, episode: 6 }, { progress: 6 }, 5)
  const sent = []
  await queue.flush(listAt(6), async () => {}, async ({ variables }) => { sent.push([variables.episode, variables.notes]); return true })
  assert.deepEqual(sent, [[6, 'With Sarah']])
  // Taken off online meanwhile: what waited for it is not sent.
  queue.enqueue('entry', 21, { id: 21, episode: 7 }, null, 6, false)
  queue.enqueue('delete', 21, { idAni: 21 }, null)
  assert.equal(queue.hasPending, false)
})

await ok('a newer change the site took while an older one was being sent is never overwritten by it', async () => {
  const at = (status) => ({ lists: [{ entries: [{ media: { id: 21, mediaListEntry: { status, progress: 3 } } }] }] })
  for (const answer of [async () => false, async () => { throw new Error('no answer') }]) {
    kept.clear()
    const queue = makeQueue()
    // Dropped offline, with a note. While that is sent the viewer sets the show to Watching, and AniList takes it; the older one fails.
    queue.enqueue('entry', 21, { id: 21, status: 'DROPPED', notes: 'Boring' }, null, 3, false)
    await queue.flush(at('CURRENT'), async () => {}, async () => {
      clock += 1000
      queue.enqueue('entry', 21, { id: 21, status: 'CURRENT' }, { status: 'CURRENT', progress: 3 }, 3)
      return answer()
    })
    const sent = []
    await queue.flush(at('CURRENT'), async () => {}, async ({ variables }) => { sent.push([variables.status, variables.notes]); return true })
    assert.deepEqual(sent, [['CURRENT', 'Boring']], 'only the note was still to be saved')
    assert.equal(queue.hasPending, false)
    // With nothing else in it, nothing is left of the older one.
    queue.enqueue('entry', 21, { id: 21, status: 'DROPPED' }, null, 3, false)
    await queue.flush(at('CURRENT'), async () => {}, async () => {
      clock += 1000
      queue.enqueue('entry', 21, { id: 21, status: 'CURRENT' }, { status: 'CURRENT', progress: 3 }, 3)
      return answer()
    })
    assert.equal(queue.hasPending, false)
  }
})

await ok('a save that failed and is put in the queue late does not go over a newer change waiting there', async () => {
  kept.clear()
  const queue = makeQueue()
  const pressed = clock
  clock += 5000
  queue.enqueue('entry', 21, { id: 21, status: 'CURRENT' }, null, 3, false)
  queue.enqueue('entry', 21, { id: 21, status: 'DROPPED', score: 40 }, null, 3, false, { madeAt: pressed })
  assert.deepEqual(saved().map(({ variables }) => [variables.status, variables.score]), [['CURRENT', 40]])
  queue.enqueue('delete', 21, { id: 900, idAni: 21 }, null, null, false, { madeAt: pressed + 1000 })
  assert.deepEqual(saved().map(({ type }) => type), ['delete', 'entry'], 'put back on the list after it was taken off')
})

await ok('an episode whose save failed is put in the queue late: what the viewer did after it stands', async () => {
  const play = { id: 21, status: 'CURRENT', episode: 5, startedAt: { year: 2027, month: 1, day: 1 }, watched: { progress: 5 } }
  const late = (before) => {
    kept.clear()
    const queue = makeQueue()
    const played = clock
    clock += 5000
    before(queue)
    queue.enqueue('entry', 21, play, null, null, false, { madeAt: played })
    return saved().map(({ type, variables }) => [type, variables.episode])
  }
  assert.deepEqual(late((queue) => queue.enqueue('delete', 21, { id: 900, idAni: 21 }, null, null, false)), [['delete', undefined]], 'taken off the list, which waits too')
  assert.deepEqual(late((queue) => queue.enqueue('delete', 21, { id: 900, idAni: 21 }, null)), [], 'taken off the list, and the site took that')
  assert.deepEqual(late((queue) => queue.enqueue('entry', 21, { id: 21, status: 'CURRENT', episode: 3 }, { progress: 3 })).filter(([, episode]) => episode), [], 'the episode set back')
  assert.deepEqual(late((queue) => { queue.enqueue('delete', 21, { id: 900, idAni: 21 }, null, null, false); clock += 1000; queue.enqueue('entry', 21, { id: 21, status: 'PLANNING' }, null, null, false) }), [['delete', undefined], ['entry', undefined]])
  assert.deepEqual(late(() => {}), [['entry', 5]])
  assert.deepEqual(late((queue) => queue.enqueue('delete', 22, { id: 901, idAni: 22 }, null)), [['entry', 5]], 'another show')
})

Date.now = realNow
clearTimeout(watchdog)
console.log(`refused-offline-update-selftest: ${passed} passed`)
process.exit(0)

