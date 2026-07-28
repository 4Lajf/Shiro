import assert from 'node:assert/strict'
import { stripLanguageCodeBrackets } from './releaseTitleClean.js'

const sample =
  '[Erai-raws] Chi - Chikyuu no Undou ni Tsuite - 03 [1080p][Multiple Subtitle][ENG][POR-BR][SPA-LA][SPA][ARA][FRE][GER][ITA][JPN][POR][POL][DUT][NOB][FIN][TUR][SWE][GRE][HEB][RUM]'

const cleaned = stripLanguageCodeBrackets(sample)
assert.equal(
  cleaned,
  '[Erai-raws] Chi - Chikyuu no Undou ni Tsuite - 03 [1080p][Multiple Subtitle]'
)
assert.ok(!/\[ENG\]/.test(cleaned))
assert.ok(/\[1080p\]/.test(cleaned))
assert.ok(/Multiple Subtitle/.test(cleaned))

// Single short bracket must not be treated as a language dump
assert.equal(
  stripLanguageCodeBrackets('[ASW] Title - 02 [1080p]'),
  '[ASW] Title - 02 [1080p]'
)

assert.equal(
  stripLanguageCodeBrackets('Title [ENG] [SPA] [FRE]'),
  'Title'
)

console.log('releaseTitleClean.selftest: ok')
