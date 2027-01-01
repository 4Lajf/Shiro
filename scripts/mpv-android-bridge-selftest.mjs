/**
 * Android / Android TV libmpv adapter & native plugin wiring selftest:
 * - Verifies `AndroidMpvAdapter` viewport scaling, `html.mpv-transparent-surface` toggling,
 *   Android TV miniplayer suppression (Decision #5), event translation, and command forwarding
 * - Verifies Kotlin plugin (`MpvPlayer.kt`), `MainActivity.java`, `build.gradle`,
 *   `capacitor/src/main/plugin.js`, and `capacitor/src/preload/preload.js` wiring
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/mpv-android-bridge-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 1. Static native Android & Capacitor wiring checks
const gradle = read('capacitor/android/app/build.gradle')
assert.match(gradle, /org\.jetbrains\.kotlin\.android/, 'Kotlin Android plugin applied')
assert.match(gradle, /io\.github\.abdallahmehiz:mpv-android-lib:0\.2\.2/, 'mpv-android-lib AAR dependency pinned')

const mainActivity = read('capacitor/android/app/src/main/java/watch/shiro/MainActivity.java')
assert.match(mainActivity, /registerPlugin\(MpvPlayer\.class\)/, 'MainActivity registers MpvPlayer Capacitor plugin')
assert.match(mainActivity, /MpvPlayer\.onActivityPause\(\)/, 'MainActivity forwards onPause to MpvPlayer')
assert.match(mainActivity, /MpvPlayer\.onActivityResume\(\)/, 'MainActivity forwards onResume to MpvPlayer')
assert.match(mainActivity, /MpvPlayer\.onActivityPiPChanged\(/, 'MainActivity forwards PiP changes to MpvPlayer')

const kt = read('capacitor/android/app/src/main/java/watch/shiro/plugin/MpvPlayer.kt')
assert.match(kt, /@CapacitorPlugin\(\s*name = "MpvPlayer"/)
assert.match(kt, /import `is`\.xyz\.mpv\.MPV/)
assert.match(kt, /"hwdec", defaultHwdecMode\(\)/)
assert.match(kt, /"mediacodec" else "mediacodec-copy"/)
assert.match(kt, /volume-max", "300"/)
assert.match(kt, /SurfaceView/)
assert.match(kt, /TextureView/)
assert.match(kt, /AudioFocusRequest/)
assert.match(kt, /ACTION_AUDIO_BECOMING_NOISY/)
assert.match(kt, /FLAG_KEEP_SCREEN_ON/)
assert.match(kt, /PictureInPictureParams/)
assert.match(kt, /fun getThumbnail/)

const capPlugin = read('capacitor/src/main/plugin.js')
assert.match(capPlugin, /const MpvPlayerPlugin = registerPlugin\('MpvPlayer'\)/)
assert.match(capPlugin, /export const MpvPlayer = \{/)

const capPreload = read('capacitor/src/preload/preload.js')
assert.match(capPreload, /window\.mpv = MpvPlayer/)
assert.doesNotMatch(capPreload, /HTMLVideoElement\.prototype\.requestPictureInPicture/, 'old cordova PiP monkey-patch removed')

const capPkg = read('capacitor/package.json')
assert.doesNotMatch(capPkg, /cordova-plugin-pip/, 'cordova-plugin-pip dependency removed')

// 2. Runtime AndroidMpvAdapter unit test with mocked window.mpv bridge
const classes = new Set()
globalThis.document = {
  documentElement: {
    classList: {
      toggle (name, force) {
        if (force) classes.add(name)
        else classes.delete(name)
      },
      contains (name) { return classes.has(name) }
    }
  }
}
globalThis.window = globalThis
globalThis.devicePixelRatio = 2

const calls = []
let emitNative = null
let subtitleAnswer = { ok: true }
let nativeTracks = null
let onSubtitleSent = null
globalThis.mpv = {
  supported: true,
  init: async () => ({ ok: true, backend: 'android-libmpv', hdrSupported: true }),
  setViewport: (p) => calls.push(['setViewport', p]),
  load: async (p) => { calls.push(['load', p]); return { ok: true } },
  stop: async () => calls.push(['stop']),
  command: async (...args) => calls.push(['command', ...args]),
  setProperty: async (name, value) => calls.push(['setProperty', name, value]),
  addSubtitleContent: async (p) => { calls.push(['addSubtitleContent', p]); onSubtitleSent?.(p); return subtitleAnswer },
  getProperty: async () => nativeTracks?.() ?? null,
  enterPiP: async (p) => { calls.push(['enterPiP', p]); return { entered: true } },
  getStats: async () => ({ fps: 23.976, videoCodec: 'hevc', hwdec: 'mediacodec-copy', audioCodec: 'flac', hdr: true }),
  screenshot: async () => ({ bytes: new Uint8Array([1, 2, 3]) }),
  getThumbnail: async () => ({ bytes: new Uint8Array([0xff, 0xd8, 0xff]) }),
  onEvent: (cb) => { emitNative = cb; return () => { emitNative = null } }
}

const { AndroidMpvAdapter } = await import('../common/modules/player/adapters/androidMpvAdapter.js')
const { SUPPORTS } = await import('../common/modules/support.js')
const origIsTV = SUPPORTS.isTV

const adapter = new AndroidMpvAdapter()
await adapter.mount(null)
assert.equal(adapter.backendInfo.backend, 'android-libmpv')

// Phone full-screen -> transparent WebView + scaled viewport
SUPPORTS.isTV = false
adapter.setViewport({ x: 0, y: 0, width: 400, height: 225, visible: true, mode: 'full', cornerRadius: 0 })
assert.equal(classes.has('mpv-transparent-surface'), true, 'full-screen enables transparent WebView surface')
assert.deepEqual(calls.at(-1)[1], { x: 0, y: 0, width: 800, height: 450, visible: true, mode: 'full', cornerRadius: 0 })

// Phone miniplayer -> opaque WebView + TextureView above WebView with scaled cornerRadius
adapter.setViewport({ x: 100, y: 300, width: 200, height: 112, visible: true, mode: 'mini', cornerRadius: 10 })
assert.equal(classes.has('mpv-transparent-surface'), false, 'miniplayer restores opaque WebView background')
assert.deepEqual(calls.at(-1)[1], { x: 200, y: 600, width: 400, height: 224, visible: true, mode: 'mini', cornerRadius: 20 })

// Android TV miniplayer -> forced hidden (Decision #5)
SUPPORTS.isTV = true
adapter.setViewport({ x: 100, y: 300, width: 200, height: 112, visible: true, mode: 'mini', cornerRadius: 10 })
assert.equal(calls.at(-1)[1].visible, false, 'Android TV suppresses floating miniplayer')
SUPPORTS.isTV = origIsTV

// Native event translation
let loaded = false
adapter.addEventListener('loadedmetadata', () => { loaded = true })
emitNative({
  type: 'file-loaded',
  duration: 1420,
  videoWidth: 1920,
  videoHeight: 1080,
  trackList: [
    { id: 1, type: 'audio', lang: 'jpn', title: 'Japanese', selected: true },
    { id: 1, type: 'sub', lang: 'eng', title: 'English', selected: true }
  ],
  chapterList: [{ title: 'OP', time: 60 }]
})
assert.equal(loaded, true)
assert.equal(adapter.duration, 1420)
assert.equal(adapter.tracks.audio.length, 1)
assert.equal(adapter.tracks.sub.length, 1)
assert.equal(adapter.chapters.length, 1)

await adapter.selectSubtitleTrack('no')
assert.deepEqual(calls.at(-1), ['setProperty', 'sid', 'no'])
await adapter.setDeband(true)
assert.deepEqual(calls.at(-1), ['setProperty', 'deband', true])
assert.equal(await adapter.enterPiP(), true)

// A subtitle the player refuses (too large) gives no track, at once; one it takes is found also when it needs a moment.
subtitleAnswer = { ok: false }
const askedAt = Date.now()
assert.equal(await adapter.addExternalSubtitle({ content: '[Script Info]', name: 'Huge.ass' }), null)
assert.ok(Date.now() - askedAt < 300, 'a refusal is not waited out')
subtitleAnswer = { ok: true }
const readAt = Date.now() + 700
nativeTracks = () => [
  { id: 1, type: 'sub', lang: 'eng', title: 'English' },
  ...(Date.now() >= readAt ? [{ id: 2, type: 'sub', title: 'Slow', external: true }] : [])
]
assert.equal((await adapter.addExternalSubtitle({ content: '[Script Info]', name: 'Slow.ass' }))?.id, 2)

// Two subtitles added at the same moment are each told apart; one still waiting when another video is loaded is not added to it.
{
  const before = adapter.tracks.sub.length
  const native = [{ id: 1, type: 'sub', title: 'English' }]
  while (native.length < before) native.push({ id: native.length + 1, type: 'sub' })
  const names = []
  subtitleAnswer = { ok: true }
  nativeTracks = () => native.map((t) => ({ ...t }))
  onSubtitleSent = (p) => {
    names.push(p.name)
    setTimeout(() => native.push({ id: native.length + 1, type: 'sub', title: p.name, external: true }), 20)
  }
  const both = await Promise.all(['en.ass', 'pl.ass'].map((name) => adapter.addExternalSubtitle({ content: 'x', name }, false)))
  assert.deepEqual(both.map((t) => t?.title), ['en.ass', 'pl.ass'])
  const late = ['a.ass', 'b.ass'].map((name) => adapter.addExternalSubtitle({ content: 'x', name }, false))
  await new Promise((resolve) => setTimeout(resolve, 5))
  await adapter.load({ url: 'http://127.0.0.1/next.mkv' })
  assert.deepEqual(await Promise.all(late), [null, null])
  assert.ok(!names.includes('b.ass'), 'nothing of the video before is added to the next')
  onSubtitleSent = null
  nativeTracks = null
}

await adapter.destroy()
assert.equal(classes.has('mpv-transparent-surface'), false, 'destroy cleans up transparent surface class')

// The page goes away (a reload after a reset or an import) while a video plays: the native player would play on without it.
{
  const page = new EventTarget()
  globalThis.addEventListener = page.addEventListener.bind(page)
  globalThis.removeEventListener = page.removeEventListener.bind(page)
  const playing = new AndroidMpvAdapter()
  await playing.mount(null)
  calls.length = 0
  page.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(calls, [['stop']], 'the player stops with the page')
  await playing.destroy()
  calls.length = 0
  page.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(calls, [], 'a player that is gone is not stopped again')
}

console.log('mpv-android-bridge-selftest: ok')
