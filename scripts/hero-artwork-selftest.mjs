// Pure hero artwork selection tests (TMDB logo/backdrop ranking, resize, language preference, TVDB fallback).
// Run: node --experimental-default-type=module scripts/hero-artwork-selftest.mjs
import assert from 'node:assert/strict'
import {
  PRIMARY_ARTWORK_URL,
  FALLBACK_TMDB_IMAGES_URL,
  buildArtworkQueryUrl,
  buildHeroBackdropImages,
  buildLogoTooltipLines,
  computeLogoHeightRem,
  analyzeDarkLogo,
  getHeroArtwork,
  hasSidePadding,
  isDarkLogo,
  liftDarkLogoPixels,
  pickBestLogo,
  pickLogoCandidateLists,
  pickLogoVariants,
  pickBestBackdrop,
  pickBestBackdrops,
  prefersJapaneseLogo,
  prefersJapaneseTitle,
  resizeTmdbImage,
  resolveHeroLogoState,
  tvdbArtworkFromMappings
} from '../common/modules/anime/heroArtwork.js'

assert.equal(
  resizeTmdbImage('https://image.tmdb.org/t/p/original/abc123.png', 'w500'),
  'https://image.tmdb.org/t/p/w500/abc123.png'
)
assert.equal(
  resizeTmdbImage('https://artworks.thetvdb.com/banners/v4/series/1/clearlogo/a.png', 'w500'),
  'https://artworks.thetvdb.com/banners/v4/series/1/clearlogo/a.png',
  'non-TMDB URLs stay untouched'
)

// Logo selection: prefers English wide raster logo over Japanese, SVG, or square icons; respects preferJapanese.
{
  const logos = [
    { file_path: 'https://image.tmdb.org/t/p/original/svg-logo.svg', iso_639_1: 'en', aspect_ratio: 2.5, vote_average: 10, vote_count: 10 },
    { file_path: 'https://image.tmdb.org/t/p/original/en-low.png', iso_639_1: 'en', aspect_ratio: 2.2, vote_average: 6, vote_count: 1 },
    { file_path: 'https://image.tmdb.org/t/p/original/en-best.png', iso_639_1: 'en', aspect_ratio: 2.4, vote_average: 9.5, vote_count: 6 },
    { file_path: 'https://image.tmdb.org/t/p/original/ja-best.png', iso_639_1: 'ja', aspect_ratio: 2.1, vote_average: 10, vote_count: 8 }
  ]
  assert.equal(pickBestLogo(logos), 'https://image.tmdb.org/t/p/w500/en-best.png')
  assert.equal(pickBestLogo(logos, { preferJapanese: true }), 'https://image.tmdb.org/t/p/w500/ja-best.png')

  // Logo variants expose the alternate language so clicking the hero logo can toggle ja <-> en.
  assert.deepEqual(pickLogoVariants(logos, { preferJapanese: true }), {
    logo: 'https://image.tmdb.org/t/p/w500/ja-best.png',
    altLogo: 'https://image.tmdb.org/t/p/w500/en-best.png',
    logoLang: 'ja',
    altLogoLang: 'en'
  })
  assert.deepEqual(pickLogoVariants(logos, { preferJapanese: false }), {
    logo: 'https://image.tmdb.org/t/p/w500/en-best.png',
    altLogo: 'https://image.tmdb.org/t/p/w500/ja-best.png',
    logoLang: 'en',
    altLogoLang: 'ja'
  })
}

// Title language preference follows settings.titleLang (unsigned) and AniList userPreferred (signed in).
{
  assert.equal(prefersJapaneseTitle([], { signedIn: false, titleLang: 'romaji' }), true)
  assert.equal(prefersJapaneseTitle([], { signedIn: false, titleLang: 'english' }), false)
  assert.equal(
    prefersJapaneseTitle([{ title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", userPreferred: 'Sousou no Frieren' } }], { signedIn: true }),
    true
  )
  assert.equal(
    prefersJapaneseTitle([{ title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", userPreferred: "Frieren: Beyond Journey's End" } }], { signedIn: true }),
    false
  )
}

// Explicit logo language preference overrides title language; unset falls back to title language.
{
  assert.equal(prefersJapaneseLogo([], { logoLang: 'japanese', titleLang: 'english' }), true)
  assert.equal(prefersJapaneseLogo([], { logoLang: 'english', titleLang: 'romaji' }), false)
  assert.equal(
    prefersJapaneseLogo([{ title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", userPreferred: "Frieren: Beyond Journey's End" } }], { logoLang: 'japanese', signedIn: true }),
    true
  )
  assert.equal(
    prefersJapaneseLogo([{ title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", userPreferred: 'Sousou no Frieren' } }], { logoLang: 'english', signedIn: true }),
    false
  )
  assert.equal(prefersJapaneseLogo([], { logoLang: '', titleLang: 'english' }), false)
  assert.equal(prefersJapaneseLogo([], { logoLang: '', titleLang: 'romaji' }), true)
}

// Hero logo display state: never flashes fallback text while artwork lookup or image preload is in flight;
// falls back to text only on phone layout, missing id, or true failure (no available / all failed logos).
{
  assert.equal(resolveHeroLogoState({ showLogos: false, mediaId: 1, artworkSettled: false }), 'fallback', 'phone layout immediately uses text title')
  assert.equal(resolveHeroLogoState({ showLogos: true, mediaId: null, artworkSettled: false }), 'fallback', 'missing media id uses text title')
  assert.equal(resolveHeroLogoState({ showLogos: true, mediaId: 1, artworkSettled: false, displayedLogoUrl: null, targetLogoUrl: null }), 'loading', 'waiting for artwork lookup must not flash text title')
  assert.equal(resolveHeroLogoState({ showLogos: true, mediaId: 1, artworkSettled: true, displayedLogoUrl: null, targetLogoUrl: 'https://img/logo.png', failedLogos: new Set() }), 'loading', 'waiting for image preload must not flash text title')
  assert.equal(resolveHeroLogoState({ showLogos: true, mediaId: 1, artworkSettled: true, displayedLogoUrl: 'https://img/logo.png', targetLogoUrl: 'https://img/logo.png', failedLogos: new Set() }), 'logo', 'ready logo renders logo')
  assert.equal(resolveHeroLogoState({ showLogos: true, mediaId: 1, artworkSettled: true, displayedLogoUrl: null, targetLogoUrl: null, failedLogos: new Set() }), 'fallback', 'settled artwork with no logo falls back to text title')
  assert.equal(resolveHeroLogoState({ showLogos: true, mediaId: 1, artworkSettled: true, displayedLogoUrl: null, targetLogoUrl: 'https://img/logo.png', failedLogos: new Set(['https://img/logo.png']) }), 'fallback', 'failed target logo falls back to text title')
}

// Backdrop selection: prefers textless (iso_639_1: null) HD 16:9 backdrop over titled or low-res ones.
{
  const backdrops = [
    { file_path: 'https://image.tmdb.org/t/p/original/titled.jpg', iso_639_1: 'en', width: 3840, aspect_ratio: 1.778, vote_average: 10, vote_count: 10 },
    { file_path: 'https://image.tmdb.org/t/p/original/sd.jpg', iso_639_1: null, width: 780, aspect_ratio: 1.778, vote_average: 10, vote_count: 10 },
    { file_path: 'https://image.tmdb.org/t/p/original/clean-hd.jpg', iso_639_1: null, width: 1920, aspect_ratio: 1.778, vote_average: 8.5, vote_count: 5 }
  ]
  assert.equal(pickBestBackdrop(backdrops), 'https://image.tmdb.org/t/p/w1280/clean-hd.jpg')
}

// TVDB fallback extraction from ani.zip mappings.
{
  const tvdb = tvdbArtworkFromMappings({
    images: [
      { coverType: 'Banner', url: 'https://artworks.thetvdb.com/banner.jpg' },
      { coverType: 'Fanart', url: 'https://artworks.thetvdb.com/fanart.jpg' },
      { coverType: 'Clearlogo', url: 'https://artworks.thetvdb.com/logo.png' }
    ]
  })
  assert.deepEqual(tvdb, { logo: 'https://artworks.thetvdb.com/logo.png', backdrop: 'https://artworks.thetvdb.com/fanart.jpg' })
}

// Primary Worker URL includes seasonal search hints; fallback omits hints.
{
  const media = { id: 154587, title: { romaji: 'Sousou no Frieren' }, seasonYear: 2023, format: 'TV' }
  const primary = buildArtworkQueryUrl(PRIMARY_ARTWORK_URL, media, { includeHints: true })
  assert.ok(primary.startsWith(`${PRIMARY_ARTWORK_URL}?`))
  assert.ok(primary.includes('anilist_id=154587'))
  assert.ok(primary.includes('title=Sousou+no+Frieren'))
  assert.ok(primary.includes('year=2023'))
  assert.ok(primary.includes('format=TV'))

  const fallback = buildArtworkQueryUrl(FALLBACK_TMDB_IMAGES_URL, media, { includeHints: false })
  assert.equal(fallback, `${FALLBACK_TMDB_IMAGES_URL}?anilist_id=154587`)
}

// Primary Worker failure cleanly falls back to api.ani.zip.
{
  const seen = []
  const mockFetch = async (url) => {
    seen.push(url)
    if (url.startsWith(PRIMARY_ARTWORK_URL)) return new Response('err', { status: 502 })
    return new Response(JSON.stringify({
      logos: [{ file_path: 'https://image.tmdb.org/t/p/original/fallback-logo.png', iso_639_1: 'en', aspect_ratio: 2.2, vote_average: 9, vote_count: 4 }],
      backdrops: [{ file_path: 'https://image.tmdb.org/t/p/original/fallback-bg.jpg', iso_639_1: null, width: 1920, aspect_ratio: 1.778, vote_average: 8, vote_count: 2 }]
    }), { status: 200 })
  }
  const art = await getHeroArtwork({ id: 154587, title: { romaji: 'Sousou no Frieren' } }, { fetchImpl: mockFetch })
  assert.equal(seen.length, 2)
  assert.ok(seen[0].startsWith(PRIMARY_ARTWORK_URL))
  assert.ok(seen[1].startsWith(FALLBACK_TMDB_IMAGES_URL))
  assert.equal(art.logo, 'https://image.tmdb.org/t/p/w500/fallback-logo.png')
  assert.equal(art.backdrop, 'https://image.tmdb.org/t/p/w1280/fallback-bg.jpg')
  assert.equal(art.tmdbBackdrop, 'https://image.tmdb.org/t/p/w1280/fallback-bg.jpg')
  assert.equal(art.tvdbBackdrop, null)
}

// Hero backdrop fallback order for 16:9 split stage: TMDB -> TVDB -> AniList bannerImage -> YouTube trailer -> AniList cover -> placeholder.
{
  const full = buildHeroBackdropImages(
    {
      bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/1.jpg',
      trailer: { id: 'abc123' },
      coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/1.jpg' }
    },
    {
      tmdbBackdrop: 'https://image.tmdb.org/t/p/w1280/tmdb.jpg',
      tvdbBackdrop: 'https://artworks.thetvdb.com/fanart.jpg'
    }
  )
  assert.deepEqual(full, [
    'https://image.tmdb.org/t/p/w1280/tmdb.jpg',
    'https://artworks.thetvdb.com/fanart.jpg',
    'https://s4.anilist.co/file/anilistcdn/media/anime/banner/1.jpg',
    'https://i.ytimg.com/vi/abc123/maxresdefault.jpg',
    'https://i.ytimg.com/vi/abc123/hqdefault.jpg',
    'https://s4.anilist.co/file/anilistcdn/media/anime/cover/1.jpg',
    './no_image_banner.jpg'
  ])

  // Missing TMDB falls cleanly to TVDB -> AniList banner -> cover -> placeholder.
  const noTmdb = buildHeroBackdropImages(
    {
      bannerImage: 'https://s4.anilist.co/banner.jpg',
      coverImage: { extraLarge: 'https://s4.anilist.co/cover.jpg' }
    },
    { tmdbBackdrop: null, tvdbBackdrop: 'https://artworks.thetvdb.com/fanart.jpg' }
  )
  assert.deepEqual(noTmdb, [
    'https://artworks.thetvdb.com/fanart.jpg',
    'https://s4.anilist.co/banner.jpg',
    'https://s4.anilist.co/cover.jpg',
    './no_image_banner.jpg'
  ])
}

// Multi-backdrop ranking + side-padding detector skips baked-in black/solid sidebars while keeping real dark night scenes.
{
  const makeRgba = (w, h, fn) => {
    const out = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [r, g, b] = fn(x, y)
        const i = (y * w + x) * 4
        out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 255
      }
    }
    return out
  }

  // Baked-in black vignette on the right edge (like TMDB #1 for AniList 207191) -> padded.
  const blackRight = makeRgba(64, 36, (x, y) => x >= 56 ? [1, 1, 2] : [(x * 7 + y * 5) % 220 + 25, (x * 3 + y * 11) % 200 + 30, 140])
  assert.equal(hasSidePadding(blackRight, 64, 36), true, 'black right bar should be flagged')

  // Flat solid pastel matte on the left edge -> padded.
  const flatLeft = makeRgba(64, 36, (x, y) => x < 16 ? [216, 229, 238] : [(x * 9 + y * 6) % 200 + 30, (x * 5 + y * 7) % 190 + 30, 120])
  assert.equal(hasSidePadding(flatLeft, 64, 36), true, 'solid colour left matte should be flagged')

  // Real textured dark night sky -> NOT padded.
  const nightScene = makeRgba(64, 36, (x, y) => [
    15 + ((x * 13 + y * 7) % 38),
    18 + ((x * 11 + y * 9) % 42),
    24 + ((x * 17 + y * 5) % 55)
  ])
  assert.equal(hasSidePadding(nightScene, 64, 36), false, 'textured dark night scene must not be flagged')

  // Full-bleed colourful artwork -> NOT padded.
  const fullBleed = makeRgba(64, 36, (x, y) => [
    60 + ((x * 19 + y * 11) % 180),
    50 + ((x * 7 + y * 23) % 180),
    70 + ((x * 13 + y * 17) % 170)
  ])
  assert.equal(hasSidePadding(fullBleed, 64, 36), false, 'full-bleed artwork must not be flagged')

  // getHeroArtwork promotes the first unpadded TMDB candidate and demotes padded ones behind AniList bannerImage.
  const mockFetch = async () => new Response(JSON.stringify({
    logos: [{ file_path: 'https://image.tmdb.org/t/p/original/logo.png', iso_639_1: 'en', aspect_ratio: 2.2, vote_average: 9, vote_count: 3 }],
    backdrops: [
      { file_path: 'https://image.tmdb.org/t/p/original/padded-4k.jpg', iso_639_1: null, width: 3840, aspect_ratio: 1.778, vote_average: 5, vote_count: 2 },
      { file_path: 'https://image.tmdb.org/t/p/original/clean-hd.jpg', iso_639_1: null, width: 1920, aspect_ratio: 1.778, vote_average: 5, vote_count: 2 }
    ]
  }), { status: 200 })

  const ranked = pickBestBackdrops([
    { file_path: 'https://image.tmdb.org/t/p/original/padded-4k.jpg', iso_639_1: null, width: 3840, aspect_ratio: 1.778, vote_average: 5, vote_count: 2 },
    { file_path: 'https://image.tmdb.org/t/p/original/clean-hd.jpg', iso_639_1: null, width: 1920, aspect_ratio: 1.778, vote_average: 5, vote_count: 2 }
  ])
  assert.deepEqual(ranked, [
    'https://image.tmdb.org/t/p/w1280/padded-4k.jpg',
    'https://image.tmdb.org/t/p/w1280/clean-hd.jpg'
  ])

  const art = await getHeroArtwork(
    { id: 207191, title: { romaji: 'Witch' } },
    { fetchImpl: mockFetch, isPadded: (u) => u.includes('padded-4k') }
  )
  assert.equal(art.tmdbBackdrop, 'https://image.tmdb.org/t/p/w1280/clean-hd.jpg')
  assert.deepEqual(art.tmdbBackdrops, ['https://image.tmdb.org/t/p/w1280/clean-hd.jpg'])
  assert.deepEqual(art.paddedTmdbBackdrops, ['https://image.tmdb.org/t/p/w1280/padded-4k.jpg'])

  const ordered = buildHeroBackdropImages({ bannerImage: 'https://s4.anilist.co/banner.jpg' }, art)
  assert.deepEqual(ordered, [
    'https://image.tmdb.org/t/p/w1280/clean-hd.jpg',
    'https://s4.anilist.co/banner.jpg',
    'https://image.tmdb.org/t/p/w1280/padded-4k.jpg',
    './no_image_banner.jpg'
  ])
}

// Logo visual-area height equalization (used during preload so uncached logos never jump from a guessed height).
{
  assert.equal(computeLogoHeightRem(500, 250), 19.8)
  assert.equal(computeLogoHeightRem(500, 100), 9.52, 'wide wordmarks clamp cleanly to editorial column width')
  assert.equal(computeLogoHeightRem(0, 100), null)
  assert.equal(computeLogoHeightRem(NaN, 100), null)
}

// Logo tooltip lines: bold Japanese + normal English, deduplicated, no click-to-switch hint.
{
  assert.deepEqual(
    buildLogoTooltipLines({
      title: {
        romaji: 'Shinja Zero no Megami-sama to Hajimeru Isekai Kouryaku',
        english: 'Full Clearing Another World under a Goddess with Zero Believers',
        native: '信者ゼロの女神サマと始める異世界攻略'
      }
    }),
    [
      { text: 'Shinja Zero no Megami-sama to Hajimeru Isekai Kouryaku', bold: true },
      { text: 'Full Clearing Another World under a Goddess with Zero Believers', bold: false }
    ]
  )
  assert.deepEqual(
    buildLogoTooltipLines({ title: { romaji: 'One Piece', english: 'ONE PIECE' } }),
    [{ text: 'One Piece', bold: true }],
    'identical Japanese/English titles are not duplicated'
  )
  assert.deepEqual(
    buildLogoTooltipLines({ title: { romaji: 'Sousou no Frieren', english: null } }),
    [{ text: 'Sousou no Frieren', bold: true }]
  )
  assert.deepEqual(
    buildLogoTooltipLines({ title: { english: 'English Only Show' } }),
    [{ text: 'English Only Show', bold: false }]
  )
  assert.deepEqual(
    buildLogoTooltipLines({}, 'Fallback Title'),
    [{ text: 'Fallback Title', bold: false }]
  )
}

// Dark-on-dark logo detection, selective dark-ink lift, and readable-candidate preference.
{
  const makeLogo = (w, h, fn) => {
    const out = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [r, g, b, a] = fn(x, y)
        const i = (y * w + x) * 4
        out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a
      }
    }
    return out
  }

  // 1. Pure black strokes on transparent -> flagged dark.
  const pureBlack = makeLogo(48, 24, (x, y) => (x >= 4 && x < 44 && y >= 6 && y < 18) ? [5, 5, 6, 255] : [0, 0, 0, 0])
  assert.equal(isDarkLogo(pureBlack, 48, 24), true, 'pure black logo must be flagged')

  // 2. Black text + magenta kanji accent (like Reincarnated as a Sword JA #1) -> flagged dark.
  const blackAndMagenta = makeLogo(64, 24, (x, y) => {
    if (y < 6 || y >= 18) return [0, 0, 0, 0]
    if (x >= 4 && x < 40) return [8, 8, 10, 255] // black wordmark
    if (x >= 46 && x < 60) return [165, 58, 104, 255] // magenta accent
    return [0, 0, 0, 0]
  })
  assert.equal(isDarkLogo(blackAndMagenta, 64, 24), true, 'black text with coloured accent must be flagged')

  // 3. Dark navy monochrome logo blending into #17191c -> flagged dark.
  const darkNavy = makeLogo(48, 24, (x, y) => (x >= 6 && x < 42 && y >= 6 && y < 18) ? [10, 14, 52, 255] : [0, 0, 0, 0])
  assert.equal(isDarkLogo(darkNavy, 48, 24), true, 'dark navy monochrome logo must be flagged')

  // 4. Black fill with bright yellow outline (like Jujutsu Kaisen) -> NOT flagged.
  const yellowOutlined = makeLogo(48, 24, (x, y) => {
    if (x < 6 || x >= 42 || y < 5 || y >= 19) return [0, 0, 0, 0]
    if (x === 6 || x === 41 || y === 5 || y === 18) return [230, 200, 60, 255]
    return [6, 6, 8, 255]
  })
  assert.equal(isDarkLogo(yellowOutlined, 48, 24), false, 'bright-outlined dark logo must not be flagged')

  // 5. White letters with a thin black outer stroke (like FMAB) -> NOT flagged.
  const blackStrokedWhite = makeLogo(48, 24, (x, y) => {
    if (x < 6 || x >= 42 || y < 6 || y >= 18) return [0, 0, 0, 0]
    if (x <= 7 || x >= 40 || y <= 7 || y >= 16) return [5, 5, 5, 255]
    return [245, 245, 245, 255]
  })
  assert.equal(isDarkLogo(blackStrokedWhite, 48, 24), false, 'white logo with black outer stroke must not be flagged')

  // 6. Vivid crimson red logo (like Dandadan: low Rec.709 Y, high RGB contrast) -> NOT flagged.
  const vividRed = makeLogo(48, 24, (x, y) => (x >= 4 && x < 44 && y >= 6 && y < 18) ? [200, 12, 12, 255] : [0, 0, 0, 0])
  assert.equal(isDarkLogo(vividRed, 48, 24), false, 'vivid red logo must not be flagged')

  // 7. Crisp white logo -> NOT flagged.
  const whiteLogo = makeLogo(48, 24, (x, y) => (x >= 4 && x < 44 && y >= 6 && y < 18) ? [245, 245, 245, 255] : [0, 0, 0, 0])
  assert.equal(isDarkLogo(whiteLogo, 48, 24), false, 'white logo must not be flagged')

  // 8. Thin black strokes alongside dominant bright artwork (e.g. FX戦士 above pink くるみちゃん, plus a
  // detached black glyph beside a tiny blue accent bar) -> flagged dark, and masked lift fixes ALL black
  // strokes without touching the bright artwork.
  const thinDarkWithBright = makeLogo(120, 60, (x, y) => {
    // Thin black top line (small area, large silhouette edge)
    if (y >= 4 && y < 7 && x >= 12 && x < 108 && (x % 16) < 12) return [4, 4, 5, 255]
    // Large dominant pink wordmark in middle
    if (y >= 16 && y < 44 && x >= 8 && x < 112) return [245, 100, 125, 255]
    // Small bright blue bar beside a detached black glyph at bottom (gap = 2px)
    if (y >= 50 && y < 56 && x >= 20 && x < 23) return [0, 170, 235, 255]
    if (y >= 50 && y < 56 && x >= 25 && x < 28) return [5, 5, 5, 255]
    return [0, 0, 0, 0]
  })
  const thinRes = analyzeDarkLogo(thinDarkWithBright, 120, 60, { buildMask: true })
  assert.equal(thinRes.isDark, true, 'thin black text paired with dominant bright wordmark must be flagged')
  assert.ok(thinRes.liftMask, 'liftMask should be built when flagged')
  liftDarkLogoPixels(thinDarkWithBright, thinRes.liftMask)
  const pxAt = (buf, w, x, y) => {
    const i = (y * w + x) * 4
    return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
  }
  assert.ok(pxAt(thinDarkWithBright, 120, 16, 5)[0] >= 220, 'thin top black stroke lifts to off-white')
  assert.ok(pxAt(thinDarkWithBright, 120, 26, 52)[0] >= 220, 'detached black glyph next to accent bar lifts too')
  assert.deepEqual(pxAt(thinDarkWithBright, 120, 50, 30), [245, 100, 125, 255], 'pink wordmark stays untouched')
  assert.deepEqual(pxAt(thinDarkWithBright, 120, 21, 52), [0, 170, 235, 255], 'blue accent bar stays untouched')

  // 9. Mixed logo: black kanji inside a white box + standalone black subtitle on transparency.
  // Must flag the logo AND lift ONLY the standalone black subtitle while keeping black-on-white kanji dark.
  const boxedAndStandalone = makeLogo(120, 60, (x, y) => {
    // White box on right half containing black kanji inside
    if (x >= 44 && x < 114 && y >= 8 && y < 52) {
      if (x >= 56 && x < 100 && y >= 18 && y < 42) return [5, 5, 5, 255]
      return [250, 250, 250, 255]
    }
    // Standalone thin black subtitle lines on left touching transparency
    if (x >= 4 && x < 34 && ((y >= 16 && y < 19) || (y >= 26 && y < 29) || (y >= 36 && y < 39))) {
      return [5, 5, 5, 255]
    }
    return [0, 0, 0, 0]
  })
  const mixedRes = analyzeDarkLogo(boxedAndStandalone, 120, 60, { buildMask: true })
  assert.equal(mixedRes.isDark, true, 'standalone black subtitle alongside boxed kanji must be flagged')
  liftDarkLogoPixels(boxedAndStandalone, mixedRes.liftMask)
  assert.ok(pxAt(boxedAndStandalone, 120, 16, 17)[0] >= 220, 'standalone black subtitle lifts to off-white')
  assert.deepEqual(pxAt(boxedAndStandalone, 120, 75, 30), [5, 5, 5, 255], 'black kanji inside white box stays dark')

  // Selective dark-ink lift: flips black ink (and dark subpixel noise) to crisp off-white, preserves magenta/white/alpha, lifts dark navy preserving blue hue.
  const sample = new Uint8ClampedArray([
    0, 0, 0, 255, // pure black -> ~242,242,242
    165, 58, 104, 255, // magenta accent -> untouched
    250, 250, 250, 255, // white -> untouched
    10, 14, 52, 200, // dark navy -> lifted blue, alpha preserved
    20, 4, 8, 255, // dark near-black compression tint -> clean off-white, never amplified red
    0, 0, 0, 0 // transparent -> untouched
  ])
  liftDarkLogoPixels(sample)
  assert.deepEqual([...sample.slice(0, 4)], [242, 242, 242, 255], 'pure black ink flips to crisp off-white')
  assert.deepEqual([...sample.slice(4, 8)], [165, 58, 104, 255], 'saturated magenta accent stays untouched')
  assert.deepEqual([...sample.slice(8, 12)], [250, 250, 250, 255], 'white pixels stay untouched')
  assert.ok(sample[14] > 100 && sample[14] > sample[12] * 2, 'dark navy lifts while keeping blue hue')
  assert.equal(sample[15], 200, 'alpha channel stays untouched')
  assert.ok(sample[16] >= 210 && sample[17] >= 210 && sample[18] >= 210, 'dark near-black noise flips cleanly to off-white')
  assert.deepEqual([...sample.slice(20, 24)], [0, 0, 0, 0], 'transparent pixels stay untouched')

  // Candidate lists + getHeroArtwork: skips dark #1 logo when a readable #2 exists in the same language,
  // and keeps #1 if every candidate is dark (so the banner lifts it in place).
  const candidateLogos = [
    { file_path: 'https://image.tmdb.org/t/p/original/ja-dark.png', iso_639_1: 'ja', aspect_ratio: 2.1, vote_average: 5, vote_count: 2 },
    { file_path: 'https://image.tmdb.org/t/p/original/ja-bright.png', iso_639_1: 'ja', aspect_ratio: 2.0, vote_average: 0, vote_count: 0 },
    { file_path: 'https://image.tmdb.org/t/p/original/en-dark.png', iso_639_1: 'en', aspect_ratio: 2.3, vote_average: 4, vote_count: 2 },
    { file_path: 'https://image.tmdb.org/t/p/original/en-bright.png', iso_639_1: 'en', aspect_ratio: 2.3, vote_average: 4, vote_count: 1 }
  ]
  assert.deepEqual(pickLogoCandidateLists(candidateLogos, { preferJapanese: true }), {
    primaryCandidates: [
      'https://image.tmdb.org/t/p/w500/ja-dark.png',
      'https://image.tmdb.org/t/p/w500/ja-bright.png'
    ],
    altCandidates: [
      'https://image.tmdb.org/t/p/w500/en-dark.png',
      'https://image.tmdb.org/t/p/w500/en-bright.png'
    ],
    logoLang: 'ja',
    altLogoLang: 'en'
  })

  const mockFetch = async () => new Response(JSON.stringify({ logos: candidateLogos, backdrops: [] }), { status: 200 })
  const pickedReadable = await getHeroArtwork(
    { id: 139587, title: { romaji: 'Tensei Shitara Ken Deshita' } },
    { preferJapanese: true, fetchImpl: mockFetch, isDarkLogo: (u) => u.includes('-dark') }
  )
  assert.equal(pickedReadable.logo, 'https://image.tmdb.org/t/p/w500/ja-bright.png')
  assert.equal(pickedReadable.altLogo, 'https://image.tmdb.org/t/p/w500/en-bright.png')

  const allDark = await getHeroArtwork(
    { id: 139587, title: { romaji: 'Tensei Shitara Ken Deshita' } },
    { preferJapanese: true, fetchImpl: mockFetch, isDarkLogo: () => true }
  )
  assert.equal(allDark.logo, 'https://image.tmdb.org/t/p/w500/ja-dark.png', 'falls back to top candidate when all are dark')

  // Phone layout (`includeLogos: false`): skips logo selection, darkness probing, and TVDB mapping fallback when backdrop exists.
  let logoProbeCount = 0
  let mappingCalls = 0
  const phoneMockFetch = async () => new Response(JSON.stringify({
    logos: candidateLogos,
    backdrops: [{ file_path: 'https://image.tmdb.org/t/p/original/phone-bg.jpg', iso_639_1: null, width: 1920, aspect_ratio: 1.778, vote_average: 9, vote_count: 5 }]
  }), { status: 200 })
  const phoneArt = await getHeroArtwork(
    { id: 139588, title: { romaji: 'Phone Show' } },
    {
      includeLogos: false,
      fetchImpl: phoneMockFetch,
      isDarkLogo: () => { logoProbeCount++; return false },
      getMappings: async () => { mappingCalls++; return { images: [{ coverType: 'Clearlogo', url: 'https://artworks.thetvdb.com/logo.png' }] } }
    }
  )
  assert.equal(phoneArt.logo, null)
  assert.equal(phoneArt.altLogo, null)
  assert.equal(phoneArt.logoLang, null)
  assert.equal(phoneArt.altLogoLang, null)
  assert.equal(phoneArt.tmdbBackdrop, 'https://image.tmdb.org/t/p/w1280/phone-bg.jpg')
  assert.equal(logoProbeCount, 0, 'includeLogos: false must not probe logo darkness')
  assert.equal(mappingCalls, 0, 'includeLogos: false must not query TVDB mappings when TMDB backdrop exists')
}

// Primary failed + fallback returned empty 200: uses short fail cooldown (NOT 6h cache), and dual 404 enters cooldown.
{
  const savedFetch = globalThis.fetch
  const realNow = Date.now
  try {
    let calls = 0
    globalThis.fetch = async (url) => {
      calls++
      if (String(url).startsWith(PRIMARY_ARTWORK_URL)) return new Response('err', { status: 502 })
      return new Response(JSON.stringify({ logos: [], backdrops: [] }), { status: 200 })
    }
    const res1 = await getHeroArtwork({ id: 910001, title: { romaji: 'Empty Fallback' } })
    assert.equal(res1.logo, null)
    assert.equal(calls, 2)
    // Immediate retry during 5-min cooldown makes 0 requests.
    const res2 = await getHeroArtwork({ id: 910001, title: { romaji: 'Empty Fallback' } })
    assert.equal(res2.logo, null)
    assert.equal(calls, 2, 'short cooldown throttles immediate retries')

    // Advance Date.now past 5-min fail cooldown (but well under 6h cache TTL): must retry primary!
    Date.now = () => realNow() + 6 * 60 * 1000
    globalThis.fetch = async (url) => {
      calls++
      if (String(url).startsWith(PRIMARY_ARTWORK_URL)) {
        return new Response(JSON.stringify({
          logos: [{ file_path: 'https://image.tmdb.org/t/p/original/recovered.png', iso_639_1: 'en', aspect_ratio: 2.2, vote_average: 9, vote_count: 5 }],
          backdrops: []
        }), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
    const res3 = await getHeroArtwork({ id: 910001, title: { romaji: 'Empty Fallback' } })
    assert.equal(res3.logo, 'https://image.tmdb.org/t/p/w500/recovered.png', 'empty fallback after primary failure was NOT cached for 6h')
    assert.equal(calls, 3)

    // Dual 404 enters 15-min cooldown so immediate repeat makes 0 requests.
    Date.now = realNow
    let dual404Calls = 0
    globalThis.fetch = async () => { dual404Calls++; return new Response('', { status: 404 }) }
    await getHeroArtwork({ id: 910002, title: { romaji: 'Missing Everywhere' } })
    assert.equal(dual404Calls, 2)
    await getHeroArtwork({ id: 910002, title: { romaji: 'Missing Everywhere' } })
    assert.equal(dual404Calls, 2, 'dual 404 served from 15-min cooldown with 0 fetches')

    // Primary 200 empty + fallback 502: uses short fail cooldown (NOT 6h cache).
    let asymCalls = 0
    globalThis.fetch = async (url) => {
      asymCalls++
      if (String(url).startsWith(PRIMARY_ARTWORK_URL)) return new Response(JSON.stringify({ logos: [], backdrops: [] }), { status: 200 })
      return new Response('err', { status: 502 })
    }
    await getHeroArtwork({ id: 910003, title: { romaji: 'Primary Empty Fallback 502' } })
    assert.equal(asymCalls, 2)
    await getHeroArtwork({ id: 910003, title: { romaji: 'Primary Empty Fallback 502' } })
    assert.equal(asymCalls, 2, 'immediate retry throttled by 5-min cooldown')
    Date.now = () => realNow() + 6 * 60 * 1000
    globalThis.fetch = async (url) => {
      asymCalls++
      if (String(url).startsWith(PRIMARY_ARTWORK_URL)) return new Response(JSON.stringify({ logos: [], backdrops: [] }), { status: 200 })
      return new Response(JSON.stringify({
        logos: [{ file_path: 'https://image.tmdb.org/t/p/original/recovered-fb.png', iso_639_1: 'en', aspect_ratio: 2.2, vote_average: 9, vote_count: 5 }],
        backdrops: []
      }), { status: 200 })
    }
    const recoveredFb = await getHeroArtwork({ id: 910003, title: { romaji: 'Primary Empty Fallback 502' } })
    assert.equal(recoveredFb.logo, 'https://image.tmdb.org/t/p/w500/recovered-fb.png', 'primary-empty + fallback-502 was NOT cached for 6h')
    assert.equal(asymCalls, 4)
  } finally {
    Date.now = realNow
    globalThis.fetch = savedFetch
  }
}

console.log('hero-artwork selftest: PASS')
