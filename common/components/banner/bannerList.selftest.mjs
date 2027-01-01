import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'
import * as svelte from 'svelte'
import * as internal from 'svelte/internal'
import { buildBannerMediaList, hasHeroArtwork, selectBannerCandidates } from './bannerList.js'

const mk = (id, opts = {}) => ({
  id,
  bannerImage: opts.banner === false ? null : `https://img.test/b-${id}.jpg`,
  trailer: opts.trailer ? { id: opts.trailer, site: 'youtube' } : null,
  averageScore: opts.score === undefined ? 78 : opts.score,
  popularity: opts.popularity ?? 50_000,
  coverImage: opts.cover === false ? {} : { extraLarge: `https://img.test/c-${id}.jpg` }
})

const trending = [mk(10), mk(20), mk(30), mk(40), mk(50)]

// 1. No lead show -> returns trending unchanged (max 5)
assert.deepEqual(buildBannerMediaList(trending, null).map((m) => m.id), [10, 20, 30, 40, 50])

// 2. Continue Watching show not in trending -> placed at index 0, list stays length 5
const cw = mk(999)
assert.deepEqual(buildBannerMediaList(trending, cw).map((m) => m.id), [999, 10, 20, 30, 40])

// 3. Continue Watching show already in trending -> promoted to index 0, deduplicated
assert.deepEqual(buildBannerMediaList(trending, mk(30)).map((m) => m.id), [30, 10, 20, 40, 50])

// 4. Artwork-less stub (e.g. unhydrated handoff) -> skipped cleanly until metadata loads
const stub = mk(777, { banner: false, cover: false })
assert.equal(hasHeroArtwork(stub), false)
assert.deepEqual(buildBannerMediaList(trending, stub).map((m) => m.id), [10, 20, 30, 40, 50])

// 5. Cover-only show (no bannerImage, has coverImage.extraLarge) -> accepted as hero lead
const coverOnly = mk(888, { banner: false, cover: true })
assert.equal(hasHeroArtwork(coverOnly), true)
assert.deepEqual(buildBannerMediaList(trending, coverOnly).map((m) => m.id), [888, 10, 20, 30, 40])

// 6. selectBannerCandidates keeps low-rated bannerless episode-spike shows out when a healthy seasonal pool exists
{
  const lowBannerless = mk(202250, { banner: false, trailer: 'yt202250', score: 62, popularity: 33_000 })
  const lowBannered = mk(208025, { banner: true, trailer: 'yt208025', score: 66, popularity: 36_000 })
  const strongBannerless = mk(178083, { banner: false, trailer: 'yt178083', score: 78, popularity: 44_000 })
  const bigLateTrending = mk(195539, { banner: true, trailer: 'yt195539', score: 82, popularity: 137_000 })
  const unscoredNew = mk(300001, { banner: true, trailer: 'yt300001', score: null, popularity: 40_000 })

  const seasonal = [
    lowBannerless,
    lowBannered,
    ...Array.from({ length: 12 }, (_, i) => mk(100 + i, { banner: true, trailer: `yt${i}`, score: 72 + (i % 12), popularity: 30_000 + i * 4_000 })),
    strongBannerless,
    unscoredNew,
    bigLateTrending
  ]

  // Deterministic identity shuffle (`random = () => 0.999999`) exposes the full top-18 core pool (`wildcards: 0`).
  const fullPool = selectBannerCandidates(seasonal, { poolSize: 18, count: 18, wildcards: 0, random: () => 0.999999 })
  const ids = fullPool.map((m) => m.id)
  assert.equal(ids.includes(202250), false, '6.2 bannerless show excluded from healthy seasonal pool')
  assert.equal(ids.includes(208025), false, '6.6 show excluded from core pool when 15+ 70+ shows are available')
  assert.equal(ids.includes(195539), true, 'high-popularity show outside top-10 trending enters rotating pool')
  assert.equal(ids.includes(178083), true, 'strong 7.8 bannerless show remains eligible with trailer fallback')
  assert.equal(ids.includes(300001), true, 'unscored brand-new seasonal show stays eligible')

  // Default `wildcards: 1` injects 1 diverse deeper seasonal pick (e.g. 6.6 bannered show) into the first 4 visible slots,
  // while still keeping 6.2 bannerless shows out.
  const withWildcard = selectBannerCandidates(seasonal, { poolSize: 18, count: 6, random: () => 0.5 })
  assert.equal(withWildcard.length, 6)
  assert.equal(withWildcard.some((m) => m.id === 202250), false, '6.2 bannerless show stays excluded even from wildcard slot')
  const wcIndex = withWildcard.findIndex((m) => m.id === 208025)
  assert.ok(wcIndex >= 0 && wcIndex < 4, `wildcard lands inside the first 4 visible slots (got index ${wcIndex})`)
}

// 7. Wildcard slot also surfaces deeper 78+ hidden gems (e.g. sleeper 8.3 show) while skipping tiny bannerless niche shorts
{
  const core20 = Array.from({ length: 18 }, (_, i) => mk(500 + i, { banner: true, score: 80, popularity: 80_000 - i * 1_000 }))
  const sleeperGem = mk(213658, { banner: false, trailer: 'yt213658', score: 83, popularity: 5_500 })
  const nicheShort = mk(219999, { banner: false, trailer: 'yt219999', score: 71, popularity: 3_400 })
  const badBannerless = mk(202250, { banner: false, trailer: 'yt202250', score: 62, popularity: 33_000 })
  const picked = selectBannerCandidates([...core20, sleeperGem, nicheShort, badBannerless], { poolSize: 18, count: 6, random: () => 0.25 })
  assert.equal(picked.some((m) => m.id === 213658), true, '8.3 sleeper gem surfaces via wildcard slot')
  assert.equal(picked.some((m) => m.id === 219999), false, 'tiny 3.4k bannerless 7.1 short stays out of wildcard slot')
  assert.equal(picked.some((m) => m.id === 202250), false, '6.2 bannerless show does not steal wildcard slot')
}

// 8. Small/sparse season falls back gracefully to bannered then trailer-only (and cover-only in hentai mode)
{
  const sparse = [
    mk(1, { banner: true, score: 80, popularity: 20_000 }),
    mk(2, { banner: true, score: 64, popularity: 15_000 }),
    mk(3, { banner: false, trailer: 'yt3', score: 61, popularity: 10_000 }),
    mk(4, { banner: false, trailer: null, score: 60, popularity: 5_000, cover: true })
  ]
  const pickedNormal = selectBannerCandidates(sparse, { count: 6, random: () => 0.999999 }).map((m) => m.id)
  assert.deepEqual(pickedNormal, [1, 2, 3], 'normal mode includes trailer fallback in sparse seasons but not cover-only')

  const pickedHentai = selectBannerCandidates(sparse, { allowCoverFallback: true, count: 6, random: () => 0.999999 }).map((m) => m.id)
  assert.deepEqual(pickedHentai, [1, 2, 3, 4], 'allowCoverFallback includes cover-only fallback when sparse')
}

// Banner.svelte itself, without a page to draw on: an older answer that comes after a newer one changes nothing.
{
  const { js } = compile(readFileSync(new URL('./Banner.svelte', import.meta.url), 'utf8'), { filename: 'Banner.svelte', generate: 'dom', css: 'none' })
  const store = { subscribe: (fn) => { fn({ adult: 'none' }); return () => {} }, value: { adult: 'none' } }
  const given = (name) => name === 'svelte/internal' ? internal : name.endsWith('bannerList.js') ? { buildBannerMediaList, selectBannerCandidates } : name.endsWith('settings.js') ? { settings: store } : name.endsWith('navigation.js') ? { modal } : { default: class {} }
  globalThis.document = { visibilityState: 'visible' }
  const windows = new Set()
  const modal = { value: {}, subscribe: (fn) => { windows.add(fn); fn(modal.value); return () => windows.delete(fn) } }
  const code = js.code
    .replace(/^import\s+(\w+) from ["']([^"']+)["'];?$/gm, 'const { default: $1 } = given("$2");')
    .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
    .replace(/^import ["'][^"']+["'];?$/gm, '')
    .replace('export default', 'return')
  const Banner = new Function('given', code)(given)
  const answers = []
  const ask = () => new Promise((resolve, reject) => answers.push({ resolve, reject }))
  const page = (id) => ({ data: { Page: { media: [mk(id)] } } })
  internal.set_current_component({ $$: { root: {}, context: new Map() } }) // as if inside another component: it does not draw itself
  const banner = new Banner({ props: { data: ask() } })
  banner.$$.fragment = { p () {} } // nothing is drawn
  const settle = async () => { await new Promise((resolve) => setTimeout(resolve)); internal.flush() }
  const shown = () => banner.$$.ctx.find((value) => Array.isArray(value) && value[0]?.id)?.map((m) => m.id)
  banner.$set({ data: ask() })
  internal.flush()
  answers[1].resolve(page(2))
  await settle()
  assert.deepEqual(shown(), [2])
  answers[0].resolve(page(1))
  await settle()
  assert.deepEqual(shown(), [2], 'the late first answer is not put in its place')

  // Other shows come only while nobody is on the banner and it can be seen; the newest answer waits until then.
  const partOf = (name) => banner.$$.ctx.find((value) => typeof value === 'function' && name.test(value.name))
  const hold = (held) => { partOf(/held_binding$/)(held); internal.flush() }
  const openWindows = (value) => { modal.value = value; for (const fn of windows) fn(value); internal.flush() }
  const see = (state) => { document.visibilityState = state; partOf(/visibilitychange$/)(); internal.flush() }
  const answerWith = async (answer) => { const at = answers.length; banner.$set({ data: ask() }); internal.flush(); answers[at].resolve(answer); await settle() }
  hold(true)
  await answerWith(page(3))
  await answerWith(page(4))
  assert.deepEqual(shown(), [2], 'not under the focus')
  openWindows({ details: {} })
  hold(false)
  assert.deepEqual(shown(), [2], 'not behind a window')
  openWindows({})
  assert.deepEqual(shown(), [4])
  let look
  globalThis.IntersectionObserver = class { constructor (fn) { look = (isIntersecting) => { fn([{ isIntersecting }]); internal.flush() } } observe () {} disconnect () {} }
  partOf(/^watchOnScreen$/)({})
  look(false)
  await answerWith(page(5))
  assert.deepEqual(shown(), [4], 'not while it is scrolled away')
  see('hidden')
  look(true)
  assert.deepEqual(shown(), [4], 'not in a hidden window')
  see('visible')
  assert.deepEqual(shown(), [5])
  await answerWith({ errors: [{ message: 'busy' }] })
  assert.deepEqual(shown(), [5], 'a refused request takes no show away')
}

// FullBanner.svelte: a list replaced under the show on stage leaves that show to the end of its time, then goes on with the new list.
{
  const box = (value) => ({ value, subscribe: (fn) => { fn(value); return () => {} } })
  const Part = class { $$ = { props: {} }; $on () {} }
  const stand = {
    ...svelte, default: Part, Star: Part, Play: Part,
    mediaCache: box({}), fromCache: (_, media) => media, settings: box({ spoilerStatus: [], spoilers: 'off' }), alToken: null, status: box('online'),
    SUPPORTS: {}, phoneLayout: box(true), modal: Object.assign(box({}), { length: 0 }), anilistClient: { title: ({ id }) => String(id) }, Helper: {},
    prefersJapaneseLogo: () => false, getHeroArtwork: async () => null, resolveHeroLogoState: () => 'title', buildLogoTooltipLines: () => [], buildHeroBackdropImages: () => []
  }
  const given = (name) => name === 'svelte/internal' ? internal : name.endsWith('helper.js') ? { default: { isAniAuth: () => false, formatScore: String } } : stand
  const code = compile(readFileSync(new URL('./FullBanner.svelte', import.meta.url), 'utf8'), { filename: 'FullBanner.svelte', generate: 'dom', css: 'none' }).js.code
    .replace(/^import\s+(\w+) from ["']([^"']+)["'];?$/gm, 'const { default: $1 } = given("$2");')
    .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
    .replace(/^import ["'][^"']+["'];?$/gm, '')
    .replace('export default', 'return')
  const FullBanner = new Function('given', code)(given)
  const [realTimeout, realClear] = [globalThis.setTimeout, globalThis.clearTimeout]
  let slide = null
  globalThis.setTimeout = (fn, ms, ...rest) => { if (ms === 15_000) { slide = fn; return 'slide' } return realTimeout(fn, ms, ...rest) }
  globalThis.clearTimeout = (id) => { if (id === 'slide') slide = null; else realClear(id) }
  try {
    internal.set_current_component({ $$: { root: {}, context: new Map(), on_destroy: [] } })
    const view = new FullBanner({ props: { mediaList: [mk(1), mk(2), mk(3)] } })
    view.$$.fragment = { p () {}, d () {} }
    const onStage = () => view.$$.ctx.find((value) => value?.bannerImage)?.id
    const next = () => view.$$.ctx.find((value) => Array.isArray(value) && value[0]?.isNext)?.[0].media.id
    const turn = () => { slide(); internal.flush() }
    turn()
    assert.deepEqual([onStage(), next()], [2, 3])
    view.$set({ mediaList: [mk(7), mk(8), mk(9)] })
    internal.flush()
    assert.deepEqual([onStage(), next()], [2, 7])
    turn()
    assert.deepEqual([onStage(), next()], [7, 8])
  } finally { [globalThis.setTimeout, globalThis.clearTimeout] = [realTimeout, realClear] }
}

console.log('bannerList.selftest: 11/11 passed')
