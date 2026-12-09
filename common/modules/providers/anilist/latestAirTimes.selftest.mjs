// node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/providers/anilist/latestAirTimes.selftest.mjs
// 7.14: a long-running show with no next date counts every aired episode, not only the 25 dates of AniList's first page.
import assert from 'node:assert/strict'
import { fillLatestAirTimes, withLatestAirTimes, latestAirTimesQuery, cutSchedules, mediasOf, SHOWS_PER_REQUEST } from './latestAirTimes.js'
import { resolveAiredCount } from '../../library/episodeMath.js'

let passed = 0
const t = async (name, fn) => { await fn(); passed++; console.log(`ok ${name}`) }

const WEEK = 7 * 24 * 3600
// Chiikawa as AniList answered on 19 Nov 2026: 500 dates, page 1 holds 333-357; 382 aired on 29 Sep 2026 (1790635200), no next date.
const LAST_AT = 1790635200
const at = (ep) => LAST_AT - (382 - ep) * WEEK
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const chiikawa = () => ({ id: 140842, status: 'RELEASING', episodes: null, nextAiringEpisode: null,
  airingSchedule: { pageInfo: { hasNextPage: true }, nodes: range(333, 357).map(ep => ({ episode: ep, airingAt: at(ep) })) } })
// AniList's answer to the extra ask: the newest 25, newest first.
const newest = (id, last, when) => ({ [`m${id}`]: { airingSchedules: range(last - 24, last).reverse().map(ep => ({ episode: ep, airingAt: when(ep) })) } })

await t('the bug: AniList\'s first page alone makes Chiikawa look 357 episodes aired, so 358-382 read "Not aired"', () => {
  assert.equal(resolveAiredCount(chiikawa()), 357)
})

await t('Chiikawa counts 382 aired once its newest dates are filled in, oldest first', async () => {
  const media = chiikawa()
  const asked = []
  const res = await fillLatestAirTimes({ data: { Media: media } }, async (q) => { asked.push(q); return { data: newest(140842, 382, at) } })
  assert.equal(asked.length, 1)
  assert.match(asked[0], /m140842: Page\(page: 1, perPage: 25\) \{ airingSchedules\(mediaId: 140842, sort: TIME_DESC\)/)
  assert.equal(res.data.Media, media)
  assert.equal(resolveAiredCount(media), 382)
  assert.deepEqual(media.airingSchedule.nodes.map(n => n.episode), range(358, 382))
  assert.equal(media.airingSchedule.pageInfo.hasNextPage, true)
})

await t('a show with a next date, or whose dates fit on one page, or a finished show with known episodes, is not asked about', async () => {
  const withNext = { ...chiikawa(), id: 21, nextAiringEpisode: { episode: 1181, airingAt: Math.floor(Date.now() / 1000) + WEEK } }
  const withJustAired = { ...chiikawa(), id: 22, nextAiringEpisode: { episode: 1181, airingAt: LAST_AT + WEEK } }
  const short = { ...chiikawa(), id: 5, airingSchedule: { pageInfo: { hasNextPage: false }, nodes: [{ episode: 1, airingAt: at(1) }] } }
  const old = { ...chiikawa(), id: 6, airingSchedule: { nodes: [{ episode: 1, airingAt: at(1) }] } }
  const finished = { ...chiikawa(), id: 64, status: 'FINISHED', episodes: 64, airingSchedule: { pageInfo: { hasNextPage: true }, nodes: range(1, 25).map(ep => ({ episode: ep, airingAt: at(ep) })) } }
  let asked = 0
  await fillLatestAirTimes({ data: { Page: { media: [withNext, short, old, finished] } } }, async () => { asked++; return {} })
  assert.equal(asked, 0)
  assert.equal(resolveAiredCount(withNext), 1180)
  assert.equal(resolveAiredCount(withJustAired), 1181)
  assert.equal(resolveAiredCount(finished), 64)
})

await t('duplicate media IDs across custom lists are queried once and all copies updated', async () => {
  const copy1 = chiikawa()
  const copy2 = chiikawa()
  const asked = []
  await fillLatestAirTimes({
    data: { MediaListCollection: { lists: [{ entries: [{ media: copy1 }] }, { entries: [{ media: copy2 }] }] } }
  }, async (q) => { asked.push(q); return { data: newest(140842, 382, at) } })
  assert.equal(asked.length, 1)
  assert.equal(asked[0].match(/mediaId: 140842/g)?.length, 1)
  assert.equal(resolveAiredCount(copy1), 382)
  assert.equal(resolveAiredCount(copy2), 382)
})

await t('a rate-limit or failed batch stops remaining batches instead of hammering AniList', async () => {
  const shows = range(1, 23).map(id => ({ ...chiikawa(), id }))
  let asked = 0
  await fillLatestAirTimes({ data: { Page: { media: shows } } }, async () => {
    asked++
    return { errors: [{ message: 'Too Many Requests.' }], data: null }
  })
  assert.equal(asked, 1)
})

await t('the user\'s lists are filled too, many shows in batches of ' + SHOWS_PER_REQUEST, async () => {
  const shows = range(1, 23).map(id => ({ ...chiikawa(), id }))
  const res = { data: { MediaListCollection: { lists: [{ entries: shows.slice(0, 12).map(media => ({ media })) }, { entries: shows.slice(12).map(media => ({ media })) }] } } }
  assert.equal(mediasOf(res).length, 23)
  assert.equal(cutSchedules(mediasOf(res)).length, 23)
  const sizes = []
  await fillLatestAirTimes(res, async (q) => {
    const ids = [...q.matchAll(/mediaId: (\d+)/g)].map(m => Number(m[1]))
    sizes.push(ids.length)
    return { data: Object.assign({}, ...ids.map(id => newest(id, 382, at))) }
  })
  assert.deepEqual(sizes, [10, 10, 3])
  for (const media of shows) assert.equal(resolveAiredCount(media), 382)
})

await t('a failed or empty extra ask leaves the first page as it was and never throws', async () => {
  const a = chiikawa(); const b = { ...chiikawa(), id: 7 }; const c = { ...chiikawa(), id: 8 }
  await fillLatestAirTimes({ data: { Media: a } }, async () => { throw new TypeError('Failed to fetch') })
  await fillLatestAirTimes({ data: { Media: b } }, async () => ({ errors: [{ message: 'Too Many Requests.' }], data: null }))
  await fillLatestAirTimes({ data: { Media: c } }, async () => ({ data: { m8: { airingSchedules: [] } } }))
  for (const media of [a, b, c]) assert.equal(resolveAiredCount(media), 357)
  assert.equal(await fillLatestAirTimes(null, async () => { throw new Error('never asked') }), null)
})

await t('the query names only numbers', () => {
  assert.equal(latestAirTimesQuery(['12', 3]), 'query { m12: Page(page: 1, perPage: 25) { airingSchedules(mediaId: 12, sort: TIME_DESC) { episode, airingAt } } m3: Page(page: 1, perPage: 25) { airingSchedules(mediaId: 3, sort: TIME_DESC) { episode, airingAt } } }')
})

await t('the client seam asks through the client\'s own request, without its default sort, and reuses its cache on repeat calls', async () => {
  const media1 = chiikawa()
  const media2 = chiikawa()
  const calls = []
  const client = { alRequest: async (q, v) => { calls.push(v); return { data: newest(140842, 382, at) } } }
  await withLatestAirTimes(client, { data: { Page: { media: [media1] } } })
  assert.deepEqual(calls, [{ sort: 'OMIT' }])
  assert.equal(resolveAiredCount(media1), 382)
  await withLatestAirTimes(client, { data: { Page: { media: [media2] } } })
  assert.equal(calls.length, 1, 'second call reused cached latest air times without another AniList request')
  assert.equal(resolveAiredCount(media2), 382)
})

await t('empty airingSchedules: [] does not cache stale page-1 nodes', async () => {
  const m = chiikawa()
  const cache = new Map()
  await fillLatestAirTimes({ data: { Page: { media: [m] } } }, async () => ({ data: { m140842: { airingSchedules: [] } } }), { cache })
  assert.equal(cache.size, 0, 'empty airingSchedules must not store truncated page-1 nodes in cache')
})

console.log(`latestAirTimes selftest: ${passed} passed`)
