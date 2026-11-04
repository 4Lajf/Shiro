import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMalEpisodePage, malAiredDate, withMalDirectFallback, isEpisodePage } from './malEpisodePage.js'

const here = dirname(fileURLToPath(import.meta.url))
const commonDir = join(here, '..', '..')
const root = join(commonDir, '..')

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

// Jikan first; MyAnimeList's own page when Jikan fails, answers without a page, or is late.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const jikanPage = { pagination: { last_visible_page: 1, has_next_page: false }, data: [{ mal_id: 1, filler: false, recap: false }] }
function harness (directAnswer = parsed, directMs = 5) {
  const calls = { direct: 0, saved: [] }
  return {
    calls,
    deps: {
      graceMs: 40,
      direct: async () => { calls.direct++; await sleep(directMs); return directAnswer },
      save: async (json) => { calls.saved.push(json) }
    }
  }
}
{
  const h = harness()
  assert.equal(await withMalDirectFallback({ id: 20, page: 1 }, Promise.resolve(jikanPage), h.deps), jikanPage, 'Jikan answers: Jikan')
  assert.equal(h.calls.direct, 0, 'MyAnimeList is not read when Jikan answers in time')
}
{
  const h = harness()
  assert.equal(await withMalDirectFallback({ id: 20, page: 1 }, Promise.reject(new Error('ETIMEDOUT')), h.deps), parsed, 'Jikan fails: MyAnimeList')
  assert.deepEqual(h.calls.saved, [parsed], 'saved once in the cache entry')
}
{
  const h = harness()
  assert.equal(await withMalDirectFallback({ id: 20, page: 1 }, Promise.resolve({ status: 504, error: 'Jikan failed to connect' }), h.deps), parsed, 'Jikan error body: MyAnimeList')
}
{
  // Jikan late (a 20 s TCP timeout): MyAnimeList's page well inside the surfaces' 3 s; Jikan's later error body is written over.
  const h = harness()
  let jikanFail
  const jikan = new Promise((resolve, reject) => { jikanFail = reject })
  const t0 = Date.now()
  assert.equal(await withMalDirectFallback({ id: 20, page: 1 }, jikan, h.deps), parsed)
  assert.ok(Date.now() - t0 < 1000, 'answered after the grace, not after Jikan')
  jikanFail(new Error('ETIMEDOUT'))
  await sleep(10)
  assert.equal(h.calls.saved.length, 2, 'saved again once late Jikan settles without a page')
}
{
  const h = harness(null)
  let jikanAnswer
  const jikan = new Promise((resolve) => { jikanAnswer = resolve })
  setTimeout(() => jikanAnswer(jikanPage), 80)
  assert.equal(await withMalDirectFallback({ id: 20, page: 1 }, jikan, h.deps), jikanPage, 'MyAnimeList has none, late Jikan does')
  assert.equal(h.calls.saved.length, 0)
}
{
  const h = harness(null)
  await assert.rejects(withMalDirectFallback({ id: 20, page: 1 }, Promise.reject(new Error('ETIMEDOUT')), h.deps), /ETIMEDOUT/, 'neither: Jikan\'s own failure, as before')
  const body = { status: 404 }
  assert.equal(await withMalDirectFallback({ id: 20, page: 1 }, Promise.resolve(body), h.deps), body, 'neither: Jikan\'s own answer, as before')
}
{
  const h = harness()
  const record = { data: { mal_id: 20 } }
  assert.equal(await withMalDirectFallback({ id: 20, page: 1, root: true }, Promise.resolve(record), h.deps), record)
  await assert.rejects(withMalDirectFallback({ id: 20, page: 1, root: true }, Promise.reject(new Error('down')), h.deps), /down/)
  assert.equal(h.calls.direct, 0, 'the show record has no fallback')
}

// Wiring: one call in episodes.js around the Jikan request; the page is read by the main process like the trailers.
{
  const read = (rel) => readFileSync(join(root, rel), 'utf8')
  const episodes = read('common/modules/episodes.js')
  assert.match(episodes, /import \{ malDirectFallback \} from '@\/modules\/malEpisodesDirect\.js'/)
  assert.match(episodes, /const requestPromise = malDirectFallback\(\{ id, page, root \}, this\.limiter\.wrap\(async \(\) => \{/)
  assert.match(episodes, /api\.jikan\.moe\/v4\/anime\/\$\{id\}/, 'Jikan stays the first source')
  assert.match(read('common/modules/malEpisodesDirect.js'), /COMMON\.malEpisodes\?\.\(id, page\)/)
  assert.match(read('common/modules/malEpisodesDirect.js'), /minTime: 1000/, 'one MyAnimeList read a second at most')
  assert.match(read('common/modules/bridge.js'), /malEpisodes: async \(\) => null/)
  assert.match(read('electron/src/preload/preload.js'), /malEpisodes: \(idMal, page\) => ipcRenderer\.invoke\('common:malEpisodes', idMal, page\)/)
  const main = read('electron/src/main/util.js')
  assert.match(main, /ipcMain\.handle\('common:malEpisodes'/)
  assert.match(main, /myanimelist\.net\/anime\/\$\{id\}\/_\/episode\?offset=/)
  assert.match(main, /parseMalEpisodePage\(await res\.text\(\), n\)/)
}

console.log('malEpisodePage.selftest: ok')
