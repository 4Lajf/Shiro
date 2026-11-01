// The episode-title service (`episodeTitleSources.js`, the release index's server side) and the app's fail-open client
// (`episodeTitleClient.js`): MyAnimeList's episode titles as proof of the wanted episode, never a search, never a wait.
//   node --experimental-default-type=module common/modules/seasonal/grab/episodeTitleSources.selftest.mjs
import assert from 'node:assert/strict'
import { addSourceEpisodeTitles, mergeEpisodeTitles, resetEpisodeTitleAnswers, sourceEpisodeTitles } from './episodeTitleClient.js'
import { createPacer, fetchEpisodeTitles, handleEpisodeTitlesRequest, parseJikanEpisodes, parseMalEpisodeList, robotsAllows } from './episodeTitleSources.js'

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
const page = (rows, next = false) => ({ pagination: { has_next_page: next }, data: rows })
const noPace = (task) => task()

// 1. Parsers.
assert.deepEqual(parseJikanEpisodes(page([{ mal_id: 1, title: 'The King of Braves is Reborn!', title_romanji: 'Yuusha-Ou Fukkatsu!' }, { mal_id: 2, title: null }])),
  { episodes: { 1: ['The King of Braves is Reborn!', 'Yuusha-Ou Fukkatsu!'] }, hasNext: false })
for (const bad of [null, 'html', { data: 'x' }, {}]) assert.equal(parseJikanEpisodes(bad), null)
const malRow = (n, en, alt) => `<tr><td class="episode-number nowrap" data-raw="${n}">${n}</td><td class="episode-video nowrap"></td>` +
  `<td class="episode-title fs12"><a href="https://myanimelist.net/anime/1/x/episode/${n}" class="fl-l fw-b ">${en}</a>\n<br><span class="di-ib">${alt}</span></td></tr>`
const mal = parseMalEpisodeList(malRow(1, 'Asteroid Blues', 'Asteroid Blues&nbsp;(アステロイド・ブルース)') + malRow(2, 'Stray Dog Strut', 'Nora Inu no Strut&nbsp;(野良犬)') +
  '<a href="https://myanimelist.net/anime/1/x/episode?offset=100">101 - 200</a>', 0)
assert.deepEqual(mal.episodes, { 1: ['Asteroid Blues'], 2: ['Stray Dog Strut', 'Nora Inu no Strut'] })
assert.equal(mal.hasNext, true)
assert.equal(parseMalEpisodeList('<html></html>', 100).hasNext, false)
// A row with a badge before its title link (`Yuru Camp△ Season 2 Specials`: `Filler` beside `Mystery Camp`).
const badged = '<td class="episode-number nowrap" data-raw="1">1</td><td class="episode-video nowrap"></td>' +
  '<td class="episode-title fs12"><span class="fl-r di-ib pr4 icon-episode-type-bg">Filler</span><a href="https://myanimelist.net/anime/49026/x/episode/1" class="fl-l fw-b ">Mystery Camp</a>\n</td>'
assert.deepEqual(parseMalEpisodeList(badged).episodes, { 1: ['Mystery Camp'] })

// 2. robots.txt as MyAnimeList serves it (2026-11-01): the episode pages are open to every agent; a named AI crawler's group and a
// disallowed path are not this agent's.
const malRobots = 'User-agent: *\nDisallow: /admin/\nDisallow: /about\nDisallow: /clubs.php/*\n\nUser-agent: ClaudeBot\nUser-agent: GPTBot\nDisallow: /\n'
assert.equal(robotsAllows(malRobots, '/anime/1382/_/episode'), true)
assert.equal(robotsAllows(malRobots, '/about/terms_of_use'), false)
assert.equal(robotsAllows('User-agent: *\nDisallow: /anime/\nAllow: /anime/1/', '/anime/1/_/episode'), true, 'the longest rule wins')
assert.equal(robotsAllows('User-agent: *\nDisallow: /', '/anime/1/_/episode'), false)
assert.equal(robotsAllows('', '/anime/1/_/episode'), true)

// 3. Sources: the first base that answers, pages followed; a failing base noted and the next asked; 429 waits once.
{
  const calls = []
  const fake = async (url) => {
    calls.push(url)
    if (url.startsWith('https://a.test')) return json({ error: 'down' }, 503)
    if (url.endsWith('?page=2')) return json(page([{ mal_id: 101, title: 'Late Episode Title' }]))
    return json(page([{ mal_id: 1, title: 'First Episode Title' }], true))
  }
  const out = await fetchEpisodeTitles(16033, { fetch: fake, bases: ['https://a.test', 'https://b.test'], pace: noPace })
  assert.equal(out.source, 'https://b.test')
  assert.deepEqual(out.episodes, { 1: ['First Episode Title'], 101: ['Late Episode Title'] })
  assert.match(out.notes[0], /a\.test: http 503/)
  let tries = 0
  const limited = async () => (++tries === 1 ? json({}, 429, { 'Retry-After': '0' }) : json(page([{ mal_id: 1, title: 'After Waiting Title' }])))
  assert.deepEqual((await fetchEpisodeTitles(1, { fetch: limited, bases: ['https://c.test'], pace: noPace })).episodes, { 1: ['After Waiting Title'] })
  const dead = await fetchEpisodeTitles(1, { fetch: async () => { throw new Error('ECONNREFUSED') }, bases: ['https://d.test'], pace: noPace })
  assert.equal(dead.source, null)
  assert.deepEqual(dead.episodes, {})
  assert.equal((await fetchEpisodeTitles('x', { fetch: async () => json({}), pace: noPace })).notes[0], 'bad_mal_id')
}

// 4. The MyAnimeList scraper is off unless asked, and asked, never reads a page robots.txt disallows.
{
  const urls = []
  const fake = async (url) => {
    urls.push(url)
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /anime/')
    return new Response(malRow(1, 'Never Read Title', ''))
  }
  const off = await fetchEpisodeTitles(1, { fetch: async () => { throw new Error('down') }, bases: ['https://e.test'], pace: noPace })
  assert.equal(off.source, null)
  const blocked = await fetchEpisodeTitles(1, { fetch: fake, bases: [], pace: noPace, malScrape: true })
  assert.equal(blocked.source, null)
  assert.ok(blocked.notes.some((note) => /robots\.txt disallows \/anime\/1\/_\/episode/.test(note)))
  assert.ok(!urls.some((url) => url.includes('/_/episode')), 'the disallowed page is never fetched')
  const open = async (url) => url.endsWith('/robots.txt') ? new Response(malRobots) : new Response(malRow(1, 'Scraped Episode Title', 'Scraped&nbsp;(x)'))
  const scraped = await fetchEpisodeTitles(1, { fetch: open, bases: [], pace: noPace, malScrape: true })
  assert.equal(scraped.source, 'https://myanimelist.net')
  assert.deepEqual(scraped.episodes, { 1: ['Scraped Episode Title', 'Scraped'] })
}

// 5. The pacer keeps its gap between requests.
{
  const pace = createPacer(40)
  const at = []
  await Promise.all([1, 2, 3].map(() => pace(async () => at.push(Date.now()))))
  assert.ok(at[1] - at[0] >= 35 && at[2] - at[1] >= 35, JSON.stringify(at))
}

// 6. The Worker route answers JSON, refuses a bad request, and serves the sources' answer.
{
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => json(page([{ mal_id: 1, title: 'Worker Episode Title' }]))
  try {
    const res = await handleEpisodeTitlesRequest(new Request('https://index.test/episode-titles?mal=1382'), { EPISODE_TITLE_BASES: 'https://f.test' })
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.deepEqual(body.episodes, { 1: ['Worker Episode Title'] })
    assert.equal(body.source, 'https://f.test')
    assert.equal((await handleEpisodeTitlesRequest(new Request('https://index.test/episode-titles?mal=abc'))).status, 400)
  } finally {
    globalThis.fetch = realFetch
  }
}

// 7. The client: service up, down, slow, malformed; never throws, never waits past its timeout.
const target = () => ({
  idMal: 1382,
  nextEpisode: 1,
  title: 'Yuusha-Ou GaoGaiGar FINAL',
  english: 'The King of Braves GaoGaiGar Final',
  titles: ['Yuusha-Ou GaoGaiGar FINAL'],
  rawSearchTitles: ['Yuusha-Ou GaoGaiGar FINAL'],
  relatedTitles: [{ titles: ['Yuusha-Ou GaoGaiGar'] }],
  episodeTitles: { own: ['ova'], other: ['episodetwotitleishere'], parts: [] }
})
{
  resetEpisodeTitleAnswers()
  const up = target()
  const added = await addSourceEpisodeTitles(up, { baseUrl: 'https://index.test/episode-titles', fetch: async () => json({ episodes: { 1: ['The King of Braves is Reborn!'] } }) })
  assert.deepEqual(added, ['thekingofbravesisreborn'])
  assert.deepEqual(up.episodeTitles.own, ['ova', 'thekingofbravesisreborn'])

  resetEpisodeTitleAnswers()
  const down = target()
  assert.deepEqual(await addSourceEpisodeTitles(down, { baseUrl: 'https://index.test/x', fetch: async () => { throw new Error('ECONNREFUSED') } }), [])
  assert.deepEqual(down.episodeTitles.own, ['ova'])
  assert.equal(down.episodeTitleSourceNote, 'ECONNREFUSED')

  resetEpisodeTitleAnswers()
  const slow = target()
  const t0 = Date.now()
  assert.deepEqual(await addSourceEpisodeTitles(slow, { baseUrl: 'https://index.test/y', timeoutMs: 50, fetch: () => new Promise(() => {}) }), [])
  assert.ok(Date.now() - t0 < 1000, 'the timeout bounds the wait')
  assert.equal(slow.episodeTitleSourceNote, 'timeout')

  for (const body of [{ episodes: ['x'] }, { episodes: null }, { nope: 1 }, 'not json']) {
    resetEpisodeTitleAnswers()
    const bad = target()
    const respond = async () => typeof body === 'string' ? new Response(body) : json(body)
    assert.deepEqual(await addSourceEpisodeTitles(bad, { baseUrl: 'https://index.test/z', fetch: respond }), [], JSON.stringify(body))
    assert.deepEqual(bad.episodeTitles.own, ['ova'])
  }
  resetEpisodeTitleAnswers()
  const weird = target()
  await addSourceEpisodeTitles(weird, { baseUrl: 'https://index.test/w', fetch: async () => json({ episodes: { 1: [42, null, 'Valid Second Title Here'], x: ['Bad Key Title'] } }) })
  assert.deepEqual(weird.episodeTitles.own, ['ova', 'validsecondtitlehere'])

  const off = target()
  assert.deepEqual(await sourceEpisodeTitles(1382, { baseUrl: '' }), { episodes: null, note: 'off' })
  assert.deepEqual(await addSourceEpisodeTitles(off, {}), [])
  assert.equal(off.episodeTitleSourceNote, undefined, 'a service turned off is no failure')
}

// 8. The guards: no placeholder, no short or one-word title, no other episode's title, no work's own title.
{
  const t = target()
  const added = mergeEpisodeTitles(t, [
    'Episode 1', 'Special', 'Reborn', 'OVA',
    'Episode Two Title Is Here', 'Two Title Is',
    'Yuusha-Ou GaoGaiGar', 'Yuusha-Ou GaoGaiGar FINAL Recap',
    'A Proper Episode Title'
  ])
  assert.deepEqual(added, ['aproperepisodetitle'])
  const blank = { titles: ['Show'], nextEpisode: 1 }
  assert.deepEqual(mergeEpisodeTitles(blank, ['Proper Episode Title']), ['properepisodetitle'])
  assert.deepEqual(blank.episodeTitles, { other: [], parts: [], own: ['properepisodetitle'] })
}

console.log('episodeTitleSources selftest ok')
