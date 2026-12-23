import assert from 'node:assert/strict'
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

console.log('bannerList.selftest: 8/8 passed')
