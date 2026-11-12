// The poster's release history ("later than usual"): which requests are made for a given server file and list of shows
// (common/modules/seasonal/lateSubsCore.js). One file for all airing shows, at most every 30 minutes, kept across app starts; a
// show the file does not hold keeps its own episode files; a server without the file is read the old way.
// Run: node --experimental-default-type=module scripts/late-subs-selftest.mjs
import assert from 'node:assert/strict'
import { createLateSubs, episodesToRead, readFileBody, fileAnswersFor, REFRESH, RETRY, KEEP_SHOWS } from '../common/modules/seasonal/lateSubsCore.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

const MIN = 60 * 1000
const DAY = 24 * 60 * MIN
const T0 = Date.parse('2026-11-11T12:00:00Z')
const BASE = 'https://server.example'
/** An airing show with `n` weekly episodes, the newest aired an hour before T0. */
const show = (id, n = 7, extra = {}) => ({ id, status: 'RELEASING', airingSchedule: { nodes: Array.from({ length: n }, (_, i) => ({ episode: i + 1, airingAt: (T0 - 60 * MIN - (n - 1 - i) * 7 * DAY) / 1000 })) }, ...extra })
const arr = (tag) => ({ at: `at-${tag}`, first: `first-${tag}`, byGroup: { SubsPlease: `sp-${tag}` } })
const fileOf = (shows) => ({ at: '2026-11-11T11:50:00.000Z', shows })
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

/**
 * A stand-in app: a server (`file`: the body, 404, a status, or 'down'; `episodes`: "id/ep" -> arrivals), a storage that outlives
 * `start()`, a clock, and what was asked and published.
 */
function world ({ file = 404, episodes = {} } = {}) {
  const w = { file, episodes, base: BASE, at: T0, asked: [], stored: {}, published: null, publishes: 0 }
  w.start = () => {
    w.published = null
    w.late = createLateSubs({
      base: () => w.base,
      now: () => w.at,
      fetchFile: async (base) => {
        w.asked.push('file')
        assert.equal(base, w.base)
        if (w.file === 'down') throw new Error('down')
        if (typeof w.file === 'number') return reply(w.file, {})
        return reply(200, w.file)
      },
      fetchEpisode: async (_base, id, episode) => {
        w.asked.push(`${id}/${episode}`)
        const a = w.episodes[`${id}/${episode}`]
        return a ? reply(200, { answer: { arrivals: a } }) : reply(404, {})
      },
      load: (name) => (w.stored[name] === undefined ? undefined : structuredClone(w.stored[name])),
      save: (name, value) => { w.stored[name] = structuredClone(value) },
      publish: (byMedia) => { w.published = byMedia; w.publishes++ }
    })
    return w
  }
  w.ask = async (...medias) => { for (const m of medias) w.late.request(m); await w.late.settled() }
  w.took = () => w.asked.splice(0)
  return w.start()
}
const arrivalsOf = (w, id) => w.published?.[id]?.map((e) => e.arrivals?.at ?? null) ?? null

await ok('the file holds the show: one request for everything, no episode file is read', async () => {
  const w = world({ file: fileOf({ 1: { 5: arr('1-5'), 6: arr('1-6'), 7: arr('1-7') }, 2: { 7: arr('2-7') } }) })
  await w.ask(show(1), show(2), show(1))
  assert.deepEqual(w.took(), ['file'])
  assert.deepEqual(arrivalsOf(w, 1), [null, null, null, null, 'at-1-5', 'at-1-6', 'at-1-7'], 'an episode the file does not hold has no arrivals')
  assert.deepEqual(arrivalsOf(w, 2), [null, null, null, null, null, null, 'at-2-7'])
  assert.deepEqual(w.published[1][6], { episode: 7, airedAt: T0 - 60 * MIN, arrivals: arr('1-7') }, 'the arrivals object is passed on unchanged, beside the AniList air time')
})

await ok('at most once per 30 minutes: more posters, more shows and time under 30 minutes ask nothing', async () => {
  const w = world({ file: fileOf({ 1: { 7: arr('a') }, 2: { 7: arr('b') } }) })
  await w.ask(show(1))
  w.took()
  w.at += 29 * MIN
  await w.ask(show(1), show(2))
  assert.deepEqual(w.took(), [])
  assert.deepEqual(arrivalsOf(w, 2)?.at(-1), 'at-b', 'a show asked for later is served from the file already read')
  w.at += 1 * MIN
  w.file = fileOf({ 1: { 7: arr('a2') }, 2: { 7: arr('b') } })
  await w.ask(show(1))
  assert.deepEqual(w.took(), ['file'])
  assert.equal(arrivalsOf(w, 1).at(-1), 'at-a2', 'the newer file is shown')
})

await ok('the time it was last asked for is kept across app starts, with what it held: a restart asks nothing', async () => {
  const w = world({ file: fileOf({ 1: { 7: arr('a') } }) })
  await w.ask(show(1))
  w.took()
  w.at += 10 * MIN
  w.start()
  await w.ask(show(1))
  assert.deepEqual(w.took(), [], 'no request after a restart inside the 30 minutes')
  assert.equal(arrivalsOf(w, 1).at(-1), 'at-a', 'and the banner has its history at once')
  w.at += 20 * MIN
  w.start()
  await w.ask(show(1))
  assert.deepEqual(w.took(), ['file'], '30 minutes after it was asked for: read again')
})

await ok('a releasing show the file does not hold keeps the reading of its own episode files, once per 30 minutes, kept across starts', async () => {
  const w = world({ file: fileOf({ 1: { 7: arr('a') } }), episodes: { '9/5': arr('9-5'), '9/6': arr('9-6'), '9/7': arr('9-7') } })
  await w.ask(show(1), show(9))
  assert.deepEqual(w.took(), ['file', '9/6', '9/5', '9/4', '9/7'], 'back from the episode before the newest to the first with no file, then the newest')
  assert.deepEqual(arrivalsOf(w, 9), [null, null, null, null, 'at-9-5', 'at-9-6', 'at-9-7'])
  w.at += 10 * MIN
  w.start()
  await w.ask(show(9))
  assert.deepEqual(w.took(), [], 'not read again after a restart inside the 30 minutes')
  assert.equal(arrivalsOf(w, 9).at(-1), 'at-9-7')
  w.at += 20 * MIN
  await w.ask(show(9))
  assert.deepEqual(w.took(), ['file', '9/6', '9/5', '9/4', '9/7'])
})

await ok("an older episode's 404 no longer stops the show's newest", async () => {
  const w = world({ file: fileOf({}), episodes: { '9/7': arr('9-7') } })
  await w.ask(show(9))
  assert.deepEqual(w.took(), ['file', '9/6', '9/7'])
  assert.deepEqual(arrivalsOf(w, 9), [null, null, null, null, null, null, 'at-9-7'])
})

await ok("a server without the file (404) is read as before: every show's own episode files; the file is looked for again after 30 minutes", async () => {
  const w = world({ file: 404, episodes: { '1/6': arr('1-6'), '1/7': arr('1-7'), '2/7': arr('2-7') } })
  await w.ask(show(1), show(2))
  assert.deepEqual(w.took().sort(), ['1/5', '1/6', '1/7', '2/6', '2/7', 'file'])
  assert.equal(arrivalsOf(w, 1).at(-1), 'at-1-7')
  w.at += 5 * MIN
  w.start()
  await w.ask(show(1), show(2))
  assert.deepEqual(w.took(), [], '"not there" is kept across a restart too')
  w.at += 25 * MIN
  w.file = fileOf({ 1: { 7: arr('new') }, 2: { 7: arr('2n') } })
  await w.ask(show(1), show(2))
  assert.deepEqual(w.took(), ['file'], 'the file is there now: no episode files any more')
  assert.equal(arrivalsOf(w, 1).at(-1), 'at-new')
})

await ok('the file cannot be read (server down or busy): no episode files are asked for instead, it is tried again after 5 minutes, and what was read before stays', async () => {
  for (const failure of ['down', 503, 500]) {
    const w = world({ file: fileOf({ 1: { 7: arr('a') } }) })
    await w.ask(show(1))
    w.took()
    w.at += REFRESH
    w.file = failure
    await w.ask(show(1), show(9))
    assert.deepEqual(w.took(), ['file'], `${failure}: the file only`)
    assert.equal(arrivalsOf(w, 1).at(-1), 'at-a', 'the earlier file is still shown')
    w.at += RETRY - 1
    await w.ask(show(1))
    assert.deepEqual(w.took(), [])
    w.at += 1
    w.file = fileOf({ 1: { 7: arr('b') } })
    await w.ask(show(1))
    assert.deepEqual(w.took(), ['file', '9/6', '9/7'], 'the file is back: the show it does not hold is read from its own files now')
    assert.equal(arrivalsOf(w, 1).at(-1), 'at-b')
  }
  // Never read yet and down: nothing is shown and nothing else is asked.
  const w = world({ file: 'down' })
  await w.ask(show(1))
  assert.deepEqual(w.took(), ['file'])
  assert.equal(w.published, null)
  // A failed reading is not kept as "asked": a restart tries at once.
  w.start()
  w.file = fileOf({ 1: { 7: arr('a') } })
  await w.ask(show(1))
  assert.deepEqual(w.took(), ['file'])
})

await ok('a body of another shape counts as unreadable, not as an empty file', async () => {
  for (const body of [null, [], 'x', { at: 'x' }, { shows: [] }, { shows: 'x' }]) assert.equal(readFileBody(body), null, JSON.stringify(body))
  assert.deepEqual(readFileBody({ at: 't', shows: { 1: {} }, more: 1 }), { at: 't', shows: { 1: {} } })
  const w = world({ file: { shows: [] }, episodes: { '1/7': arr('x') } })
  await w.ask(show(1))
  assert.deepEqual(w.took(), ['file'], 'no episode files are read on the strength of a broken file')
})

await ok('nothing is asked for a show that is not airing, has under two aired episodes, or while no server is connected', async () => {
  const w = world({ file: fileOf({}) })
  await w.ask(show(1, 7, { status: 'FINISHED' }), show(2, 1), { id: 3, status: 'RELEASING' }, null)
  assert.deepEqual(w.took(), ['file'], 'the one-episode airing show asks for the file (it is airing) and nothing else')
  const none = world({ file: fileOf({}) })
  none.base = ''
  await none.ask(show(1))
  assert.deepEqual(none.took(), [])
  // Not releasing by status but with a next episode announced: airing.
  const next = world({ file: fileOf({ 4: { 7: arr('n') } }) })
  await next.ask(show(4, 7, { status: 'NOT_YET_RELEASED', nextAiringEpisode: { episode: 8 } }))
  assert.equal(arrivalsOf(next, 4).at(-1), 'at-n')
})

await ok('two aired episodes are enough to read; one is not (from the file, and from its own episode files)', async () => {
  const w = world({ file: fileOf({ 1: { 2: arr('1-2') }, 2: { 1: arr('2-1') } }) })
  await w.ask(show(1, 2), show(2, 1))
  assert.deepEqual(arrivalsOf(w, 1), [null, 'at-1-2'])
  assert.equal(arrivalsOf(w, 2), null, 'one aired episode: nothing to compare, nothing shown')
  const old = world({ file: 404, episodes: { '1/1': arr('a'), '1/2': arr('b'), '2/1': arr('c') } })
  await old.ask(show(1, 2), show(2, 1))
  assert.deepEqual(old.took().sort(), ['1/1', '1/2', 'file'], 'no episode file is read for the show with one aired episode')
  assert.deepEqual(arrivalsOf(old, 1), ['at-a', 'at-b'])
})

await ok('the newest 7 aired episodes are the ones looked at; an episode not aired yet is not', () => {
  const m = show(1, 12)
  m.airingSchedule.nodes.push({ episode: 13, airingAt: (T0 + 6 * DAY) / 1000 })
  assert.deepEqual(episodesToRead(m, T0).map((e) => e.episode), [6, 7, 8, 9, 10, 11, 12])
})

await ok('another server: what was kept for the first is not used', async () => {
  const w = world({ file: fileOf({ 1: { 7: arr('a') } }) })
  await w.ask(show(1))
  w.took()
  w.base = 'https://other.example'
  w.file = fileOf({ 1: { 7: arr('other') } })
  await w.ask(show(1))
  assert.deepEqual(w.took(), ['file'])
  assert.equal(arrivalsOf(w, 1).at(-1), 'at-other')
})

await ok('four shows are read at a time, and the kept per-show readings are bounded', async () => {
  let open = 0
  let most = 0
  const stored = {}
  const late = createLateSubs({
    base: () => BASE,
    now: () => T0,
    fetchFile: async () => reply(404, {}),
    fetchEpisode: async () => { open++; most = Math.max(most, open); await new Promise((resolve) => setTimeout(resolve, 1)); open--; return reply(404, {}) },
    load: () => undefined,
    save: (name, value) => { stored[name] = value },
    publish: () => {}
  })
  for (let id = 1; id <= KEEP_SHOWS + 20; id++) late.request(show(id, 3))
  for (let i = 0; i < 400 && Object.keys(stored.airingArrivalsShows?.shows || {}).length < KEEP_SHOWS; i++) await new Promise((resolve) => setTimeout(resolve, 5))
  await late.settled()
  assert.equal(most, 4)
  assert.ok(Object.keys(stored.airingArrivalsShows.shows).length <= KEEP_SHOWS)
})

await ok('a poster is told only when its history changed', async () => {
  const w = world({ file: fileOf({ 1: { 7: arr('a') } }) })
  await w.ask(show(1))
  const n = w.publishes
  await w.ask(show(1), show(1))
  assert.equal(w.publishes, n)
})

// 2026-11-12, the live file: ONE PIECE (AniList 21) was listed under ['1179'..'1184', '99999'] while the episodes that had aired
// were 1141-1147. Being "in the file" stopped its own reads, and none of its episodes was found.
await ok('a show the file lists with none of the wanted episodes is read as one the file does not hold', async () => {
  const onePiece = (() => { const m = show(21, 1147); m.airingSchedule.nodes = m.airingSchedule.nodes.slice(-9); return m })()
  assert.deepEqual(episodesToRead(onePiece, T0).map((e) => e.episode), [1141, 1142, 1143, 1144, 1145, 1146, 1147])
  const wrong = { 1179: arr('x'), 1180: arr('x'), 1181: arr('x'), 1182: arr('x'), 1183: arr('x'), 1184: arr('x'), 99999: arr('x') }
  const w = world({ file: fileOf({ 21: wrong, 2: { 7: arr('2-7') } }), episodes: Object.fromEntries([1141, 1142, 1143, 1144, 1145, 1146, 1147].map((n) => [`21/${n}`, arr(`21-${n}`)])) })
  await w.ask(onePiece, show(2))
  const asked = w.took()
  assert.equal(asked.filter((a) => a === 'file').length, 1)
  assert.deepEqual(asked.filter((a) => a.startsWith('21/')).sort(), ['21/1141', '21/1142', '21/1143', '21/1144', '21/1145', '21/1146', '21/1147'], 'its own episode files are read, the seven wanted')
  assert.ok(!asked.some((a) => a.startsWith('2/')), 'a show the file answers for is still not read on its own')
  assert.deepEqual(arrivalsOf(w, 21), [1141, 1142, 1143, 1144, 1145, 1146, 1147].map((n) => `at-21-${n}`), 'and what they hold is shown, nothing of the wrong entry')
  assert.deepEqual(arrivalsOf(w, 2).slice(-1), ['at-2-7'])
  // Within the half hour nothing more is asked, as for any show read on its own.
  w.at += 10 * MIN
  await w.ask(onePiece)
  assert.deepEqual(w.took(), [])
  // Once the server lists the right episodes, the file answers and the show's own reads stop.
  w.at += REFRESH
  w.file = fileOf({ 21: { 1146: arr('f-1146'), 1147: arr('f-1147') }, 2: { 7: arr('2-7') } })
  await w.ask(onePiece)
  assert.deepEqual(w.took(), ['file'])
  assert.deepEqual(arrivalsOf(w, 21).slice(-2), ['at-f-1146', 'at-f-1147'])
})

await ok('fileAnswersFor: one wanted episode is enough; none, an empty entry or no entry is not', async () => {
  const eps = [{ episode: 5 }, { episode: 6 }, { episode: 7 }]
  assert.equal(fileAnswersFor({ 7: arr('a') }, eps), true)
  assert.equal(fileAnswersFor({ 5: null }, eps), true, 'an episode the file lists with nothing yet is still an answer')
  assert.equal(fileAnswersFor({ 1179: arr('a'), 99999: arr('a') }, eps), false)
  assert.equal(fileAnswersFor({}, eps), false)
  for (const none of [null, undefined, 'x', 7]) assert.equal(fileAnswersFor(none, eps), false)
  assert.equal(fileAnswersFor({ 7: arr('a') }, []), false)
})

console.log(`late-subs-selftest: ${passed} passed`)
