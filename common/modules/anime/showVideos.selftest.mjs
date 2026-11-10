// The info page's videos (showVideos.js): MAL's trailers read from its own page, and one switcher over AniList's
// trailer, MAL's trailers and the official streams.
// Run: node --experimental-default-type=module common/modules/anime/showVideos.selftest.mjs
import assert from 'node:assert/strict'
import { parseMalTrailers, showVideoSources, youtubeIdOf, officialStreams } from './showVideos.js'

// The shape of MAL's /anime/{id}/_/video page (Sousou no Frieren), trimmed: the Trailers block, then another block.
const unit = (id, title) => `<div class="video-list-outer po-r pv"><a class="iframe js-fancybox-video video-list di-ib po-r" href="https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&wmode=opaque&autoplay=1"><img class="thumbs lazyload" data-title="${title}"><div class="info-container"><span class="title">${title}</span></div><span class="btn-play">play</span></a></div>`
const page = `<div class="video-block episode-video"><a href="https://www.youtube.com/embed/AAAAAAAAAAA"><span class="title">Episode 1</span></a></div>
<div class="video-block promotional-video mt16"><h2 class="h2_overwrite">Trailers</h2><section>${unit('ZEkwCGJ3o7M', 'PV 5')}${unit('aEOyEtArBI8', 'PV&#x20;4')}${unit('ZEkwCGJ3o7M', 'PV 5')}</section></div>
<div class="video-block music-video"><a href="https://www.youtube.com/embed/BBBBBBBBBBB"><span class="title">OP</span></a></div>`
assert.deepEqual(parseMalTrailers(page), [{ id: 'ZEkwCGJ3o7M', title: 'PV 5' }, { id: 'aEOyEtArBI8', title: 'PV 4' }], 'the Trailers block only, once each, entities decoded')
assert.deepEqual(parseMalTrailers('<html>no videos</html>'), [])
assert.deepEqual(parseMalTrailers(null), [])

assert.equal(youtubeIdOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
assert.equal(youtubeIdOf('https://youtu.be/dQw4w9WgXcQ?t=3'), 'dQw4w9WgXcQ')
assert.equal(youtubeIdOf('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
assert.equal(youtubeIdOf('https://www.youtube.com/@somestudio'), null)
assert.equal(youtubeIdOf('https://www.bilibili.com/bangumi/play/ss1'), null)
assert.equal(youtubeIdOf('not a url'), null)

const media = {
  trailer: { id: 'ZEkwCGJ3o7M', site: 'youtube' },
  externalLinks: [
    { site: 'Crunchyroll', type: 'STREAMING', url: 'https://www.crunchyroll.com/series/x' },
    { site: 'YouTube', type: 'STREAMING', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    { site: 'Twitter', type: 'SOCIAL', url: 'https://twitter.com/x' },
    { site: 'Bad', type: 'STREAMING', url: 'javascript:alert(1)' }
  ]
}
const sources = showVideoSources(media, parseMalTrailers(page))
assert.deepEqual(sources.map((s) => [s.source, s.label, s.youtubeId || s.url]), [
  ['anilist', 'Trailer', 'ZEkwCGJ3o7M'],
  ['mal', 'PV 4', 'aEOyEtArBI8'],
  ['stream', 'Crunchyroll', 'https://www.crunchyroll.com/series/x'],
  ['stream', 'YouTube', 'dQw4w9WgXcQ']
], 'AniList trailer, MAL trailers (no repeat of the same video), then streams; only http(s) streams; a YouTube stream plays inline')
assert.deepEqual(showVideoSources({ trailer: { id: 'x', site: 'dailymotion' } }), [], 'a non-YouTube trailer is not playable here')
assert.deepEqual(showVideoSources(null, []), [])

// The official streams the release list names when an episode has no download: STREAMING links only, web links only, one per site.
assert.deepEqual(officialStreams({
  externalLinks: [
    { site: 'Crunchyroll', type: 'STREAMING', url: 'https://www.crunchyroll.com/series/x' },
    { site: 'crunchyroll', type: 'STREAMING', url: 'https://www.crunchyroll.com/series/x?lang=de' },
    { site: 'bilibili', type: 'STREAMING', url: 'https://www.bilibili.com/bangumi/media/md1' },
    { site: 'Official Site', type: 'INFO', url: 'https://example.jp' },
    { site: 'Bad', type: 'STREAMING', url: 'javascript:alert(1)' },
    { site: '', type: 'STREAMING', url: 'https://nameless.example' }
  ]
}), [{ site: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/x' }, { site: 'bilibili', url: 'https://www.bilibili.com/bangumi/media/md1' }])
assert.deepEqual(officialStreams(null), [])

console.log('showVideos selftest: ok')
