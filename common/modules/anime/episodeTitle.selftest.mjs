import assert from 'node:assert/strict'
import { aniListEpisodeRows, episodeTitle, pickEpisodeTitle, streamingEpisodeTitle, usableEpisodeTitle } from './episodeTitle.js'

// Placeholders and blanks are no title: the surface shows nothing.
for (const text of ['Episode 5', 'Episode S37', 'Special 2', 'OVA 1', 'TBA', 'tbd', '  ', '', null, undefined, 42]) {
  assert.equal(usableEpisodeTitle(text), null, String(text))
}
assert.equal(usableEpisodeTitle('  Project  Magivision Kickoff '), 'Project Magivision Kickoff')
assert.equal(usableEpisodeTitle('Episode 5: The Return'), 'Episode 5: The Return')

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

// MyAnimeList-shaped rows (the index server's precomputed titles may carry them; the app fetches none).
assert.equal(episodeTitle({ media, episode: 4, mal: { mal_id: 4, title: 'The Storm', title_romanji: 'Arashi' } }), 'The Storm')
assert.equal(episodeTitle({ media, episode: 4, mal: { mal_id: 4, title: null, title_romanji: 'Arashi', title_japanese: '嵐' } }), 'Arashi')
assert.equal(episodeTitle({ media, episode: 4, mal: { episode_id: 4, title: 'The Storm' } }), 'The Storm')
assert.equal(episodeTitle({ media, episode: 4, mal: [] }), null, 'an empty row')
assert.equal(episodeTitle({ row: { title: { 'x-jat': 'Arashi' } }, episode: 4, mal: { title: 'The Storm' } }), 'The Storm')

// The index server's precomputed title is shown first; without English it falls back to the others' English before its Japanese.
assert.equal(episodeTitle({ index: { text: 'From the Server', ja: null }, row: { title: { en: 'Arrival (ani.zip)' } }, media, episode: 1 }), 'From the Server')
assert.equal(episodeTitle({ index: { text: null, ja: '嵐' }, row: { title: { en: 'The Storm' } }, episode: 4 }), 'The Storm')
assert.equal(episodeTitle({ index: { text: null, ja: '嵐' }, episode: 4 }), '嵐')
assert.equal(episodeTitle({ index: { text: 'Episode 4', ja: null }, row: { title: { en: 'The Storm' } }, episode: 4 }), 'The Storm', 'a placeholder from the server is no title')
assert.equal(episodeTitle({ index: null, row: { title: { en: 'The Storm' } }, episode: 4 }), 'The Storm')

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

// Owner 2026-11-04: episode titles are precomputed on the index server, "so all of the clients wont send hunderds of requests".
// No app source may fetch a title source's per-episode list (Jikan's /episodes pages).
{
  const { readFileSync, readdirSync, statSync } = await import('node:fs')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const commonDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const offenders = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (name === 'node_modules' || name === 'fixtures') continue
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(js|mjs|svelte)$/.test(name) && !name.includes('selftest') && /(api\.jikan\.moe|JIKAN_API).*\/episodes/.test(readFileSync(path, 'utf8'))) offenders.push(path)
    }
  }
  walk(commonDir)
  assert.deepEqual(offenders, [], 'the app fetches per-episode titles from Jikan')
  // Cards read the server's titles already in hand only: a page of cards never asks one show file per card.
  for (const card of ['components/cards/EpisodeCard.svelte', 'components/cards/EpisodePreviewCard.svelte']) {
    const text = readFileSync(join(commonDir, card), 'utf8')
    assert.match(text, /servedEpisodeTitles\(media\?\.id\)/, card)
    assert.doesNotMatch(text, /loadServedEpisodeTitles|loadEpisodeTitles/, card)
  }
}

console.log('episodeTitle.selftest: ok')
