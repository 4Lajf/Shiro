import assert from 'node:assert/strict'
import { altMediaTitle } from './mediaQuery.js'

const sample = {
  title: {
    english: 'The Laid-Off Cheat-Granting Mage Enjoys a Second Lease on Life',
    romaji: 'Tsuihou Sareta Cheat Fuyo Majutsushi wa Kimama na Second Life wo Ouka Suru.',
    native: '追放されたチート付与魔術師は気ままなセカンドライフを謳歌する。',
    userPreferred: 'Tsuihou Sareta Cheat Fuyo Majutsushi wa Kimama na Second Life wo Ouka Suru.'
  }
}

// Signed out, Romaji main -> English alt (never native)
assert.equal(
  altMediaTitle(sample, { signedIn: false, titleLang: 'romaji', shownTitle: sample.title.romaji }),
  sample.title.english
)

// Signed out, English main -> Romaji alt (never native)
assert.equal(
  altMediaTitle(sample, { signedIn: false, titleLang: 'english', shownTitle: sample.title.english }),
  sample.title.romaji
)

// Signed in with userPreferred = English -> Romaji alt
assert.equal(
  altMediaTitle({ title: { ...sample.title, userPreferred: sample.title.english } }, { signedIn: true, titleLang: 'english', shownTitle: sample.title.english }),
  sample.title.romaji
)

// Signed in with userPreferred = Native -> still returns Romaji/English only, never native
const nativePref = altMediaTitle({ title: { ...sample.title, userPreferred: sample.title.native } }, { signedIn: true, titleLang: 'romaji', shownTitle: sample.title.native })
assert.ok(nativePref === sample.title.romaji || nativePref === sample.title.english)
assert.notEqual(nativePref, sample.title.native)

// When English === Romaji (e.g. "Black Clover"), alt title is null (no fallback to native)
const sameTitle = {
  title: {
    english: 'Black Clover',
    romaji: 'Black Clover',
    native: 'ブラッククローバー',
    userPreferred: 'Black Clover'
  }
}
assert.equal(altMediaTitle(sameTitle, { signedIn: false, titleLang: 'english', shownTitle: 'Black Clover' }), '')
assert.equal(altMediaTitle(sameTitle, { signedIn: false, titleLang: 'romaji', shownTitle: 'Black Clover' }), '')

// When English is missing, never falls back to native
const noEnglish = {
  title: {
    english: null,
    romaji: 'Sousou no Frieren',
    native: '葬送のフリーレン',
    userPreferred: 'Sousou no Frieren'
  }
}
assert.equal(altMediaTitle(noEnglish, { signedIn: false, titleLang: 'romaji', shownTitle: 'Sousou no Frieren' }), '')

console.log('altMediaTitle.selftest.mjs: all 7 cases passed')
