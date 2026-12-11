// Pure tests for Chinese anime (donghua) filtering rules.
// Run: node --experimental-default-type=module common/modules/anime/chineseFilter.selftest.mjs
import assert from 'node:assert/strict'
import {
  POPULAR_CN_MIN_POPULARITY,
  normalizeChineseAnimeMode,
  isChineseMedia,
  hasFullCgiTag,
  isPopularChineseMedia,
  shouldHideChineseAnime,
  filterChineseMediaList,
  filterChinesePageResponse
} from './chineseFilter.js'

const linkClick = {
  id: 126403,
  title: { english: 'Link Click' },
  countryOfOrigin: 'CN',
  popularity: 183234,
  tags: []
}

const toBeHeroX = {
  id: 156092,
  title: { english: 'To Be Hero X' },
  countryOfOrigin: 'CN',
  popularity: 133625,
  tags: [{ name: 'CGI', rank: 75 }]
}

const falseMemory = {
  id: 141953,
  title: { english: 'False Memory (2026)' },
  countryOfOrigin: 'CN',
  popularity: 22884,
  tags: []
}

const soulLandFullCgi = {
  id: 101920,
  title: { english: 'Soul Land' },
  countryOfOrigin: 'CN',
  popularity: 8750,
  tags: [{ name: 'Cultivation', rank: 100 }, { name: 'Full CGI', rank: 76 }]
}

const renegadeImmortal = {
  id: 137653,
  title: { english: 'Renegade Immortal' },
  countryOfOrigin: 'CN',
  popularity: 6981,
  tags: [{ name: 'Full CGI', rank: 66 }, { name: 'Cultivation', rank: 60 }]
}

const nicheUntaggedCn = {
  id: 185720,
  title: { romaji: 'Wan Jie Du Zun 3' },
  countryOfOrigin: 'CN',
  popularity: 273,
  tags: []
}

const japaneseShow = {
  id: 154587,
  title: { english: 'Frieren' },
  countryOfOrigin: 'JP',
  popularity: 500,
  tags: [{ name: 'Full CGI', rank: 80 }]
}

const koreanShow = {
  id: 151807,
  title: { english: 'Korean Show' },
  countryOfOrigin: 'KR',
  popularity: 400,
  tags: []
}

// 1. Mode normalization
assert.equal(normalizeChineseAnimeMode('all'), 'all')
assert.equal(normalizeChineseAnimeMode('popular'), 'popular')
assert.equal(normalizeChineseAnimeMode('hide'), 'hide')
assert.equal(normalizeChineseAnimeMode('bogus'), 'all')
assert.equal(normalizeChineseAnimeMode(undefined), 'all')

// 2. Origin & tag detection
assert.equal(isChineseMedia(linkClick), true)
assert.equal(isChineseMedia(japaneseShow), false)
assert.equal(isChineseMedia(koreanShow), false)
assert.equal(isChineseMedia({ id: 1 }), false)

assert.equal(hasFullCgiTag(soulLandFullCgi), true)
assert.equal(hasFullCgiTag(toBeHeroX), false) // mixed 'CGI' is not 'Full CGI'
assert.equal(hasFullCgiTag(falseMemory), false)

// 3. Popularity + Full CGI classification
assert.equal(POPULAR_CN_MIN_POPULARITY, 8000)
assert.equal(isPopularChineseMedia(linkClick), true)
assert.equal(isPopularChineseMedia(toBeHeroX), true)
assert.equal(isPopularChineseMedia(falseMemory), true)
assert.equal(isPopularChineseMedia(soulLandFullCgi), false) // Full CGI is excluded even above 8k
assert.equal(isPopularChineseMedia(renegadeImmortal), false)
assert.equal(isPopularChineseMedia(nicheUntaggedCn), false)

// 4. 'all' mode hides nothing
for (const m of [linkClick, toBeHeroX, falseMemory, soulLandFullCgi, renegadeImmortal, nicheUntaggedCn, japaneseShow, koreanShow]) {
  assert.equal(shouldHideChineseAnime(m, 'all'), false)
}

// 5. 'popular' mode keeps popular non-Full-CGI Chinese hits & all JP/KR, hides 3DCG & niche CN
assert.equal(shouldHideChineseAnime(linkClick, 'popular'), false)
assert.equal(shouldHideChineseAnime(toBeHeroX, 'popular'), false)
assert.equal(shouldHideChineseAnime(falseMemory, 'popular'), false)
assert.equal(shouldHideChineseAnime(japaneseShow, 'popular'), false)
assert.equal(shouldHideChineseAnime(koreanShow, 'popular'), false)
assert.equal(shouldHideChineseAnime(soulLandFullCgi, 'popular'), true)
assert.equal(shouldHideChineseAnime(renegadeImmortal, 'popular'), true)
assert.equal(shouldHideChineseAnime(nicheUntaggedCn, 'popular'), true)

// 6. 'hide' mode hides all Chinese anime from discovery, still keeps JP/KR
assert.equal(shouldHideChineseAnime(linkClick, 'hide'), true)
assert.equal(shouldHideChineseAnime(toBeHeroX, 'hide'), true)
assert.equal(shouldHideChineseAnime(falseMemory, 'hide'), true)
assert.equal(shouldHideChineseAnime(renegadeImmortal, 'hide'), true)
assert.equal(shouldHideChineseAnime(japaneseShow, 'hide'), false)
assert.equal(shouldHideChineseAnime(koreanShow, 'hide'), false)

// 7. No dead-ends: explicit title searches and shows already on the user's list stay visible
assert.equal(shouldHideChineseAnime(renegadeImmortal, 'popular', { explicitSearch: true }), false)
assert.equal(shouldHideChineseAnime(renegadeImmortal, 'hide', { explicitSearch: true }), false)
const onListDonghua = { ...renegadeImmortal, mediaListEntry: { status: 'CURRENT', progress: 5 } }
assert.equal(shouldHideChineseAnime(onListDonghua, 'popular'), false)
assert.equal(shouldHideChineseAnime(onListDonghua, 'hide'), false)
assert.equal(shouldHideChineseAnime(onListDonghua, 'hide', { allowOnList: false }), true)

// 8. Page response filtering returns a shallow copy without mutating cached data
const cachedResponse = {
  data: {
    Page: {
      pageInfo: { hasNextPage: true },
      media: [japaneseShow, linkClick, toBeHeroX, falseMemory, soulLandFullCgi, renegadeImmortal, nicheUntaggedCn]
    }
  }
}
const popularRes = filterChinesePageResponse(cachedResponse, 'popular')
assert.deepEqual(
  popularRes.data.Page.media.map((m) => m.id),
  [japaneseShow.id, linkClick.id, toBeHeroX.id, falseMemory.id]
)
assert.equal(cachedResponse.data.Page.media.length, 7, 'cached response is never mutated')

const allList = filterChineseMediaList(cachedResponse.data.Page.media, 'all')
assert.equal(allList, cachedResponse.data.Page.media)

console.log('chineseFilter selftest: PASS')
