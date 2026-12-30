import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BUNDLED_SUBTITLE_FONTS,
  BUNDLED_SUBTITLE_FONT_FILES,
  DEFAULT_MPV_SUBTITLE_FONT,
  DEFAULT_SUBTITLE_FONT_ID,
  bundledFontMenuValue,
  createBundledDesktopFontSetting,
  findBundledSubtitleFont,
  isBundledSubtitleFont,
  resolveMpvSubtitleFont,
  resolvePreviewFontFamily
} from './subtitleFonts.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const fontsDir = path.resolve(__dirname, '..', '..', 'public', 'subtitle-fonts')

// 1. All 8 built-in fonts have clean family-only labels (no weight suffixes or hints) and existing .ttf files.
assert.equal(BUNDLED_SUBTITLE_FONTS.length, 8)
for (const font of BUNDLED_SUBTITLE_FONTS) {
  assert.ok(font.id && font.label && font.mpvFont && font.cssFamily && font.regularFile)
  assert.ok(!/\b(Medium|SemiBold|Bold|Regular)\b/i.test(font.label), `label should omit weight suffix: ${font.label}`)
  assert.ok(!/[()]/.test(font.label), `label should omit parenthetical hints: ${font.label}`)
  assert.ok(fs.existsSync(path.join(fontsDir, font.regularFile)), `missing regular TTF: ${font.regularFile}`)
  if (font.italicFile) {
    assert.ok(fs.existsSync(path.join(fontsDir, font.italicFile)), `missing italic TTF: ${font.italicFile}`)
  }
}
assert.equal(BUNDLED_SUBTITLE_FONT_FILES.length, 15)

// 2. Lookups work by id, menu value, mpvFont, and display label.
assert.equal(findBundledSubtitleFont('gabarito')?.mpvFont, 'Gabarito Medium')
assert.equal(findBundledSubtitleFont(bundledFontMenuValue('plus-jakarta-sans'))?.mpvFont, 'Plus Jakarta Sans SemiBold')
assert.equal(findBundledSubtitleFont('Open Sans SemiBold')?.id, 'open-sans')
assert.equal(findBundledSubtitleFont('Atkinson Hyperlegible Next')?.mpvFont, 'Atkinson Hyperlegible Next SemiBold')
assert.equal(findBundledSubtitleFont('Gilroy-SemiBold'), null)

// 3. Desktop & Android mpv font resolution.
assert.equal(resolveMpvSubtitleFont({ isAndroid: false, font: null }), DEFAULT_MPV_SUBTITLE_FONT)
assert.equal(resolveMpvSubtitleFont({ isAndroid: true, androidSubtitleFont: '' }), DEFAULT_MPV_SUBTITLE_FONT)
assert.equal(resolveMpvSubtitleFont({ isAndroid: true, androidSubtitleFont: 'Gabarito Medium' }), 'Gabarito Medium')
assert.equal(resolveMpvSubtitleFont({ isAndroid: true, androidSubtitleFont: 'gabarito' }), 'Gabarito Medium')
assert.equal(resolveMpvSubtitleFont({ isAndroid: true, androidSubtitleFont: 'Gilroy-SemiBold' }), 'Gilroy-SemiBold')

const desktopGabarito = createBundledDesktopFontSetting('gabarito')
assert.deepEqual(desktopGabarito, {
  bundledId: 'gabarito',
  name: 'Gabarito Medium',
  family: 'Gabarito Medium',
  value: 'gabarito'
})
assert.equal(createBundledDesktopFontSetting(DEFAULT_SUBTITLE_FONT_ID), null)
assert.equal(isBundledSubtitleFont(desktopGabarito), true)
assert.equal(isBundledSubtitleFont({ name: 'Gilroy-SemiBold', family: 'Gilroy', value: 'Gilroy-SemiBold' }), false)
assert.equal(resolveMpvSubtitleFont({ isAndroid: false, font: desktopGabarito }), 'Gabarito Medium')
assert.equal(
  resolveMpvSubtitleFont({ isAndroid: false, font: { name: 'Gilroy-SemiBold', family: 'Gilroy', value: 'Gilroy-SemiBold' } }),
  'Gilroy'
)

// 4. Preview CSS font-family resolution.
assert.equal(resolvePreviewFontFamily({ isAndroid: false, font: null }), "'ShiroSub-Roboto', sans-serif")
assert.equal(resolvePreviewFontFamily({ isAndroid: false, font: desktopGabarito }), "'ShiroSub-Gabarito', sans-serif")
assert.equal(
  resolvePreviewFontFamily({ isAndroid: false, font: { name: 'Gilroy-SemiBold', family: 'Gilroy' } }),
  "'lfa-Gilroy-SemiBold', sans-serif"
)
assert.equal(resolvePreviewFontFamily({ isAndroid: true, androidSubtitleFont: 'Nunito SemiBold' }), "'ShiroSub-Nunito', sans-serif")
assert.equal(resolvePreviewFontFamily({ isAndroid: true, androidSubtitleFont: 'Gilroy-SemiBold' }), 'sans-serif')

console.log('subtitleFonts.selftest.mjs passed')
