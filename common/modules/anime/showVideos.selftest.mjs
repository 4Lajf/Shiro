// The info page's videos (showVideos.js): MAL's trailers read from its own page, and one switcher over AniList's
// trailer, MAL's trailers and the official streams.
// Run: node --experimental-default-type=module common/modules/anime/showVideos.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as svelte from 'svelte'
import { compile } from 'svelte/compiler'
import * as internal from 'svelte/internal'
import { parseMalTrailers, showVideoSources } from './showVideos.js'

// The shape of MAL's /anime/{id}/_/video page (Sousou no Frieren), trimmed: the Trailers block, then another block.
const unit = (id, title) => `<div class="video-list-outer po-r pv"><a class="iframe js-fancybox-video video-list di-ib po-r" href="https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&wmode=opaque&autoplay=1"><img class="thumbs lazyload" data-title="${title}"><div class="info-container"><span class="title">${title}</span></div><span class="btn-play">play</span></a></div>`
const page = `<div class="video-block episode-video"><a href="https://www.youtube.com/embed/AAAAAAAAAAA"><span class="title">Episode 1</span></a></div>
<div class="video-block promotional-video mt16"><h2 class="h2_overwrite">Trailers</h2><section>${unit('ZEkwCGJ3o7M', 'PV 5')}${unit('aEOyEtArBI8', 'PV&#x20;4')}${unit('ZEkwCGJ3o7M', 'PV 5')}</section></div>
<div class="video-block music-video"><a href="https://www.youtube.com/embed/BBBBBBBBBBB"><span class="title">OP</span></a></div>`
assert.deepEqual(parseMalTrailers(page), [{ id: 'ZEkwCGJ3o7M', title: 'PV 5' }, { id: 'aEOyEtArBI8', title: 'PV 4' }], 'the Trailers block only, once each, entities decoded')
assert.deepEqual(parseMalTrailers('<html>no videos</html>'), [])
assert.deepEqual(parseMalTrailers(null), [])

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
  ['mal', 'PV 4', 'aEOyEtArBI8']
], 'AniList trailer and MAL trailers (no repeat of the same video); official streaming links are omitted')
assert.deepEqual(showVideoSources({ trailer: { id: 'x', site: 'dailymotion' } }), [], 'a non-YouTube trailer is not playable here')
assert.deepEqual(showVideoSources(null, []), [])

// The video window itself (ShowVideos.svelte), compiled and not drawn: the trailers come before the themes in its list and often later.
{
  const box = (value) => { const subs = new Set(); return { get value () { return value }, set (next) { value = next; for (const fn of subs) fn(next) }, subscribe (fn) { subs.add(fn); fn(value); return () => subs.delete(fn) } } }
  const theme = (n) => ({ type: 'OP', sequence: n, tag: `OP${n}`, videoUrl: `https://v.example/op${n}.webm` })
  const extras = box({ malTrailers: [], animeThemes: [theme(1), theme(2)] })
  const modal = Object.assign(box({}), { TRAILER: 'trailer', close () {} })
  const stand = { ...svelte, default: class { $$ = { props: {} }; $on () {} }, modal, phoneLayout: box(false), createMenuFocusKeeper: () => () => {}, showVideoExtras: () => extras, videoSourcesFor: (show, more) => showVideoSources(show, more.malTrailers, {}, more.animeThemes) }
  const given = (from) => from === 'svelte/internal' ? internal : stand
  const code = compile(readFileSync(new URL('../../modals/ShowVideos.svelte', import.meta.url), 'utf8'), { filename: 'ShowVideos.svelte', generate: 'dom', css: 'none' }).js.code
    .replace(/^import\s+(\w+) from ["']([^"']+)["'];?$/gm, 'const { default: $1 } = given("$2");')
    .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
    .replace(/^import ["'][^"']+["'];?$/gm, '')
    .replace('export default', 'return')
  const ShowVideos = new Function('given', code)(given)
  const open = (staticMedia) => {
    internal.set_current_component({ $$: { root: {}, context: new Map(), on_destroy: [] } })
    const view = new ShowVideos({ props: { staticMedia } })
    view.$$.fragment = { p () {}, d () {} }
    return view
  }
  const view = open({ id: 1 })
  const playing = () => view.$$.ctx.find((value) => value?.key && value.source && !Array.isArray(value))?.key
  const change = (store, value) => { store.set(value); internal.flush() }
  const [first, second, pv] = ['at:https://v.example/op1.webm', 'at:https://v.example/op2.webm', 'ZEkwCGJ3o7M']
  const late = { malTrailers: [{ id: pv, title: 'PV' }], animeThemes: [theme(1), theme(2)] }
  const early = extras.value

  change(modal, { trailer: { openedAt: 1, data: { key: second } } })
  assert.equal(playing(), second)
  change(extras, late)
  assert.equal(playing(), second, 'the theme the viewer chose plays on when the trailers come')
  change(modal, {})
  change(modal, { trailer: { openedAt: 2 } })
  assert.equal(playing(), second, 'and is still chosen the next time')

  // Nothing chosen: what plays is not changed either, and the next time the trailer is first again.
  view.$set({ staticMedia: { id: 2 } })
  change(modal, {})
  change(extras, early)
  change(modal, { trailer: { openedAt: 3 } })
  assert.equal(playing(), first)
  change(extras, late)
  assert.equal(playing(), first)
  change(modal, {})
  change(modal, { trailer: { openedAt: 4 } })
  assert.equal(playing(), pv)
}

console.log('showVideos selftest: ok')
