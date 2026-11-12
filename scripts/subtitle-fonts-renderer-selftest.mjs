// What the app hands the subtitle renderer as its fonts, from the app's own subtitle code (common/modules/subtitles.js) with a
// stand-in for the renderer that keeps what it is given: every font address is a full one beside the app's page. The look on
// the packaged app (2026-11-12) saw the renderer's worker ask for file:///D:/Roboto.ttf at every playback: one of the two lists
// it is given still said '/Roboto.ttf' after the first fix.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/subtitle-fonts-renderer-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
// The renderer (jassub 1.8.8, dist/jassub.es.js): a class made with one options object; `fonts` are fetched at start and
// `availableFonts` when a subtitle names one. Both are read by its worker against the worker's own base.
const renderer = stub(`export default class JASSUB { constructor (options) { globalThis.__renderer = { options } } setDefaultFont (name) { globalThis.__renderer.defaultFont = name } addFont () {} destroy () {} }`)
register(stub(`export async function resolve (specifier, context, next) { return specifier === 'jassub' ? { shortCircuit: true, url: ${JSON.stringify(renderer)} } : next(specifier, context) }`))

const PAGE = 'file:///D:/Apps/Shiru/resources/app.asar/build/app.html'
globalThis.document = { baseURI: PAGE, addEventListener () {}, removeEventListener () {} }
// (The test hooks make `window` the global object; the app's clipboard helper listens on it when it loads.)
globalThis.addEventListener ??= () => {}
globalThis.removeEventListener ??= () => {}
const { default: Subtitles } = await import('../common/modules/subtitles.js')

const video = { addEventListener () {}, removeEventListener () {} }
const subtitles = new Subtitles(video, [{ name: 'Show - 01.mkv' }], { name: 'Show - 01.mkv' }, () => {})
subtitles.initSubtitleRenderer()
const { options } = globalThis.__renderer
const beside = 'file:///D:/Apps/Shiru/resources/app.asar/build/'
// The fonts fetched at start, and the ones fetched when a subtitle names them.
assert.deepEqual(options.fonts, [beside + 'Roboto.ttf', beside + 'NotoSansCJK.otf'])
assert.deepEqual(options.availableFonts, { 'roboto medium': beside + 'Roboto.ttf', 'noto sans cjk regular': beside + 'NotoSansCJK.otf' })
// Whatever base the worker reads them against, it asks for those files: never the drive's root.
for (const base of ['file:///D:/', 'blob:file:///2f1c0a52-0d7e-4c1e-9b0a-0d2a6b1f7f10', beside + '93a7fa81b6182f847636.js']) {
  for (const font of [...options.fonts, ...Object.values(options.availableFonts)]) {
    assert.equal(new URL(font, base).href, font, `${font} read against ${base}`)
    assert.notEqual(new URL(font, base).href, 'file:///D:/Roboto.ttf')
  }
}
// The font a subtitle falls back on is one of those offered.
assert.ok(Object.keys(options.availableFonts).includes(options.fallbackFont), `the fallback font "${options.fallbackFont}" is offered`)
console.log('subtitle-fonts-renderer selftest: ok')
process.exit(0)
