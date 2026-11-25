// What the app hands the subtitle renderer as its fonts, from the app's own subtitle code (common/modules/player/subtitles.js) with a
// stand-in for the renderer that keeps what it is given: every font address is a full one beside the app's page. The look on
// the packaged app (2026-11-12) saw the renderer's worker ask for file:///D:/Roboto.ttf at every playback: one of the two lists
// it is given still said '/Roboto.ttf' after the first fix.
// Also verifies jassub v2 async renderer wiring (`ready`, `renderer.addFonts`, `renderer.setTrack`, `renderer.createEvent`).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/subtitle-fonts-renderer-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
// The renderer (jassub 2.x, dist/jassub.js): a class made with one options object; `fonts` are fetched at start and
// `availableFonts` when a subtitle names one. Remote worker methods live on `instance.renderer` after `await instance.ready`.
const renderer = stub(`export default class JASSUB {
  constructor (options) {
    this.calls = []
    this.renderer = {
      addFonts: async (urls) => { this.calls.push(['addFonts', urls]) },
      setTrack: async (content) => { this.calls.push(['setTrack', content]) },
      createEvent: async (ev) => { this.calls.push(['createEvent', ev]) }
    }
    this.ready = Promise.resolve()
    globalThis.__renderer = { options, calls: this.calls, instance: this }
  }
  async resize (...args) { this.calls.push(['resize', args]) }
  async destroy () { this.calls.push(['destroy']) }
}`)
register(stub(`export async function resolve (specifier, context, next) { return specifier === 'jassub' ? { shortCircuit: true, url: ${JSON.stringify(renderer)} } : next(specifier, context) }`))

const PAGE = 'file:///D:/Apps/Shiru/resources/app.asar/build/app.html'
globalThis.document = { baseURI: PAGE, addEventListener () {}, removeEventListener () {} }
// (The test hooks make `window` the global object; the app's clipboard helper listens on it when it loads.)
globalThis.addEventListener ??= () => {}
globalThis.removeEventListener ??= () => {}
const { default: Subtitles } = await import('../common/modules/player/subtitles.js')

const video = { addEventListener () {}, removeEventListener () {} }
const subtitles = new Subtitles(video, [{ name: 'Show - 01.mkv' }], { name: 'Show - 01.mkv' }, () => {})
subtitles.initSubtitleRenderer()
const { options, calls } = globalThis.__renderer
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
// The font a subtitle falls back on is one of those offered (`defaultFont` in jassub 2.x).
assert.ok(Object.keys(options.availableFonts).includes(options.defaultFont), `the default font "${options.defaultFont}" is offered`)
// Dynamic embedded font attachment routes through jassub 2.x `renderer.addFonts([url])`.
subtitles.handleFile({ url: 'http://127.0.0.1:4567/font.ttf' })
await subtitles._renderQueue
assert.ok(calls.some(([name, arg]) => name === 'addFonts' && arg?.[0] === 'http://127.0.0.1:4567/font.ttf'), 'handleFile forwards font URL to renderer.addFonts')

// Upstream 7aa6f56f regression checks on jassub 2.5.38:
// 1. Style index parsing respects Format column order and strips leading '*' markers.
const assHeader = '[Script Info]\nScriptType: v4.00+\n[V4+ Styles]\nFormat: Fontname, Name, Fontsize\nStyle: Arial, *Default, 48\nStyle: Arial, Signs, 36\n[Events]\n'
subtitles.handleTracks([{ number: 2, type: 'ass', language: 'eng', header: assHeader }])
subtitles.selectCaptions(2)
subtitles.handleSubtitle({ trackNumber: 2, subtitle: { time: 1000, duration: 2000, style: '*Signs', text: 'Karaoke', readOrder: 7, layer: 2 } })
await subtitles._renderQueue
const created = calls.find(([name]) => name === 'createEvent')?.[1]
assert.ok(created, 'handleSubtitle forwards event to renderer.createEvent')
assert.equal(created.ReadOrder, 7, 'ReadOrder is preserved to prevent karaoke flicker')
assert.equal(created.Style, 2, 'Style lookup honors Format column order and strips * prefix')
// 2. External ASS file header is passed intact (last character is not sliced off).
const extAss = '[Script Info]\nTitle: Ext\n[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,EndChar!'
await subtitles.addSingleSubtitleFile(new File([extAss], 'Show - 01.en.ass'))
subtitles.selectCaptions(100)
await subtitles._renderQueue
const setTrackCalls = calls.filter(([name]) => name === 'setTrack')
assert.equal(setTrackCalls[setTrackCalls.length - 1]?.[1], extAss, 'external ASS header is not truncated by slice(0, -1)')
// 3. Re-selecting the already-active track skips reloading.
const beforeReselect = calls.length
subtitles.selectCaptions(100)
await subtitles._renderQueue
assert.equal(calls.length, beforeReselect, 'selecting the active track does not reload it')
// 4. SRT & MicroDVD .sub timing conversion works cleanly.
const srtLines = Subtitles.convertSubText('1\n00:00:01,250 --> 00:00:03,500\n<i>Hi</i> &amp; bye\n', 'srt')
assert.deepEqual(srtLines, ['Dialogue: 0,00:00:01.25,00:00:03.50,Default,,0,0,0,,{\\i1}Hi{\\i0} & bye'])
const subLines = Subtitles.convertSubText('{1}{1}25\n{25}{50}Line1|Line2\n', 'sub')
assert.equal(subLines.length, 1)
assert.ok(subLines[0].includes('Line1\\NLine2'), 'MicroDVD pipe breaks convert to \\N')

console.log('subtitle-fonts-renderer selftest: ok')
process.exit(0)
