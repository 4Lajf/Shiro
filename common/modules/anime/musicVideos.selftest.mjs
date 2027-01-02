// Music videos on the info page (owner: "music is actually on the anime page in the trailers section at least thats how
// anilist shows it"): a show's related MUSIC entries with a YouTube trailer are videos in the info page's switcher (showVideos.js
// `musicVideos`), labelled by the entry's title, and they stay out of release search.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/anime/musicVideos.selftest.mjs
import assert from 'node:assert/strict'
import { musicVideoLabel, musicVideos, showVideoSources } from './showVideos.js'
import { isHiddenByAdult } from './adultContent.js'
import { queryObjects } from '../providers/anilist/mediaQuery.js'
import { episodePickerChoices } from '../torrentEpisodes.js'

// AniList asks for the relations' trailers: a MUSIC entry's video is its own `trailer` (Oshi no Ko 150672 -> "Idol" 164117,
// relationType CHARACTER, trailer { id: 'ZRtdQ81jPUQ', site: 'youtube' }).
const relationsBlock = queryObjects.slice(queryObjects.indexOf('relations {'))
assert.match(relationsBlock, /node\s*\{[\s\S]*trailer\s*\{\s*id,\s*site\s*\}/, 'the relations selection asks for each node\'s trailer')

const node = (id, format, title, extra = {}) => ({ id, type: 'ANIME', format, title: { romaji: title, userPreferred: title }, ...extra })
const media = {
  id: 150672,
  format: 'TV',
  episodes: 11,
  title: { romaji: '[Oshi no Ko]', userPreferred: '[Oshi no Ko]' },
  trailer: { id: 'gKWEUJ4r5do', site: 'youtube' },
  externalLinks: [{ site: 'Crunchyroll', type: 'STREAMING', url: 'https://www.crunchyroll.com/series/x' }],
  relations: {
    edges: [
      { relationType: 'SOURCE', node: { ...node(117195, 'MANGA', '[Oshi no Ko]', { trailer: { id: 'VTIB8snZ_lU', site: 'youtube' } }), type: 'MANGA' } },
      { relationType: 'CHARACTER', node: node(164117, 'MUSIC', 'Idol', { startDate: { year: 2023, month: 4, day: 12 }, trailer: { id: 'ZRtdQ81jPUQ', site: 'youtube' } }) },
      { relationType: 'OTHER', node: node(900001, 'MUSIC', 'Mephisto (Ending)', { startDate: { year: 2023, month: 4, day: 20 }, trailer: { id: 'AAAAAAAAAAA', site: 'youtube' } }) },
      { relationType: 'OTHER', node: node(900002, 'MUSIC', 'Fatal OP 2', { startDate: { year: 2024, month: 7, day: 3 }, trailer: { id: 'BBBBBBBBBBB', site: 'youtube' } }) },
      { relationType: 'OTHER', node: node(900003, 'MUSIC', 'No Video', { trailer: null }) },
      { relationType: 'OTHER', node: node(900004, 'MUSIC', 'Dailymotion Only', { trailer: { id: 'x8abcd', site: 'dailymotion' } }) },
      { relationType: 'OTHER', node: node(900005, 'MUSIC', 'Adult Song', { isAdult: true, trailer: { id: 'CCCCCCCCCCC', site: 'youtube' } }) },
      { relationType: 'SEQUEL', node: node(166531, 'TV', '[Oshi no Ko] 2nd Season', { episodes: 13, trailer: { id: 'QMuajQlx64c', site: 'youtube' } }) },
      { relationType: 'SIDE_STORY', node: node(900006, 'OVA', '[Oshi no Ko] OVA', { episodes: 1 }) }
    ]
  }
}

// Labels: the title, led by OP/ED when the title says so, the marker not repeated; "Ed" as a name is not an ending.
assert.equal(musicVideoLabel('Idol'), 'Idol')
assert.equal(musicVideoLabel('Mephisto (Ending)'), 'ED · Mephisto')
assert.equal(musicVideoLabel('Fatal OP 2'), 'OP 2 · Fatal')
assert.equal(musicVideoLabel('Shingeki no Kyojin: Opening Theme 3'), 'OP 3 · Shingeki no Kyojin')
assert.equal(musicVideoLabel('OP'), 'OP')
assert.equal(musicVideoLabel('Ed, Edd n Eddy Song'), 'Ed, Edd n Eddy Song')
assert.equal(musicVideoLabel(''), 'Music video')

// Every related MUSIC entry with a YouTube trailer, in release order, whatever its relation type (AniList files "Idol" as CHARACTER);
// one with no trailer or a non-YouTube one has nothing to play here and is left out; other formats' trailers are not music videos.
assert.deepEqual(musicVideos(media.relations), [
  { label: 'Idol', youtubeId: 'ZRtdQ81jPUQ', mediaId: 164117 },
  { label: 'ED · Mephisto', youtubeId: 'AAAAAAAAAAA', mediaId: 900001 },
  { label: 'OP 2 · Fatal', youtubeId: 'BBBBBBBBBBB', mediaId: 900002 },
  { label: 'Adult Song', youtubeId: 'CCCCCCCCCCC', mediaId: 900005 }
])
assert.deepEqual(musicVideos(media.relations, { isHidden: (node) => isHiddenByAdult(node, 'none') }).map((v) => v.mediaId), [164117, 900001, 900002], 'the adult setting hides adult music like the relations list')
assert.deepEqual(musicVideos(media.relations, { titleOf: (n) => n.title.romaji.toUpperCase() }).map((v) => v.label)[0], 'IDOL', 'the title follows the app\'s title setting')
assert.deepEqual(musicVideos(null), [])
assert.deepEqual(musicVideos({ edges: [null, { node: null }] }), [])

// In the switcher: AniList's trailer, MAL's trailers, and the music videos (official streams omitted); a music video MAL already listed is not repeated.
const sources = showVideoSources(media, [{ id: 'ZEkwCGJ3o7M', title: 'PV 1' }, { id: 'ZRtdQ81jPUQ', title: 'Idol MV' }], { isHidden: (node) => isHiddenByAdult(node, 'none') })
assert.deepEqual(sources.map((s) => [s.source, s.label, s.youtubeId || s.url]), [
  ['anilist', 'Trailer', 'gKWEUJ4r5do'],
  ['mal', 'PV 1', 'ZEkwCGJ3o7M'],
  ['mal', 'Idol MV', 'ZRtdQ81jPUQ'],
  ['music', 'ED · Mephisto', 'AAAAAAAAAAA'],
  ['music', 'OP 2 · Fatal', 'BBBBBBBBBBB']
])
assert.ok(sources.filter((s) => s.source === 'music').every((s) => s.youtubeId && !s.url), 'a music video plays in the page, it never opens anything else')

// Release search never sees a MUSIC entry. The downloads page's "which episode is this?" picker offers the related OVA, not the music.
const picker = episodePickerChoices(media, { maxEpisode: 11 })
assert.deepEqual(picker.extras.map((e) => e.mediaId), [900006], 'the picker offers the OVA and no MUSIC entry')

// The watch order follows the adult setting along the whole chain, not only for the show's own relations.
{
  const { buildFranchiseWatchOrder } = await import('./franchiseGraph.js')
  const edge = (node) => ({ relationType: 'SEQUEL', node: { type: 'ANIME', format: 'OVA', ...node } })
  const second = { id: 2, type: 'ANIME', format: 'TV', relations: { edges: [edge({ id: 3, isAdult: true })] } }
  const first = { id: 1, type: 'ANIME', format: 'TV', relations: { edges: [edge(second)] } }
  const chain = (isAllowed) => buildFranchiseWatchOrder(first, { mediaLookup: { 1: first, 2: second }, allowedEdges: first.relations.edges, isAllowed }).mainChain.map((n) => n.id)
  assert.deepEqual(chain((node) => !node.isAdult), [1, 2])
  assert.deepEqual(chain(), [1, 2, 3])
}

// With no answer from AniList the related shows the page knows of stay: they were hidden, and the page said there were none.
{
  const named = (await import('./franchiseGraph.js')).buildFranchiseWatchOrder({ id: 1, title: { userPreferred: 'Romaji', english: 'English' } }, { titleOf: (show) => show.title.english })
  assert.equal(named.mainChain[0].title, 'English', 'in the language the viewer chose')
  const { missingShows } = await import('./franchiseGraph.js')
  const answer = { data: { Page: { media: [{ id: 1 }] } } }
  assert.deepEqual(missingShows([1, 2], { 1: {} }, answer), [2])
  for (const none of [{ ...answer, fromFallback: true }, { ...answer, errors: [{ status: 500 }] }, { data: null }, null]) assert.deepEqual(missingShows([1, 2], { 1: {} }, none), [])
}

console.log('musicVideos selftest: ok')
