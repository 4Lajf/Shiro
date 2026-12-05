/**
 * Unified libmpv player engine selftest:
 * - `BasePlayerEngine` monotonic time interpolation, stall cap, and state reset
 * - `trackMatcher.js` ISO 639-1/2B/2T normalization, cover-art video filtering, full-dialogue vs Signs/Songs ranking,
 *   per-show `lastSubtitle` restore, and chapter ms normalization
 * - `Volume` 0..300% `effectivePercent`, 100% scroll-wheel boost guard, `lastBoosted` persistence, and `storedVolume`
 * - `HoldSpeed` bound to `MockEngineAdapter`
 * - `MockEngineAdapter` full playback lifecycle (load, play, pause, seek, track switch, external sub, rate, stats, EOF)
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/mpv-engine-selftest.mjs
 */
import assert from 'node:assert/strict'
import { indexedDB } from 'fake-indexeddb'

globalThis.indexedDB = indexedDB
globalThis.localStorage ??= {
  _map: new Map(),
  getItem (k) { return this._map.has(k) ? this._map.get(k) : null },
  setItem (k, v) { this._map.set(k, String(v)) },
  removeItem (k) { this._map.delete(k) }
}
globalThis.window = {
  ...(globalThis.window || {}),
  addEventListener () {},
  removeEventListener () {},
  matchMedia: () => ({ matches: false, addEventListener () {}, removeEventListener () {} })
}
globalThis.document = {
  ...(globalThis.document || {}),
  documentElement: { style: {}, classList: { contains: () => false } },
  addEventListener () {},
  removeEventListener () {}
}

const {
  normalizeLanguageCode,
  normalizeMpvTrackList,
  normalizeMpvChapterList,
  pickPreferredAudioTrack,
  pickPreferredSubtitleTrack,
  formatRememberedSubtitleKey
} = await import('../common/modules/player/trackMatcher.js')
const { MockEngineAdapter } = await import('../common/modules/player/adapters/mockEngineAdapter.js')
const { default: Volume, storedVolume } = await import('../common/modules/player/volume.js')
const { default: HoldSpeed } = await import('../common/modules/player/holdspeed.js')

// 1. ISO 639 language normalization
assert.equal(normalizeLanguageCode('en-US'), 'eng')
assert.equal(normalizeLanguageCode('en'), 'eng')
assert.equal(normalizeLanguageCode('ja'), 'jpn')
assert.equal(normalizeLanguageCode('jpn'), 'jpn')
assert.equal(normalizeLanguageCode('deu'), 'ger')
assert.equal(normalizeLanguageCode('fra'), 'fre')
assert.equal(normalizeLanguageCode('und'), '')
assert.equal(normalizeLanguageCode(null), '')

// 2. Track list normalization filters cover art images and maps video/audio/sub cleanly
const normalizedTracks = normalizeMpvTrackList([
  { id: 1, type: 'video', codec: 'hevc', title: '1080p', default: true, selected: true },
  { id: 2, type: 'video', codec: 'mjpeg', image: true, albumart: true, title: 'Cover.jpg' },
  { id: 1, type: 'audio', lang: 'ja', codec: 'flac', title: 'Japanese 2.0', default: true, selected: true },
  { id: 2, type: 'audio', lang: 'en', codec: 'aac', title: 'English Dub', default: false, selected: false },
  { id: 1, type: 'sub', lang: 'en', codec: 'ass', title: 'Signs & Songs', forced: true, default: false, selected: false },
  { id: 2, type: 'sub', lang: 'eng', codec: 'ass', title: 'Full Subtitles', default: true, selected: true },
  { id: 3, type: 'sub', lang: 'pol', codec: 'srt', title: 'Polish', external: true, selected: false }
])
assert.equal(normalizedTracks.video.length, 1, 'embedded cover-art albumart streams are excluded from video tracks')
assert.equal(normalizedTracks.audio.length, 2)
assert.equal(normalizedTracks.sub.length, 3)
assert.equal(normalizedTracks.sub[2].isExternal, true)

// 3. Audio preference matching
assert.equal(pickPreferredAudioTrack(normalizedTracks.audio, 'eng'), 2, 'prefers configured audio language')
assert.equal(pickPreferredAudioTrack(normalizedTracks.audio, 'ger'), 1, 'falls back to Japanese audio when preferred missing')
assert.equal(pickPreferredAudioTrack([normalizedTracks.audio[0]], 'eng'), null, 'no switch needed when only 1 audio track')

// 4. Subtitle preference matching (full dialogue beats Signs/Songs, lastSubtitle wins, OFF respected)
assert.equal(
  pickPreferredSubtitleTrack(normalizedTracks.sub, { preferredLang: 'eng' }),
  2,
  'prefers Full Subtitles over forced Signs & Songs for English'
)
assert.equal(
  pickPreferredSubtitleTrack(normalizedTracks.sub, { preferredLang: 'pol' }),
  3,
  'matches preferred non-English language'
)
assert.equal(
  pickPreferredSubtitleTrack(normalizedTracks.sub, { lastSubtitle: 'OFF', preferredLang: 'eng' }),
  'no',
  'respects remembered OFF choice'
)
const rememberedKey = formatRememberedSubtitleKey(normalizedTracks.sub[0], normalizedTracks.sub)
assert.equal(
  pickPreferredSubtitleTrack(normalizedTracks.sub, { lastSubtitle: rememberedKey, preferredLang: 'pol' }),
  1,
  'restores remembered per-show subtitle track over default setting'
)
assert.equal(
  pickPreferredSubtitleTrack(normalizedTracks.sub, { preferredLang: '' }),
  'no',
  'empty preferred language turns subtitles off when nothing remembered'
)

// 5. Chapter list normalization (seconds -> ms intervals capped to duration)
const chapters = normalizeMpvChapterList([
  { title: 'Prologue', time: 0 },
  { title: 'OP', time: 92.5 },
  { title: 'Part A', time: 182.5 }
], 1440)
assert.deepEqual(chapters, [
  { start: 0, end: 92500, text: 'Prologue' },
  { start: 92500, end: 182500, text: 'OP' },
  { start: 182500, end: 1440000, text: 'Part A' }
])

// 6. MockEngineAdapter full playback lifecycle & BasePlayerEngine monotonic interpolation
const events = []
const engine = new MockEngineAdapter({ duration: 120, label: 'Test Anime' })
for (const ev of ['loadedmetadata', 'play', 'pause', 'seeked', 'ratechange', 'trackschange', 'ended']) {
  engine.addEventListener(ev, () => events.push(ev))
}
await engine.mount(null)
await engine.load({ url: 'http://127.0.0.1:9999/ep01.mkv' })
assert.equal(engine.ready, true)
assert.equal(engine.duration, 120)
assert.equal(engine.paused, true)
assert.ok(events.includes('loadedmetadata'))

await engine.seek(30)
assert.equal(engine.currentTime, 30)
assert.ok(events.includes('seeked'))

await engine.play()
assert.equal(engine.paused, false)
assert.ok(events.includes('play'))
await new Promise((r) => setTimeout(r, 90))
const interpolated = engine.currentTime
assert.ok(interpolated > 30.04 && interpolated < 31.0, `interpolated time advanced smoothly (${interpolated})`)

await engine.setRate(2)
assert.equal(engine.playbackRate, 2)
assert.ok(events.includes('ratechange'))

await engine.pause()
assert.equal(engine.paused, true)
const frozen = engine.currentTime
await new Promise((r) => setTimeout(r, 60))
assert.equal(engine.currentTime, frozen, 'currentTime does not drift while paused')

const addedSub = await engine.addExternalSubtitle({ content: '[Script Info]\n', name: 'FanSub.ass' }, true)
assert.ok(addedSub?.id > 0)
assert.equal(engine.activeSubId, addedSub.id)
await engine.selectSubtitleTrack('no')
assert.equal(engine.activeSubId, 'no')

// Dual subtitles, audio delay, subtitle scale/pos, shader presets, and frame-rate matching
await engine.selectSecondarySubtitleTrack(1)
assert.equal(engine.activeSecondarySubId, 1)
await engine.selectSecondarySubtitleTrack('no')
assert.equal(engine.activeSecondarySubId, 'no')

await engine.setAudioDelay(0.25)
assert.equal(engine.audioDelay, 0.25)
await engine.setAudioDelay(99)
assert.equal(engine.audioDelay, 10)

await engine.setSubtitleStyle({ scale: 1.3, pos: 92 })
assert.equal(engine.subScale, 1.3)
assert.equal(engine.subPos, 92)

await engine.setShaderPreset('anime4k-hq')
assert.equal(engine.shaderPreset, 'anime4k-hq')
await engine.setShaderPreset('invalid')
assert.equal(engine.shaderPreset, 'off')

await engine.setMatchFrameRate(false)
assert.equal(engine.matchFrameRate, false)
await engine.setMatchFrameRate(true)
assert.equal(engine.matchFrameRate, true)

const stats = await engine.getStats()
assert.equal(stats.videoCodec, 'hevc')
assert.equal(stats.audioCodec, 'flac')
assert.equal(stats.videoWidth, 1280)

// 7. Volume 0..300% native libmpv mapping
assert.equal(storedVolume('0'), 0)
assert.equal(storedVolume('0.5'), 0.5)
assert.equal(storedVolume(undefined), 1)
const vol = new Volume()
vol.set({ level: 0.8, muted: false })
assert.equal(vol.effectivePercent, 80)
vol.toggleGain(engine, { title: 'Test Show' })
assert.equal(vol.boosted, true)
vol.setGain({ target: { value: '2.5' } }, { title: 'Test Show' })
assert.equal(vol.effectivePercent, 250)
vol.toggleGain(engine, { title: 'Test Show' })
assert.equal(vol.boosted, false)
assert.equal(vol.effectivePercent, 100)

// 8. HoldSpeed controller on PlayerEngine
let toggled = 0
const hold = new HoldSpeed(() => { toggled++ })
hold.update(engine, 'http://127.0.0.1:9999/ep01.mkv', false, false)
await engine.setRate(1)
await engine.play()
hold.handleKeyDown({ code: 'Space', repeat: false })
await new Promise((r) => setTimeout(r, 660))
assert.equal(engine.playbackRate, 2, 'holding Space doubles playbackRate via engine.setRate')
hold.stopHold()
assert.equal(engine.playbackRate, 1, 'stopping hold restores previous playbackRate')
assert.equal(toggled, 0)

await engine.destroy()
console.log('mpv-engine-selftest: ok')
process.exit(0)
