import assert from 'node:assert/strict'
import { episodeTitle, pickEpisodeTitle, streamingEpisodeTitle, usableEpisodeTitle } from './episodeTitle.js'

// Placeholders and blanks are no title: the surface shows nothing.
for (const text of ['Episode 5', 'Episode S37', 'Special 2', 'OVA 1', 'TBA', 'tbd', '  ', '', null, undefined, 42]) {
  assert.equal(usableEpisodeTitle(text), null, String(text))
}
assert.equal(usableEpisodeTitle('  Project  Magivision Kickoff '), 'Project Magivision Kickoff')
assert.equal(usableEpisodeTitle('Episode 5: The Return'), 'Episode 5: The Return')

// The sources (coordinator ruling (a), 2026-11-04): the index server's precomputed title, then AniList's own streaming episodes.
// No title from a source the app fetches itself: an ani.zip row or a MyAnimeList row passed in is not read.
const media = {
  episodes: 12,
  streamingEpisodes: [{ title: 'Episode 1 - Arrival' }, { title: 'Episode 2 - Episode 2' }, { title: 'Episode 3: Departure' }]
}
assert.equal(episodeTitle({ media, episode: 1 }), 'Arrival')
assert.equal(episodeTitle({ media, episode: 3 }), 'Departure')
assert.equal(episodeTitle({ media, episode: 2 }), null, 'a streaming placeholder is no title')
assert.equal(episodeTitle({ media, episode: 4 }), null)
assert.equal(episodeTitle({ row: { title: { en: 'Arrival (ani.zip)' } }, media, episode: 4 }), null, 'an ani.zip row is never shown')
assert.equal(episodeTitle({ mal: { title: 'The Storm' }, media, episode: 4 }), null, 'a MyAnimeList row is never shown')

// The index server's precomputed title is shown first; without English, AniList's English comes before its Japanese.
assert.equal(episodeTitle({ index: { text: 'From the Server', ja: null }, media, episode: 1 }), 'From the Server')
assert.equal(episodeTitle({ index: { text: null, ja: '空' }, media, episode: 1 }), 'Arrival')
assert.equal(episodeTitle({ index: { text: null, ja: '嵐' }, episode: 4 }), '嵐')
assert.equal(episodeTitle({ index: { text: 'Episode 4', ja: null }, media, episode: 3 }), 'Departure', 'a placeholder from the server is no title')
assert.equal(episodeTitle({ index: null, media, episode: 3 }), 'Departure')

// Streaming lists running past the entry's count belong to another cour: not this entry's titles.
assert.equal(streamingEpisodeTitle({ episodes: 12, streamingEpisodes: [{ title: 'Episode 1 - A' }, { title: 'Episode 13 - B' }] }, 1), null)
assert.equal(streamingEpisodeTitle({ episodes: null, streamingEpisodes: [{ title: 'Episode 13 - B' }] }, 13), 'B')
assert.equal(streamingEpisodeTitle({}, 1), null)

assert.equal(pickEpisodeTitle([null, undefined, 'Plain']), 'Plain')
assert.equal(pickEpisodeTitle([{ 'x-jat': 'Tabi', ja: '旅' }]), 'Tabi')
// English only.
assert.equal(episodeTitle({ index: { text: null, ja: '嵐' }, episode: 4 }, ['en']), null)
assert.equal(episodeTitle({ index: { text: 'The Storm', ja: '嵐' }, episode: 4 }, ['en']), 'The Storm')
assert.equal(episodeTitle(), null)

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
  // Coordinator ruling (a), 2026-11-04: no surface passes an ani.zip or MyAnimeList row as a title source, and the one per-show
  // ani.zip request left (numbering, images) is tagged for its removal once the index serves those fields.
  const surfaces = ['components/cards/EpisodeCard.svelte', 'components/cards/EpisodePreviewCard.svelte', 'components/MediaHandler.svelte',
    'modals/details/components/EpisodeList.svelte', 'routes/library/components/LibraryDetailsPanel.svelte', 'modules/anime/anime.js']
  for (const rel of surfaces) {
    const calls = readFileSync(join(commonDir, rel), 'utf8').match(/episodeTitle\(\{[^}]*\}/g) || []
    for (const call of calls) assert.doesNotMatch(call, /\brow:|\bmal:/, `${rel}: ${call}`)
  }
  const fetches = readFileSync(join(commonDir, 'modules/anime/anime.js'), 'utf8').split('\n').filter((l) => l.includes('api.ani.zip/mappings'))
  assert.ok(fetches.length && fetches.every((l) => l.includes('N7-anizip-until-served')), 'the ani.zip fetch is tagged')
  const fallback = readFileSync(join(commonDir, 'modules/providers/fallback/fallback.js'), 'utf8').split('\n').filter((l) => l.includes('${ANIZIP_API}/mappings'))
  assert.ok(fallback.length && fallback.every((l) => l.includes('N7-anizip-until-served')), 'the fallback provider\'s ani.zip fetch is tagged')
  // The fallback provider never writes an ani.zip title into AniList's streaming episodes (coordinator ruling 2026-11-04).
  assert.doesNotMatch(readFileSync(join(commonDir, 'modules/providers/fallback/normalize.js'), 'utf8'), /episode\?\.title\?\.(en|\['x-jat'\])/)
}

console.log('episodeTitle.selftest: ok')
