import assert from 'node:assert/strict'
import { aniListEpisodeRows, episodeTitle, pickEpisodeTitle, streamingEpisodeTitle, usableEpisodeTitle } from './episodeTitle.js'
import { mapTvmazeEpisodes, withTvmazeTitles, fetchTvmazeTitles } from './tvmazeEpisodes.js'

// Placeholders and blanks are no title: the surface shows nothing.
for (const text of ['Episode 5', 'Episode S37', 'Special 2', 'OVA 1', 'TBA', 'tbd', '  ', '', null, undefined, 42]) {
  assert.equal(usableEpisodeTitle(text), null, String(text))
}
assert.equal(usableEpisodeTitle('  Project  Magivision Kickoff '), 'Project Magivision Kickoff')
assert.equal(usableEpisodeTitle('Episode 5: The Return'), 'Episode 5: The Return')
// A backtick or acute accent used as an apostrophe shows as one (Hotaru no Yomeiri 4, Ao no Hako S2 3 and 5, viewer walk 2026-11-10).
assert.equal(usableEpisodeTitle('I`ll Set You Free'), 'I’ll Set You Free')
assert.equal(usableEpisodeTitle('They´re One and the Same'), 'They’re One and the Same')
assert.equal(usableEpisodeTitle('`Quoted` title'), '`Quoted` title', 'a backtick not between letters stays')

// ani.zip rows: English, then romanised, then native.
assert.equal(episodeTitle({ row: { title: { en: 'The Journey', 'x-jat': 'Tabi', ja: '旅' } } }), 'The Journey')
assert.equal(episodeTitle({ row: { title: { en: 'Episode 3', 'x-jat': 'Tabi', ja: '旅' } } }), 'Tabi')
assert.equal(episodeTitle({ row: { title: { ja: '旅' } } }), '旅')
assert.equal(episodeTitle({ row: { title: { jp: '旅' } } }), '旅')

// English from any source beats romanised ani.zip.
const media = {
  episodes: 12,
  streamingEpisodes: [{ title: 'Episode 1 - Arrival' }, { title: 'Episode 2 - Episode 2' }, { title: 'Episode 3: Departure' }]
}
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Touchaku' } }, media, episode: 1 }), 'Arrival')
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Shuppatsu' } }, media, episode: 3 }), 'Departure')
assert.equal(episodeTitle({ row: { title: { en: 'Arrival (ani.zip)' } }, media, episode: 1 }), 'Arrival (ani.zip)', 'ani.zip first')
assert.equal(episodeTitle({ media, episode: 2 }), null, 'a streaming placeholder is no title')
assert.equal(episodeTitle({ media, episode: 4 }), null)

// MyAnimeList's row (where the filler fetch already holds it) is the last source.
assert.equal(episodeTitle({ media, episode: 4, mal: { mal_id: 4, title: 'The Storm', title_romanji: 'Arashi' } }), 'The Storm')
assert.equal(episodeTitle({ media, episode: 4, mal: { mal_id: 4, title: null, title_romanji: 'Arashi', title_japanese: '嵐' } }), 'Arashi')
assert.equal(episodeTitle({ media, episode: 4, mal: { episode_id: 4, title: 'The Storm' } }), 'The Storm')
assert.equal(episodeTitle({ media, episode: 4, mal: [] }), null, 'an empty row')
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Arashi' } }, episode: 4, mal: { title: 'The Storm' } }), 'The Storm', 'English from MyAnimeList beats romanised ani.zip')
assert.equal(episodeTitle({ media, episode: 1, mal: { title: 'MAL Arrival' } }), 'Arrival', 'AniList before MyAnimeList')

// Source order (the app fetches its own titles; measured order): ani.zip, TVmaze, AniList's streaming
// title, MyAnimeList. No index server title (it serves release search only): an `index` passed in is not read.
assert.equal(episodeTitle({ row: { title: { en: 'Arrival (ani.zip)' } }, tvmaze: 'Arrival (TVmaze)', media, episode: 1 }), 'Arrival (ani.zip)')
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Touchaku' } }, tvmaze: 'Arrival (TVmaze)', media, episode: 1 }), 'Arrival (TVmaze)', 'TVmaze English beats romanised ani.zip')
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Touchaku', en: 'Episode 1' } }, tvmaze: 'Arrival (TVmaze)', media, episode: 1 }), 'Arrival (TVmaze)', 'TVmaze before AniList')
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Touchaku', en: 'Episode 1' }, tvmazeTitle: 'Arrival (on the row)' }, media, episode: 1 }), 'Arrival (on the row)', 'TVmaze title carried on the row')
assert.equal(episodeTitle({ tvmaze: 'Episode 1', media, episode: 1 }), 'Arrival', 'a TVmaze placeholder is no title')
assert.equal(episodeTitle({ index: { text: 'From the Server', ja: null }, media, episode: 1 }), 'Arrival', 'an index title is never read')
assert.equal(episodeTitle({ index: { text: 'From the Server', ja: '嵐' }, episode: 4 }), null, 'an index title alone is no title')

// TVmaze's titles on ani.zip's keys: by TVDB season/number, else by number in a one-season show; air dates more than 2 days apart
// and placeholder names are dropped.
{
  const anizip = {
    mappings: { thetvdb_id: 81797 },
    episodes: {
      1: { seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-05' },
      2: { seasonNumber: 1, episodeNumber: 2, airDate: '2020-01-12' },
      3: { seasonNumber: 1, episodeNumber: 3, airDate: '2020-01-19' },
      4: { seasonNumber: 1, episodeNumber: 4, airDate: '2020-01-26' },
      S1: { seasonNumber: 0, episodeNumber: 1 }
    }
  }
  const tv = [
    { season: 1, number: 1, name: 'Romance Dawn', airdate: '2020-01-05' },
    { season: 1, number: 2, name: 'Episode 2', airdate: '2020-01-12' },
    { season: 1, number: 3, name: 'Wrong Week', airdate: '2020-03-01' },
    { season: 1, number: 4, name: 'The Fourth', airdate: '2020-01-27' }
  ]
  const titles = mapTvmazeEpisodes(anizip, tv)
  assert.deepEqual(titles, { 1: 'Romance Dawn', 4: 'The Fourth' })
  // A show TVmaze files in one season while ani.zip names no TVDB slot: read by number.
  assert.deepEqual(mapTvmazeEpisodes({ episodes: { 1: {}, 2: {} } }, [{ season: 3, number: 2, name: 'Two' }]), { 2: 'Two' })
  // Rows carry the title; the same objects come back for the same inputs; no titles = the input as it is.
  const rows = withTvmazeTitles(anizip.episodes, titles)
  assert.equal(rows[1].tvmazeTitle, 'Romance Dawn')
  assert.equal(rows[2].tvmazeTitle, undefined)
  assert.equal(withTvmazeTitles(anizip.episodes, titles), rows, 'memoised')
  assert.equal(withTvmazeTitles(anizip.episodes, {}), anizip.episodes)
  assert.equal(withTvmazeTitles(null, titles), null)
  assert.equal(anizip.episodes[1].tvmazeTitle, undefined, 'the cached ani.zip rows are not mutated')
  // Two requests the first time (lookup, list), one when the show id is known; never one per episode.
  const asked = []
  const fake = async (url) => {
    asked.push(url)
    if (url.includes('/lookup/shows')) return { ok: true, status: 200, json: async () => ({ id: 1505 }) }
    return { ok: true, status: 200, json: async () => tv }
  }
  assert.deepEqual(await fetchTvmazeTitles({ fetch: fake, anizip }), { show: 1505, titles })
  assert.deepEqual(asked, ['https://api.tvmaze.com/lookup/shows?thetvdb=81797', 'https://api.tvmaze.com/shows/1505/episodes'])
  asked.length = 0
  await fetchTvmazeTitles({ fetch: fake, anizip, show: 1505 })
  assert.equal(asked.length, 1)
  // No TVmaze show (404 on both ids): no titles, no list request.
  asked.length = 0
  const none = async (url) => { asked.push(url); return { ok: false, status: 404, json: async () => null } }
  assert.deepEqual(await fetchTvmazeTitles({ fetch: none, anizip: { ...anizip, mappings: { thetvdb_id: 1, imdb_id: 'tt1' } } }), { show: null, titles: {} })
  assert.equal(asked.length, 2)
}

// Streaming lists running past the entry's count belong to another cour: not this entry's titles.
assert.equal(streamingEpisodeTitle({ episodes: 12, streamingEpisodes: [{ title: 'Episode 1 - A' }, { title: 'Episode 13 - B' }] }, 1), null)
assert.equal(streamingEpisodeTitle({ episodes: null, streamingEpisodes: [{ title: 'Episode 13 - B' }] }, 13), 'B')
assert.equal(streamingEpisodeTitle({}, 1), null)

assert.equal(pickEpisodeTitle([null, undefined, 'Plain']), 'Plain')
// English only.
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Arashi' } }, episode: 4 }, ['en']), null)
assert.equal(episodeTitle({ row: { title: { en: 'The Storm', 'x-jat': 'Arashi' } }, episode: 4 }, ['en']), 'The Storm')
assert.equal(episodeTitle(), null)

// The rows as the matcher keys them: AniList counting a prologue special as its episode 1 reads that special for 1.
{
  const day = (n) => `2015-01-${String(9 + 7 * n).padStart(2, '0')}`
  const regular = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [i + 1, { seasonNumber: 1, episodeNumber: i + 1, airDate: day(i + 1), title: { en: `Regular ${i + 1}` } }]))
  const episodes = { ...regular, S1: { seasonNumber: 0, episodeNumber: 1, airDate: day(0), title: { en: 'Prologue' } } }
  const prologue = { id: 1, format: 'TV', episodes: 4, startDate: { year: 2015, month: 1, day: 9 } }
  const rows = aniListEpisodeRows(prologue, episodes)
  assert.equal(episodeTitle({ row: rows[1], episode: 1 }), 'Prologue')
  assert.equal(episodeTitle({ row: rows[4], episode: 4 }), 'Regular 3')
  assert.equal(aniListEpisodeRows(prologue, episodes), rows, 'cached per rows object')
  const plain = { id: 2, format: 'TV', episodes: 3, startDate: { year: 2015, month: 1, day: 9 } }
  assert.equal(aniListEpisodeRows(plain, episodes)[1].title.en, 'Regular 1', 'another media id re-keys')
  assert.equal(aniListEpisodeRows(plain, null), null)
}

// The app fetches its own titles, filler/recap marks and episode count (the index server is for release
// search only). Each surface reads the app's sources; nothing per episode beyond MyAnimeList's pages (one per 100 episodes, cached).
{
  const { readFileSync } = await import('node:fs')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const commonDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const read = (rel) => readFileSync(join(commonDir, rel), 'utf8')
  // Cards read only titles already in hand: a page of cards never asks one request per card.
  for (const card of ['components/cards/EpisodeCard.svelte', 'components/cards/EpisodePreviewCard.svelte']) {
    const text = read(card)
    assert.match(text, /tvmazeEpisodeTitles\(media\?\.id\)/, card)
    assert.match(text, /cachedMalEpisode\(/, card)
    assert.match(text, /row: data\.episodeData/, card)
    assert.doesNotMatch(text, /loadTvmazeEpisodeTitles|getSingleEpisode/, card)
  }
  // The episode list, the player title and the Library panel read ani.zip's row and TVmaze's titles.
  for (const rel of ['modals/details/components/EpisodeList.svelte', 'components/MediaHandler.svelte', 'routes/library/components/LibraryDetailsPanel.svelte', 'modules/anime/anime.js']) {
    const text = read(rel)
    assert.match(text, /loadTvmazeEpisodeTitles\(/, rel)
    assert.match(text, /withTvmazeTitles\(/, rel)
    assert.match(text, /\brow: (?:rows\?\.\[|epRows\?\.\[|\{ title: newTitle \})/, `${rel}: passes ani.zip's row`)
  }
  // No surface reads the index server's per-show id file for titles (up to 4.5 MB against the server's read
  // limit, for titles it no longer serves): the module is gone and nothing outside the index client names its title reads.
  const { existsSync, readdirSync, statSync } = await import('node:fs')
  assert.ok(!existsSync(join(commonDir, 'modules/anime/servedEpisodeTitles.js')), 'servedEpisodeTitles.js is gone')
  const titleReads = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (name === 'node_modules' || name === 'fixtures') continue
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(js|mjs|svelte)$/.test(name) && !name.includes('selftest') && name !== 'releaseIndexClient.js' &&
        /servedEpisodeTitles|loadServedEpisodeTitles|\.loadEpisodeTitles\(|\.episodeTitles\(|served\?\.credits/.test(readFileSync(path, 'utf8'))) titleReads.push(path)
    }
  }
  walk(commonDir)
  assert.deepEqual(titleReads, [], 'an app surface reads episode titles from the index server')
  // The ani.zip fetches stay for good (no removal tag).
  for (const rel of ['modules/anime/anime.js']) {
    assert.doesNotMatch(read(rel), /N7-anizip-until-served/, rel)
  }
  // Filler and recap marks: the episode list and the player's skip prompt read MyAnimeList's row (capped wait); the list grows to
  // MyAnimeList's count when AniList's falls short.
  const list = read('modals/details/components/EpisodeList.svelte')
  assert.match(list, /filler: malRow\(i \+ 1\)/)
  assert.doesNotMatch(list, /filler: null, dubAiring: dubbedEpisode/, 'every built episode asks for its mark')
  assert.match(list, /episodesList\.getEpisodeData\(idMal\)/)
  assert.match(list, /TVMAZE_CREDIT/, 'TVmaze titles are credited (CC BY-SA)')
  const player = read('routes/player/PlayerPage.svelte')
  assert.match(player, /malEpisode\(media\.media\.idMal/)
  assert.match(player, /filler = fillerEpisode\?\.filler && 'Filler'/)
  assert.match(player, /recap = fillerEpisode\?\.recap && 'Recap'/)
  const episodes = read('modules/episodes.js')
  assert.match(episodes, /api\.jikan\.moe\/v4\/anime\/\$\{id\}\$\{!root \? `\/episodes\?page=\$\{page\}`/)
  assert.match(episodes, /export const MAL_WAIT_MS = 3000/)
}

console.log('episodeTitle.selftest: ok')
