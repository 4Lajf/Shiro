import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMalEpisodePage, malAiredDate, malPageThenJikan, isEpisodePage, heldWhileBlocked } from './malEpisodePage.js'

const here = dirname(fileURLToPath(import.meta.url))

// MyAnimeList's own episode page, in Jikan's shape (fixture trimmed from myanimelist.net/anime/20/_/episode, 2026-11-04).
const page = readFileSync(join(here, 'fixtures', 'mal-episode-page-naruto.html'), 'utf8')
const parsed = parseMalEpisodePage(page, 1)
assert.deepEqual(parsed.pagination, { last_visible_page: 3, has_next_page: true })
assert.deepEqual(parsed.data.map((e) => e.mal_id), [1, 2, 26, 97])
assert.deepEqual(parsed.data[0], {
  mal_id: 1, title: 'Enter: Naruto Uzumaki!', title_romanji: 'Sanjou! Uzumaki Naruto', title_japanese: '参上！うずまきナルト',
  aired: '2002-10-03T00:00:00+00:00', filler: false, recap: false
})
assert.deepEqual(parsed.data.map((e) => [e.mal_id, e.filler, e.recap]), [[1, false, false], [2, false, false], [26, false, true], [97, true, false]])
assert.equal(parsed.data[3].title, 'Kidnapped! Naruto\'s Hot Spring Adventure!', 'entities decoded')
assert.equal(parseMalEpisodePage(page, 3).pagination.has_next_page, false, 'the last page')
assert.equal(parseMalEpisodePage('<html>Please log in</html>'), null, 'no episode list: null, never an empty page')
assert.equal(parseMalEpisodePage(null), null)
assert.equal(malAiredDate('Oct 3, 2002'), '2002-10-03T00:00:00+00:00')
assert.equal(malAiredDate('Sep 30, 2026'), '2026-09-30T00:00:00+00:00')
assert.equal(malAiredDate('N/A'), null)
assert.equal(malAiredDate('Feb 30, 2020'), null)
assert.ok(isEpisodePage(parsed))
assert.ok(!isEpisodePage({ status: 504, type: 'BadResponseException' }), 'a Jikan error body is no page')

// MyAnimeList's own page first; Jikan only when it has no page.
const jikanPage = { pagination: { last_visible_page: 1, has_next_page: false }, data: [{ mal_id: 1, filler: false, recap: false }] }
function harness (directAnswer = parsed) {
  const calls = { direct: 0, jikan: 0, saved: [] }
  return {
    calls,
    jikan: (answer = jikanPage) => () => { calls.jikan++; return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer) },
    deps: {
      direct: async () => { calls.direct++; if (directAnswer instanceof Error) throw directAnswer; return directAnswer },
      save: async (json) => { calls.saved.push(json) }
    }
  }
}
{
  const h = harness()
  assert.equal(await malPageThenJikan({ id: 20, page: 1 }, h.jikan(), h.deps), parsed, 'the page answers: the page')
  assert.equal(h.calls.jikan, 0, 'Jikan is not asked when the page answers')
  assert.deepEqual(h.calls.saved, [parsed], 'saved once in the cache entry')
}
{
  // A login wall or an error page reads as null; a failed read as an error: Jikan either way, and nothing saved here (its request caches).
  for (const answer of [null, new Error('net'), { status: 403 }]) {
    const h = harness(answer)
    assert.equal(await malPageThenJikan({ id: 20, page: 1 }, h.jikan(), h.deps), jikanPage)
    assert.equal(h.calls.jikan, 1)
    assert.equal(h.calls.saved.length, 0)
  }
}
{
  const h = harness(null)
  await assert.rejects(malPageThenJikan({ id: 20, page: 1 }, h.jikan(new Error('ETIMEDOUT')), h.deps), /ETIMEDOUT/, 'neither: the failure of Jikan')
  const body = { status: 404 }
  assert.equal(await malPageThenJikan({ id: 20, page: 1 }, harness(null).jikan(body), harness(null).deps), body, 'neither: the answer of Jikan')
}
{
  // A save that fails costs the cache entry, not the answer.
  const h = harness()
  assert.equal(await malPageThenJikan({ id: 20, page: 1 }, h.jikan(), { ...h.deps, save: async () => { throw new Error('full') } }), parsed)
}
{
  // The show record is only on Jikan.
  const h = harness()
  const record = { data: { mal_id: 20 } }
  assert.equal(await malPageThenJikan({ id: 20, page: 1, root: true }, h.jikan(record), h.deps), record)
  assert.equal(h.calls.direct, 0)
}
{
  // No Electron to read the page: straight to Jikan.
  const h = harness()
  assert.equal(await malPageThenJikan({ id: 20, page: 1 }, h.jikan(), { ...h.deps, direct: null }), jikanPage)
  assert.equal(h.calls.direct, 0)
}
{
  // MyAnimeList refuses this address: the reads stop until the hold ends, then start again.
  let clock = 1000
  const asked = []
  let queued = 0
  let answer = { blockedUntil: 5000 }
  const read = heldWhileBlocked(async (id, page) => { asked.push(`${id}:${page}`); return answer }, (job) => { queued++; return job() }, () => clock)
  assert.equal(await read(20, 1), null, 'a refusal reads as no page, so Jikan is asked')
  assert.equal(await read(20, 2), null)
  assert.equal(await read(21, 1), null)
  assert.deepEqual(asked, ['20:1'], 'nothing is asked during the hold')
  assert.equal(queued, 1, 'and nothing waits in the queue')
  clock = 5000
  answer = parsed
  assert.equal(await read(20, 2), parsed, 'asked again once the hold has passed')
  assert.deepEqual(asked, ['20:1', '20:2'])
}
{
  // Reads already waiting in the queue when the refusal arrives are not sent.
  let clock = 0
  const asked = []
  const jobs = []
  const read = heldWhileBlocked(async (id) => { asked.push(id); return { blockedUntil: 9000 } }, (job) => new Promise((resolve) => jobs.push(() => resolve(job()))), () => clock)
  const first = read(1, 1)
  const second = read(2, 1)
  jobs[0]()
  assert.equal(await first, null)
  jobs[1]()
  assert.equal(await second, null)
  assert.deepEqual(asked, [1])
}

console.log('malEpisodePage.selftest: ok')
