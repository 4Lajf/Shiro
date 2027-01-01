/**
 * Unified libmpv player engine selftest:
 * - `BasePlayerEngine` monotonic time interpolation, stall cap, and state reset
 * - `trackMatcher.js` ISO 639-1/2B/2T normalization, cover-art video filtering, full-dialogue vs Signs/Songs ranking,
 *   per-show `lastSubtitle` restore, and chapter ms normalization
 * - `Volume` 0..300% `effectivePercent`, 100% scroll-wheel boost guard, `lastBoosted` persistence, and `storedVolume`
 * - `HoldSpeed` bound to `MockEngineAdapter`
 * - `MockEngineAdapter` full playback lifecycle (load, play, pause, seek, track switch, external sub, rate, stats, EOF)
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/mpv-engine-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
const subtitles = (...list) => list.map(([lang, title], i) => ({ id: i + 1, lang, title }))
const choiceOf = (lastSubtitle, preferredLang, ...list) => pickPreferredSubtitleTrack(subtitles(...list), { lastSubtitle, preferredLang })
assert.equal(choiceOf('POL', 'eng', ['eng', 'English (US)'], ['por', 'Portuguese (Brazil)'], ['spa', 'Spanish']), 1, 'Portuguese is not the remembered Polish')
assert.equal(choiceOf('ENG', 'pol', ['ind', ''], ['pol', '']), 2, 'Indonesian is not the remembered English')
assert.equal(choiceOf('GER', 'eng', ['eng', ''], ['deu', '']), 2, 'the other code of the remembered language is that language')
assert.equal(choiceOf('ENG (Full)', 'pol', ['eng', 'Signs'], ['eng', 'Full'], ['pol', '']), 2, 'the remembered one of two in a language')
assert.equal(choiceOf('ENG (Full Subtitles)', 'pol', ['pol', 'Full Subtitle'], ['eng', 'Full Subtitle']), 2, 'a title written a little differently, in the remembered language')
assert.equal(choiceOf('POL (AnimeSub)', 'eng', ['eng', 'Full'], ['pol', 'Grupa Mirai']), 2, 'the remembered language of another group')
assert.equal(choiceOf('POL (Polski)', 'eng', ['eng', ''], ['pol', '']), 2, 'the remembered language without a title')
assert.equal(choiceOf('ENG', 'eng', ['eng', 'Signs & Songs'], ['eng', 'Full Subtitles']), 2, 'signs are not the remembered full subtitles')
assert.equal(choiceOf('ENG', 'eng', ['eng', 'Signs & Songs'], ['jpn', '']), 1, 'the signs when the language has nothing else')
assert.equal(choiceOf('ENG (Signs & Songs)', 'eng', ['eng', 'Full Subtitles'], ['eng', 'Signs']), 2, 'who chose signs gets signs')
assert.equal(choiceOf('ENG (Group A)', 'eng', ['eng', 'Signs'], ['eng', 'Full + Signs & Songs']), 2, 'a full track that names its signs as well is a full one')
assert.equal(choiceOf('SPA (Latin)', 'eng', ['spa', 'Castilian'], ['spa', 'Latin']), 2, 'the closest title within the language')
assert.equal(choiceOf('ES-419 (CR)', 'eng', ['es-ES', 'Other'], ['es-419', 'Other']), 2, 'the same Spanish of two')
// The same kind of a language, however the next release writes it; where the choice said none, the Settings language tells.
for (const [remembered, setting, wanted, ...list] of [
  ['SPA (Latin American)', 'lat', 2, ['spa', 'European Spanish'], ['spa', 'Latin American Spanish']],
  ['SPA (Latin America)', 'eng', 2, ['spa', 'Castilian'], ['spa', 'Latin American Spanish']],
  ['SPA (Spanish (Latin America))', 'lat', 2, ['es-ES', ''], ['es-419', '']],
  ['SPA (European Spanish)', 'lat', 2, ['spa', 'Latin American'], ['spa', 'Castilian']],
  ['POR (Brazilian)', 'por', 2, ['por', 'Portuguese (Portugal)'], ['por', 'Portuguese (Brazil)']],
  ['PT-PT', 'por', 2, ['pt-BR', ''], ['por', 'European Portuguese']],
  ['CHI (Simplified)', 'chi', 2, ['chi', 'Traditional Chinese'], ['chi', 'Simplified Chinese']],
  ['ZH-HANT', 'chi', 2, ['chi', 'Simplified'], ['chi', 'Traditional']],
  ['SPA (Group A)', 'lat', 2, ['spa', 'European'], ['spa', 'Latin American']],
  ['SPA (Group A)', 'spa', 2, ['spa', 'Latin American'], ['spa', 'European']],
  ['SPA (Latin American)', 'lat', 1, ['spa', 'European Spanish'], ['eng', 'Full']],
  ['SPA (Latin American)', 'lat', 2, ['spa', 'Latin American Signs'], ['spa', 'European Spanish']],
  [null, 'spa', 2, ['spa', 'Latin American'], ['spa', 'European']],
  [null, 'lat', 2, ['spa', 'European'], ['es-419', '']]
]) assert.equal(choiceOf(remembered, setting, ...list), wanted, `${remembered} with ${setting}: ${list.join(' | ')}`)
assert.equal(choiceOf('OFF', 'eng', ['eng', 'Full']), 'no', 'no subtitles stays remembered')
assert.equal(pickPreferredSubtitleTrack([{ id: 1, lang: 'eng', title: 'English', isForced: true }, { id: 2, lang: 'eng', title: 'English' }], { lastSubtitle: 'ENG (English)' }), 2, 'a forced track of the same title is not the full one')
assert.equal(choiceOf('ENG', 'pol', ['', ''], ['pol', '']), 1, 'a track without a language still stands for English')
assert.equal(
  pickPreferredSubtitleTrack(normalizedTracks.sub, { preferredLang: '' }),
  'no',
  'empty preferred language turns subtitles off when nothing remembered'
)

// A screen with another scale gives the player other pixels without another size in the page, there and back.
{
  const { MPV } = await import('../common/modules/bridge.js')
  const { ElectronMpvAdapter } = await import('../common/modules/player/adapters/electronMpvAdapter.js')
  const before = { resize: MPV.resize, matchMedia: window.matchMedia, ratio: window.devicePixelRatio, observer: globalThis.ResizeObserver }
  const sizes = []
  const waiting = new Set()
  MPV.resize = (...size) => sizes.push(size)
  window.devicePixelRatio = 1
  window.matchMedia = (query) => ({ addEventListener: (_, fn) => waiting.add(Object.assign(fn, { query })), removeEventListener: (_, fn) => waiting.delete(fn) })
  globalThis.ResizeObserver = class { observe () {} disconnect () {} }
  const moveTo = (ratio) => {
    window.devicePixelRatio = ratio
    for (const fn of [...waiting]) if (fn.query !== `(resolution: ${ratio}dppx)`) fn()
  }
  document.getElementById = () => null
  const adapter = new ElectronMpvAdapter()
  await adapter.mount({ getBoundingClientRect: () => ({ width: 2560, height: 1440 }), querySelector: () => null })
  moveTo(1.5)
  moveTo(1)
  assert.deepEqual(sizes, [[3840, 2160], [2560, 1440]])
  assert.equal(waiting.size, 1)
  await adapter.unmount()
  assert.equal(waiting.size, 0, 'nothing is left waiting behind a closed player')
  delete document.getElementById
  MPV.resize = before.resize
  window.matchMedia = before.matchMedia
  window.devicePixelRatio = before.ratio
  globalThis.ResizeObserver = before.observer
}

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
assert.equal(engine.shaderPreset, 'light-sharpen')
await engine.setShaderPreset('a4k-a-fast')
assert.equal(engine.shaderPreset, 'a4k-auto')
await engine.setShaderPreset('a4k-heavy')
assert.equal(engine.shaderPreset, 'a4k-heavy')
await engine.setShaderPreset('custom', ['FSRCNNX.glsl'])
assert.equal(engine.shaderPreset, 'custom')
await engine.setShaderPreset('invalid')
assert.equal(engine.shaderPreset, 'off')

// Night Mode / Audio norm, HW decode, Smooth Motion, unified zoom/aspect, frame-step, A-B loop
await engine.setAudioNormMode('balanced')
assert.equal(engine.audioNormMode, 'balanced')
await engine.setAudioNormMode('night')
assert.equal(engine.audioNormMode, 'night')
await engine.setAudioNormMode('auto-night')
assert.equal(engine.audioNormMode, 'auto-night')
await engine.setAudioNormMode('off')
assert.equal(engine.audioNormMode, 'off')

await engine.setHwdecMode('software')
assert.equal(engine.hwdecMode, 'software')
await engine.setHwdecMode('auto')
assert.equal(engine.hwdecMode, 'auto')

await engine.setSmoothMotion(true)
assert.equal(engine.smoothMotion, true)
await engine.setSmoothMotion(false)
assert.equal(engine.smoothMotion, false)

await engine.setVideoAspect('16:9')
assert.equal(engine.videoAspect, '16:9')
await engine.setVideoAspect('fill')
assert.equal(engine.videoAspect, 'fill')
await engine.setVideoAspect('auto')
assert.equal(engine.videoAspect, 'auto')

const tBeforeStep = engine.currentTime
await engine.frameStep(1)
assert.ok(engine.currentTime > tBeforeStep)
await engine.setAbLoop('set-a')
assert.ok(engine.abLoop.a != null && engine.abLoop.b == null)
await engine.setAbLoop('set-b')
assert.ok(engine.abLoop.b != null && engine.abLoop.b > engine.abLoop.a)
await engine.setAbLoop('clear')
assert.equal(engine.abLoop.a, null)

// Per-show audio track memory
{
  const { formatRememberedAudioKey } = await import('../common/modules/player/trackMatcher.js')
  const dubKey = formatRememberedAudioKey(normalizedTracks.audio[1])
  assert.equal(pickPreferredAudioTrack(normalizedTracks.audio, 'jpn', dubKey), 2, 'remembers per-show audio track over global jpn preference')
}

// Online subtitle search (AnimeTosho + OpenSubtitles v3 + SubDL + Jimaku + ZIP extraction)
{
  const { deflateRawSync } = await import('node:zlib')
  const {
    parseAnimeToshoAttachments,
    normalizeJimakuFiles,
    parseOpenSubtitlesV3,
    parseSubdlResults,
    resolveExternalIdsFromMappings,
    extractSubtitleFromZip,
    searchOnlineSubtitles,
    downloadOnlineSubtitle
  } = await import('../common/modules/player/subtitleSearch.js')

  const tosho = parseAnimeToshoAttachments([
    { id: 101, title: '[SubsPlease] Frieren - 01 (1080p)', subtitles_url: 'https://storage.animetosho.org/sub.ass', total_size: 1234 },
    { id: 102, title: 'Archive sub', subtitles_url: 'https://storage.animetosho.org/sub.ass.xz' }
  ], 1)
  assert.equal(tosho.length, 1)
  assert.equal(tosho[0].source, 'AnimeTosho')

  const jimaku = normalizeJimakuFiles([
    { name: 'Show.E02.ja.ass', url: 'https://jimaku.cc/f/2.ass', size: 900 },
    { name: 'Show.E01.ja.ass', url: 'https://jimaku.cc/f/1.ass', size: 800 }
  ], 1)
  assert.equal(jimaku[0].name, 'Show.E01.ja.ass', 'prioritizes matching episode first')

  // Multi-season ani.zip mapping & movie detection
  const s2Map = resolveExternalIdsFromMappings({
    mappings: { imdb_id: 'tt21209876', themoviedb_id: 127532, type: 'TV' },
    episodes: { '1': { seasonNumber: 2, episodeNumber: 1, absoluteEpisodeNumber: 13 } }
  }, 1)
  assert.deepEqual(s2Map, { imdbId: 'tt21209876', tmdbId: 127532, isMovie: false, seasonNumber: 2, episodeNumber: 1 })
  const movieMap = resolveExternalIdsFromMappings({
    mappings: { imdb_id: 'tt5311514', themoviedb_id: 372058, type: 'MOVIE' }
  }, 1)
  assert.equal(movieMap.isMovie, true)
  assert.equal(movieMap.imdbId, 'tt5311514')

  // OpenSubtitles v3 multi-language prioritization (Polish preferred ahead of English)
  const osParsed = parseOpenSubtitlesV3({
    subtitles: [
      { id: '1', url: 'https://subs5.strem.io/file/1', lang: 'eng', subtitleFileName: 'Show.S01E01.en.srt' },
      { id: '2', url: 'https://subs5.strem.io/file/2', lang: 'spa', subtitleFileName: 'Show.S01E01.es.srt' },
      { id: '3', url: 'https://subs5.strem.io/file/3', lang: 'pol', subtitleFileName: 'Show.S01E01.pl.txt' }
    ]
  }, { preferredLang: 'pol', episode: 1 })
  assert.equal(osParsed[0].lang, 'pol')
  assert.equal(osParsed[0].langTag, 'PL')
  assert.equal(osParsed[0].source, 'OpenSubtitles')
  assert.match(osParsed[0].name, /\.srt$/, 'normalizes OpenSubtitles .txt filename to .srt')
  assert.equal(osParsed[1].lang, 'eng', 'keeps English fallback right after preferred language')

  // SubDL relative URL resolution & host safety check
  const subdlParsed = parseSubdlResults({
    status: true,
    subtitles: [
      { n_id: 1, release_name: 'Show.S01E01.EN', lang: 'english', languageCode: 'en', episode: 1, url: '/subtitle/11-22.zip' },
      { n_id: 2, release_name: 'Show.S01E01.PL', lang: 'polish', languageCode: 'pl', episode: 1, url: '/subtitle/33-44.zip' },
      { n_id: 3, release_name: 'Untrusted', lang: 'polish', languageCode: 'pl', episode: 1, url: 'https://evil.example/bad.zip' }
    ]
  }, { preferredLang: 'pol', episode: 1 })
  assert.equal(subdlParsed.length, 2, 'drops non-subdl.com hosts')
  assert.equal(subdlParsed[0].lang, 'pol')
  assert.equal(subdlParsed[0].url, 'https://dl.subdl.com/subtitle/33-44.zip')
  assert.equal(subdlParsed[0].isZip, true)

  // Parallel 4-source search prioritizing preferred language (Polish) at the top
  const requestedUrls = []
  const searchRes = await searchOnlineSubtitles({
    anilistId: 154587,
    title: 'Frieren',
    episode: 1,
    preferredLang: 'pol',
    imdbId: 'tt22248376',
    tmdbId: 209867,
    seasonNumber: 1,
    episodeNumber: 1,
    jimakuApiKey: 'test-key',
    subdlApiKey: 'subdl-key',
    fetchImpl: async (url) => {
      const s = String(url)
      requestedUrls.push(s)
      if (s.includes('opensubtitles-v3.strem.io')) {
        return { ok: true, json: async () => ({ subtitles: [{ id: 'os1', url: 'https://subs5.strem.io/os-pl', lang: 'pol', subtitleFileName: 'Frieren.S01E01.pl.srt' }] }) }
      }
      if (s.includes('api.subdl.com')) {
        return { ok: true, json: async () => ({ status: true, subtitles: [{ n_id: 9, release_name: 'Frieren.S01E01.PL', languageCode: 'pl', episode: 1, url: '/subtitle/9.zip' }] }) }
      }
      if (s.includes('entries/search')) return { ok: true, json: async () => [{ id: 55 }] }
      if (s.includes('/files')) return { ok: true, json: async () => [{ name: 'Frieren.E01.ja.srt', url: 'https://jimaku.cc/1.srt', size: 500 }] }
      return { ok: true, json: async () => [{ id: 9, title: 'Frieren 01', subtitles_url: 'https://animetosho.org/1.ass' }] }
    }
  })
  assert.equal(searchRes.ok, true)
  assert.equal(searchRes.hasSubdlKey, true)
  assert.equal(searchRes.results.length, 4)
  assert.equal(searchRes.results[0].lang, 'pol', 'preferred language results sort first')
  assert.equal(searchRes.results[1].lang, 'pol')
  assert.ok(requestedUrls.some((u) => u.includes('/subtitles/series/tt22248376:1:1.json')))
  assert.ok(requestedUrls.some((u) => u.includes('api.subdl.com') && u.includes('languages=PL%2CEN')))

  // Pure-JS ZIP extractor (stored + deflate, season pack episode selection, ignores __MACOSX)
  const buildTestZip = (files) => {
    const localParts = []
    const cdParts = []
    let offset = 0
    for (const f of files) {
      const nameBuf = Buffer.from(f.name, 'utf8')
      const rawBuf = Buffer.from(f.content, 'utf8')
      const dataBuf = f.deflate ? deflateRawSync(rawBuf) : rawBuf
      const method = f.deflate ? 8 : 0
      const lfh = Buffer.alloc(30)
      lfh.writeUInt32LE(0x04034b50, 0)
      lfh.writeUInt16LE(20, 4)
      lfh.writeUInt16LE(method, 8)
      lfh.writeUInt32LE(dataBuf.length, 18)
      lfh.writeUInt32LE(rawBuf.length, 22)
      lfh.writeUInt16LE(nameBuf.length, 26)
      localParts.push(lfh, nameBuf, dataBuf)

      const cd = Buffer.alloc(46)
      cd.writeUInt32LE(0x02014b50, 0)
      cd.writeUInt16LE(20, 4)
      cd.writeUInt16LE(20, 6)
      cd.writeUInt16LE(method, 10)
      cd.writeUInt32LE(dataBuf.length, 20)
      cd.writeUInt32LE(rawBuf.length, 24)
      cd.writeUInt16LE(nameBuf.length, 28)
      cd.writeUInt32LE(offset, 42)
      cdParts.push(cd, nameBuf)
      offset += lfh.length + nameBuf.length + dataBuf.length
    }
    const cdBuf = Buffer.concat(cdParts)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(files.length, 8)
    eocd.writeUInt16LE(files.length, 10)
    eocd.writeUInt32LE(cdBuf.length, 12)
    eocd.writeUInt32LE(offset, 16)
    return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]))
  }

  const packZip = buildTestZip([
    { name: '__MACOSX/._Show.E02.srt', content: 'junk', deflate: false },
    { name: 'Show.E01.pl.srt', content: '1\n00:00:01,000 --> 00:00:02,000\nOdcinek 1\n', deflate: true },
    { name: 'Show.E02.pl.ass', content: '[Script Info]\nTitle: Odcinek 2\n', deflate: true }
  ])
  const zipExtracted = await extractSubtitleFromZip(packZip, { episode: 2 })
  assert.equal(zipExtracted.ok, true)
  assert.equal(zipExtracted.filename, 'Show.E02.pl.ass')
  assert.match(zipExtracted.content, /Odcinek 2/)

  const dlZip = await downloadOnlineSubtitle('https://dl.subdl.com/subtitle/9.zip', {
    episode: 1,
    fetchImpl: async () => ({ ok: true, arrayBuffer: async () => packZip.buffer.slice(packZip.byteOffset, packZip.byteOffset + packZip.byteLength) })
  })
  assert.equal(dlZip.ok, true)
  assert.equal(dlZip.filename, 'Show.E01.pl.srt')
  assert.match(dlZip.content, /Odcinek 1/)

  // A season pack: the season's own number is no episode, and the pack's own count goes before AniList's.
  const seasonZip = (season, from) => buildTestZip(Array.from({ length: 12 }, (_, i) => ({
    name: `Show.S${String(season).padStart(2, '0')}E${String(from + i).padStart(2, '0')}.srt`, content: `line ${from + i}`, deflate: false
  })))
  assert.equal((await extractSubtitleFromZip(seasonZip(2, 1), { episode: 2 })).filename, 'Show.S02E02.srt')
  assert.equal((await extractSubtitleFromZip(seasonZip(3, 1), { episode: 3 })).filename, 'Show.S03E03.srt')
  assert.equal((await extractSubtitleFromZip(seasonZip(1, 10), { episode: 13, otherEpisode: 10 })).filename, 'Show.S01E13.srt', 'the count of the site')
  assert.equal((await extractSubtitleFromZip(seasonZip(2, 1), { episode: 13, otherEpisode: 1 })).filename, 'Show.S02E01.srt', "AniList's count when the pack uses that one")
  // Colour depth, sound and codec are no episode either.
  const taggedZip = (name) => buildTestZip(Array.from({ length: 12 }, (_, i) => ({ name: name.replace('##', String(i + 1).padStart(2, '0')), content: `line ${i + 1}`, deflate: false })))
  for (const [name, episode] of [['[G] Show - ## [BD 1080p HEVC 10bit].ass', 10], ['[G] Show - ## (BDRip 1920x1080 Hi10P).ass', 10], ['Show.S01E##.DDP.5.1.H.264.srt', 5], ['Show.S01E##.AAC.2.0.srt', 2], ['Show.##.1080p.srt', 5]]) {
    assert.equal((await extractSubtitleFromZip(taggedZip(name), { episode })).filename, name.replace('##', String(episode).padStart(2, '0')))
  }
  assert.deepEqual(normalizeJimakuFiles(['Show - 01 [1080p 10bit].ass', 'Show - 10 [1080p 10bit].ass', 'Show - 010.ass'].map((name) => ({ name, url: `https://jimaku.cc/f/${name}` })), 10).filter((r) => r.matchesEp).map((r) => r.name), ['Show - 010.ass', 'Show - 10 [1080p 10bit].ass'])
  // Packs of a long show, and a pack without the wanted episode: refused, never another episode's file.
  const named = (...names) => buildTestZip(names.map((name) => ({ name, content: `line ${name}`, deflate: false })))
  const picked = async (names, opts) => { const got = await extractSubtitleFromZip(named(...names), opts); return got.ok ? got.filename : null }
  assert.equal(await picked(['Naruto - 001.srt', 'Naruto - 002.srt', 'Naruto - 005.srt'], { episode: 5 }), 'Naruto - 005.srt')
  assert.equal(await picked(['Show E001.srt', 'Show E005.srt'], { episode: 5 }), 'Show E005.srt')
  // A number in the title is no episode, also where an extra beside the episodes has only that one.
  const withExtra = (title, extra) => [...Array.from({ length: 12 }, (_, i) => `${title} - ${String(i + 1).padStart(2, '0')}.srt`), extra]
  for (const names of [withExtra('Mob Psycho 100', 'Mob Psycho 100 OVA.srt'), withExtra('86', '86 NCOP.srt'), withExtra('Show 2', 'Show 2 Special.srt')]) {
    assert.equal(await picked(names, { episode: 13 }), null)
    assert.equal(await picked(names, { episode: 5 }), names[4])
  }
  assert.equal(await picked(['Show - 05 (Track 2).srt', 'Show - 05 (Track 3).srt', 'Show - 05.srt'], { episode: 5 }) != null, true)
  assert.equal(await picked(['Show S01E01-E02.srt', 'Show S01E03-E04.srt'], { episode: 4 }), 'Show S01E03-E04.srt')
  assert.equal(await picked(['Show S01E01E02.srt', 'Show S01E03E04.srt'], { episode: 4 }), 'Show S01E03E04.srt')
  assert.equal(await picked(['01 - 2 Friends.srt', '02 - Home.srt'], { episode: 2 }), '02 - Home.srt')
  assert.equal(await picked(['One Piece - 0999.srt', 'One Piece - 1071.srt'], { episode: 3, otherEpisode: 1071 }), 'One Piece - 1071.srt', 'a pack counted from the first season on')
  assert.equal(await picked(['Show - 01.srt', 'Show - 02.srt'], { episode: 7 }), null)
  assert.equal(await picked(['Show S01E01.en.srt', 'Show S01E01.pl.srt'], { episode: 7 }), 'Show S01E01.en.srt', 'one episode in two languages is taken as a single file is')
  assert.equal(await picked(['Show.E29.ass', 'Show.E29.srt'], { episode: 5, otherEpisode: 5, season: 2 }), 'Show.E29.ass', 'one episode, counted over the whole show')
  assert.equal(await picked(['Show.S02E05.AC3.srt', 'Show.S02E05.MP4.ass'], { episode: 5, season: 2 }), 'Show.S02E05.MP4.ass')
  // A number in an episode's title is not the episode.
  const titled = ['Show - 01 - 2 Friends.ass', 'Show - 02 - Hello.ass', 'Show - 03 - The End.ass']
  assert.equal(await picked(titled, { episode: 2 }), 'Show - 02 - Hello.ass')
  assert.equal(await picked([titled[0], titled[2]], { episode: 2 }), null)
  assert.equal(await picked(['86 - 01 - 3 Words.ass', '86 - 02.ass', '86 - 03.ass'], { episode: 3 }), '86 - 03.ass')
  assert.equal(await picked(['Show 01-02.srt', 'Show 03-04.srt'], { episode: 4 }), 'Show 03-04.srt')
  assert.equal(await picked(['Show Part 1 - 03.srt', 'Show Part 1 - 04.srt', 'Show Part 2 - 05.srt'], { episode: 5 }), 'Show Part 2 - 05.srt')
  assert.equal(await picked(['Show - 05.5.srt', 'Show - 05.srt'], { episode: 5 }), 'Show - 05.srt')
  assert.equal(await picked(['Show 2 - 01.srt', 'Show 2 - 02.srt', 'Show 2 - 03.srt'], { episode: 2 }), 'Show 2 - 02.srt', "the title's number is no episode")
  assert.equal(await picked(['Show 2 - 03.srt', 'Show 2 - 04.srt'], { episode: 2 }), null)
  assert.equal(await picked(['Show S01E05.srt', 'Show S02E05.srt'], { episode: 5, otherEpisode: 5, season: 2 }), 'Show S02E05.srt')
  assert.equal(await picked(['Show S01E05.srt', 'Show S01E06.srt'], { episode: 5, otherEpisode: 5, season: 2 }), null, 'the same number of another season')
  // A single file, and a film in several languages, are taken as they are.
  assert.equal(await picked(['Whatever 12.srt'], { episode: 7 }), 'Whatever 12.srt')
  assert.equal(await picked(['Film 3 (2019) 1080p.en.srt', 'Film 3 (2019) 1080p.pl.srt'], { episode: 1 }), 'Film 3 (2019) 1080p.en.srt')
  assert.equal(await picked(['Film [A1B2C3D4].ass', 'Film [0F1E2D3C].srt'], { episode: 1 }), 'Film [A1B2C3D4].ass')
  for (const film of [['Film.2016.BluRay.DTS.x264.srt', 'Film.2016.BluRay.AC3.x264.srt'], ['Film 23.976fps.srt', 'Film 25fps.srt'], ['Film.en.srt', 'Film.en.hi2.srt'], ['Film.2160p.UHD.srt', 'Film.BluRay-MP4-GRP7.srt']]) {
    assert.ok(film.includes(await picked(film, { episode: 1, otherEpisode: 1, isFilm: true })), film[0])
  }
  assert.equal(await picked(['Film CD1.srt', 'Film CD2.srt'], { episode: 1 }), 'Film CD1.srt')
  const seasonRows = parseSubdlResults({ subtitles: [{ url: '/a.zip', release_name: 'Show S02E01' }, { url: '/b.zip', release_name: 'Show Season 2 - 02' }] }, { episode: 2 })
  assert.deepEqual(seasonRows.map((r) => [r.url.slice(-5), r.matchesEp, r.episode]), [['b.zip', true, 2], ['a.zip', false, 2]])
  assert.equal(normalizeJimakuFiles([{ name: 'Show.S02E01.ass', url: 'https://jimaku.cc/f/1.ass' }], 2)[0].matchesEp, false)

  const dl = await downloadOnlineSubtitle('https://animetosho.org/1.ass', {
    fetchImpl: async () => ({ ok: true, text: async () => '[Script Info]\nTitle: Test\n' })
  })
  assert.equal(dl.ok, true)
  assert.match(dl.content, /Script Info/)
}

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

// Silent at zero by the keys, then the slider (it hands back all it was shown) is moved up: there is sound again.
const quiet = new Volume()
quiet.adjust(-1, { title: 'Test Show' })
let shownVolume = null
quiet.subscribe((value) => { shownVolume = value })()
assert.equal(shownVolume.muted, true)
quiet.set({ ...shownVolume, level: 0.5 })
quiet.subscribe((value) => { shownVolume = value })()
assert.deepEqual([shownVolume.level, shownVolume.muted], [0.5, false])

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
hold.handleKeyDown({ type: 'click' })
await new Promise((r) => setTimeout(r, 660))
assert.deepEqual([toggled, engine.playbackRate], [1, 1], 'Space clicked on the keyboard picture is Play / Pause, and no hold')

await engine.destroy()

// Opening picture-in-picture (desktop) leaves a paused video paused; the small window's own Play still plays it.
{
  const { default: PiP } = await import('../common/modules/player/pip.js')
  const realDocument = globalThis.document
  const small = {
    style: {}, readyState: 1, paused: true,
    async play () { await null; this.paused = false; this.onplay?.() },
    pause () { this.paused = true; this.onpause?.() },
    async requestPictureInPicture () { globalThis.document.pictureInPictureElement = small },
    remove () {}
  }
  const track = { requestFrame () {}, stop () {} }
  globalThis.document = { ...realDocument, createElement: () => small, body: { appendChild () {} }, exitPictureInPicture: async () => {} }
  const player = {
    ready: true, paused: true, plays: 0,
    getCanvas: () => ({ captureStream: () => ({ getVideoTracks: () => [track], getTracks: () => [track] }) }),
    play () { this.plays++; this.paused = false },
    pause () { this.paused = true }
  }
  const popout = new PiP(() => {})
  popout.update(player, true)
  popout.togglePopout()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(globalThis.document.pictureInPictureElement, small, 'the small window opened')
  assert.equal(player.plays, 0, 'opening it does not start a paused video')
  await small.play()
  assert.equal(player.plays, 1, 'its own Play does')
  popout.destroy()
  globalThis.document = realDocument
}

// 9. GLSL shader catalog, bundled Anime4K v4.0.1 shaders & custom shader manager (zero download)
{
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { ANIME4K_MODE_CHAINS, SHADER_PRESETS, getShaderPreset, getVisibleShaderPresets, resolveShaderPresetSpec, parseGlslDescription, isValidGlslShaderText } = await import('../common/modules/player/shaders.js')
  const { createShaderManager } = await import('../electron/src/main/mpv/shaders.js')

  for (const preset of SHADER_PRESETS) {
    assert.ok(preset.id && preset.label && preset.shortLabel, `preset ${preset.id} has labels`)
    assert.ok(preset.summary && preset.summary.length > 20, `preset ${preset.id} has plain-language summary`)
    assert.ok(preset.bestFor && preset.bestFor.length > 10, `preset ${preset.id} has bestFor guidance`)
    assert.ok(preset.gpuLoad, `preset ${preset.id} has GPU load badge`)
    assert.ok(!preset.label.includes('\u2014') && !preset.summary.includes('\u2014'), `preset ${preset.id} has no em dashes`)
    assert.ok(!/\bAI\b/.test(preset.label), `preset ${preset.id} avoids AI jargon`)
  }
  const everyday = getVisibleShaderPresets({ showAdvanced: false, hasCustomShaders: false })
  assert.deepEqual(everyday.map((p) => p.id), ['off', 'light-sharpen', 'a4k-auto', 'a4k-heavy'])
  assert.equal(resolveShaderPresetSpec('a4k-auto', { quality: 'fast', videoHeight: 1080 }).modeKey, 'A')
  assert.equal(resolveShaderPresetSpec('a4k-auto', { quality: 'fast', videoHeight: 720 }).modeKey, 'B')
  assert.equal(resolveShaderPresetSpec('a4k-auto', { quality: 'fast', videoHeight: 480 }).modeKey, 'C')
  assert.equal(resolveShaderPresetSpec('a4k-heavy', { quality: 'hq', videoHeight: 1080 }).modeKey, 'AA')
  assert.equal(getShaderPreset('a4k-a-fast').anime4kFiles.length, 6)
  assert.equal(getShaderPreset('nonexistent').id, 'off')

  const sampleGlsl = '//!HOOK LUMA\n//!BIND HOOKED\n//!DESC Sample FSRCNNX Upscaler\nvec4 hook() { return HOOKED_tex(HOOKED_pos); }\n'
  assert.equal(parseGlslDescription(sampleGlsl), 'Sample FSRCNNX Upscaler')
  assert.equal(isValidGlslShaderText(sampleGlsl), true)
  assert.equal(isValidGlslShaderText('not a shader at all'), false)

  // Verify every shader referenced by ANIME4K_MODE_CHAINS is bundled in common/resources/shaders/anime4k
  const bundledDir = path.resolve(new URL('../common/resources/shaders/anime4k', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  for (const [modeKey, modeDef] of Object.entries(ANIME4K_MODE_CHAINS)) {
    for (const f of [...modeDef.fast, ...modeDef.hq]) {
      assert.ok(fs.existsSync(path.join(bundledDir, f)), `bundled Anime4K shader missing for mode ${modeKey}: ${f}`)
    }
  }

  // Static guardrails: Anime4K is bundled by default with no download prompts or GitHub ZIP downloads
  const playerTabSrc = fs.readFileSync(new URL('../common/routes/settings/tabs/PlayerTab.svelte', import.meta.url), 'utf8')
  const playerPageSrc = fs.readFileSync(new URL('../common/routes/player/PlayerPage.svelte', import.meta.url), 'utf8')
  const mpvKtSrc = fs.readFileSync(new URL('../capacitor/android/app/src/main/java/watch/shiro/plugin/MpvPlayer.kt', import.meta.url), 'utf8')
  const electronShadersSrc = fs.readFileSync(new URL('../electron/src/main/mpv/shaders.js', import.meta.url), 'utf8')
  assert.doesNotMatch(playerTabSrc, /needs download|Download Anime4K|installAnime4K/i, 'PlayerTab must not prompt to download Anime4K')
  assert.doesNotMatch(playerPageSrc, /download Anime4K|needs Anime4K/i, 'PlayerPage must not prompt to download Anime4K')
  assert.doesNotMatch(mpvKtSrc, /github\.com\/bloc97\/Anime4K|fun installAnime4K/i, 'MpvPlayer.kt must use bundled Anime4K with no download')
  assert.doesNotMatch(electronShadersSrc, /installAnime4K|removeAnime4K/i, 'Electron shader manager must use bundled Anime4K with no download')

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-shaders-test-'))
  try {
    const mgr = createShaderManager(tmpDir, { bundledAnime4kDir: bundledDir })
    const inv = mgr.listShaders()
    assert.equal(inv.anime4kInstalled, true, 'bundled Anime4K is available immediately with no download')
    assert.ok(inv.anime4kCount >= 37, 'all bundled Anime4K shaders are listed')

    // Official 6-file Mode A chain resolves directly from bundled shaders
    const modeAChain = mgr.resolveShaderChain('a4k-auto', [], { quality: 'fast', videoHeight: 1080 })
    assert.equal(modeAChain.missingAnime4K, false)
    assert.equal(modeAChain.files.length, 6)
    const modeHeavyHqChain = mgr.resolveShaderChain('a4k-heavy', [], { quality: 'hq', videoHeight: 720 })
    assert.equal(modeHeavyHqChain.missingAnime4K, false)
    assert.equal(modeHeavyHqChain.files.length, 7)

    // Import valid & invalid custom shaders
    const validSrc = path.join(tmpDir, 'FSRCNNX_x2_8-0-4-1.glsl')
    const invalidSrc = path.join(tmpDir, 'bad.glsl')
    fs.writeFileSync(validSrc, sampleGlsl, 'utf8')
    fs.writeFileSync(invalidSrc, 'plain text without hooks', 'utf8')
    const imp = mgr.importShaderFiles([validSrc, invalidSrc])
    assert.deepEqual(imp.imported, ['FSRCNNX_x2_8-0-4-1.glsl'])
    assert.equal(imp.rejected.length, 1)
    assert.equal(imp.customShaders[0].desc, 'Sample FSRCNNX Upscaler')

    const customChain = mgr.resolveShaderChain('custom', ['FSRCNNX_x2_8-0-4-1.glsl'])
    assert.equal(customChain.files.length, 1)
    assert.ok(customChain.files[0].endsWith('FSRCNNX_x2_8-0-4-1.glsl'))

    mgr.deleteCustomShader('FSRCNNX_x2_8-0-4-1.glsl')
    assert.equal(mgr.listShaders().customShaders.length, 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

// 9. Video EQ, HDR tone-mapping, PC audio output devices, subtitle auto-sync args, and new setting defaults
{
  const eqEngine = new MockEngineAdapter()
  await eqEngine.mount(null)
  await eqEngine.setVideoEq({ brightness: 15, contrast: -10, saturation: 20, gamma: -5 })
  assert.deepEqual(eqEngine._videoEq, { brightness: 15, contrast: -10, saturation: 20, gamma: -5 })
  await eqEngine.setToneMapping('bt.2446a')
  assert.equal(eqEngine._toneMapping, 'bt.2446a')
  await eqEngine.setAudioDevice('wasapi/{test-device}')
  assert.equal(eqEngine._audioDevice, 'wasapi/{test-device}')
  const devs = await eqEngine.getAudioDevices()
  assert.ok(Array.isArray(devs) && devs.some((d) => d.name === 'auto'))

  const { buildSubtitleSyncArgs, detectSubtitleSyncTool } = await import('../electron/src/main/mpv/subtitleSync.js')
  assert.deepEqual(buildSubtitleSyncArgs('alass', '/v.mkv', '/in.ass', '/out.ass'), ['/v.mkv', '/in.ass', '/out.ass'])
  assert.deepEqual(buildSubtitleSyncArgs('ffsubsync', '/v.mkv', '/in.srt', '/out.srt'), ['/v.mkv', '-i', '/in.srt', '-o', '/out.srt'])
  const probe = detectSubtitleSyncTool()
  assert.equal(typeof probe.available, 'boolean')
  assert.equal(typeof probe.tool, 'string')

  const { defaults } = await import('../common/modules/util.js')
  assert.equal(defaults.remoteNotifyNewEpisodes, false, 'PC new episode phone notifications must default OFF')
  assert.equal(defaults.offlineMaxGb, 5)
  assert.equal(defaults.playerAudioDevice, 'auto')
  assert.equal(defaults.playerAudioChannels, 'auto')
  assert.equal(defaults.playerAudioEq, 'flat')
  assert.equal(defaults.playerToneMapping, 'auto')
  assert.equal(defaults.playerVideoBrightness, 0)
  assert.equal(defaults.androidSubtitleFont, '')
  assert.equal(defaults.secondarySubPos, 5)
  assert.equal(defaults.screenshotSaveToDisk, true)
  assert.equal(defaults.screenshotIncludeSubs, true)

  // Audio channel mix, EQ presets, secondary sub styling, and subtitle line copy
  await eqEngine.setAudioChannels('stereo')
  assert.equal(eqEngine._audioChannels, 'stereo')
  await eqEngine.setAudioChannels('mono')
  assert.equal(eqEngine._audioChannels, 'mono')
  await eqEngine.setAudioEq('vocal')
  assert.equal(eqEngine._audioEq, 'vocal')
  await eqEngine.setSecondarySubStyle({ pos: 12, assOverride: 'force' })
  assert.deepEqual(eqEngine._secondarySubStyle, { pos: 12, assOverride: 'force' })
  const subText = await eqEngine.getSubtitleText()
  assert.equal(typeof subText.primary, 'string')
  assert.ok(subText.primary.length > 0)

  // Local List MAL XML & JSON export/import round-trip
  const { exportLocalListToMalXml, parseMalXmlImport, exportLocalListToJson, parseLocalListJson } = await import('../common/modules/localList/exportImport.js')
  const sampleList = [
    { mediaId: 154587, idMal: 52991, status: 'COMPLETED', progress: 28, score: 10, repeat: 1, completedAt: { year: 2026, month: 12, day: 6 } },
    { mediaId: 16498, idMal: 16498, status: 'CURRENT', progress: 12, score: 9, repeat: 0 }
  ]
  const sampleMedia = {
    154587: { id: 154587, idMal: 52991, title: { userPreferred: 'Frieren: Beyond Journey\'s End' }, episodes: 28 },
    16498: { id: 16498, idMal: 16498, title: { userPreferred: 'Attack on Titan' }, episodes: 25 }
  }
  const xmlOut = exportLocalListToMalXml(sampleList, sampleMedia)
  assert.ok(xmlOut.includes('<myanimelist>') && xmlOut.includes('<series_animedb_id>52991</series_animedb_id>'))
  const xmlParsed = parseMalXmlImport(xmlOut)
  assert.equal(xmlParsed.length, 2)
  assert.equal(xmlParsed[0].idMal, 52991)
  assert.equal(xmlParsed[0].mediaId, 154587)
  assert.equal(xmlParsed[0].status, 'COMPLETED')
  assert.equal(xmlParsed[0].score, 10)
  assert.deepEqual(xmlParsed[0].completedAt, { year: 2026, month: 12, day: 6 })
  const jsonOut = exportLocalListToJson(sampleList, sampleMedia)
  const jsonParsed = parseLocalListJson(jsonOut)
  assert.equal(jsonParsed.length, 2)
  assert.equal(jsonParsed[1].mediaId, 16498)
  assert.equal(jsonParsed[1].status, 'CURRENT')

  // Clip & GIF Recorder (bundled ffmpeg args: MP4+subs default, clean MP4, WebM, palette GIF)
  const { escapeFfmpegFilterPath, sanitizeClipFilename, buildClipExportArgs, getClipRecorderStatus } = await import('../electron/src/main/mpv/clipRecorder.js')
  assert.equal(escapeFfmpegFilterPath("C:\\Anime\\Show's [Ep 1].mkv"), "C\\:/Anime/Show'\\\\\\''s \\[Ep 1\\].mkv")
  assert.equal(sanitizeClipFilename('Frieren: Ep 12?', 'mp4'), 'Frieren Ep 12.mp4')
  assert.equal(sanitizeClipFilename('clip.mkv', 'gif'), 'clip.gif')
  const mp4SubArgs = buildClipExportArgs({ videoPath: 'D:\\Anime\\ep1.mkv', startSec: 12.5, endSec: 22.5, outputPath: 'D:\\out.mp4' })
  assert.ok(mp4SubArgs.includes('-copyts'), 'default MP4 clip includes -copyts for accurate subtitle burn-in')
  assert.ok(mp4SubArgs.includes('-vf'), 'default MP4 clip burns subtitles by default')
  assert.ok(mp4SubArgs.includes('libx264') && mp4SubArgs.includes('+faststart'))
  const mp4CleanArgs = buildClipExportArgs({ videoPath: 'D:\\Anime\\ep1.mkv', startSec: 12.5, endSec: 22.5, includeSubs: false, outputPath: 'D:\\clean.mp4' })
  assert.equal(mp4CleanArgs.includes('-vf'), false, 'clean MP4 clip omits subtitle filter')
  const webmArgs = buildClipExportArgs({ videoPath: 'D:\\Anime\\ep1.mkv', startSec: 5, endSec: 10, format: 'webm', includeSubs: false, outputPath: 'D:\\out.webm' })
  assert.ok(webmArgs.includes('libvpx-vp9') && webmArgs.includes('libopus'))
  const gifArgs = buildClipExportArgs({ videoPath: 'D:\\Anime\\ep1.mkv', startSec: 5, endSec: 10, format: 'gif', includeSubs: true, gifFps: 24, gifWidth: 480, outputPath: 'D:\\out.gif' })
  const gifVf = gifArgs[gifArgs.indexOf('-vf') + 1]
  assert.ok(gifVf.includes('palettegen') && gifVf.includes('fps=24') && gifVf.includes('scale=480:-1'))

  // On-demand Clip Maker manager (SHA-256 pin before execution -> verify -> auto-update -> delete on disable)
  const fsMod = await import('node:fs')
  const osMod = await import('node:os')
  const pathMod = await import('node:path')
  const cryptoMod = await import('node:crypto')
  const zlibMod = await import('node:zlib')
  const { createClipEngineManager, getPlatformClipAsset, CLIP_ENGINE_RELEASE, CLIP_ENGINE_SHA256 } = await import('../electron/src/main/mpv/clipEngineManager.js')
  assert.ok(getPlatformClipAsset('win32', 'x64')?.url.endsWith('.gz'))
  assert.match(getPlatformClipAsset('win32', 'x64')?.sha256 || '', /^[a-f0-9]{64}$/)
  // Guard exact known-good b6.1.1 SHA-256 digests so a typo cannot silently ship.
  assert.deepEqual(CLIP_ENGINE_SHA256, {
    'win32-x64': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
    'darwin-arm64': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
    'darwin-x64': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
    'linux-x64': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
    'linux-arm64': '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0'
  })
  assert.equal(getPlatformClipAsset('sunos', 'sparc'), null)
  const clipTmpDir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'shiro-clip-engine-test-'))
  try {
    const fakeGz = zlibMod.gzipSync(Buffer.alloc(2048, 0x41))
    const fakeGzSha = cryptoMod.createHash('sha256').update(fakeGz).digest('hex')
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: (h) => (String(h).toLowerCase() === 'content-length' ? String(fakeGz.length) : null) },
      body: new ReadableStream({
        start (ctrl) {
          ctrl.enqueue(new Uint8Array(fakeGz))
          ctrl.close()
        }
      })
    })
    // Tamper check: mismatched SHA-256 must fail BEFORE verifyBinaryImpl is ever invoked and clean up .part file.
    let tamperVerifyCalls = 0
    const tamperMgr = createClipEngineManager({
      rootDir: pathMod.join(clipTmpDir, 'clip-engine-tamper'),
      platform: 'win32',
      arch: 'x64',
      fetchImpl: mockFetch,
      verifyBinaryImpl: () => { tamperVerifyCalls++; return true }
    })
    const tamperRes = await tamperMgr.install()
    assert.equal(tamperRes.ok, false, 'tampered download must be rejected')
    assert.match(tamperRes.error, /integrity check/i)
    assert.equal(tamperVerifyCalls, 0, 'tampered binary must NEVER be executed')
    assert.equal(fsMod.existsSync(`${tamperMgr.binaryPath}.part`), false, 'failed download removes .part file')

    // Valid SHA-256: downloads, verifies, installs, and deletes cleanly on disable.
    const mgr = createClipEngineManager({
      rootDir: pathMod.join(clipTmpDir, 'clip-engine'),
      platform: 'win32',
      arch: 'x64',
      fetchImpl: mockFetch,
      expectedSha256: fakeGzSha,
      verifyBinaryImpl: (p) => fsMod.existsSync(p) && fsMod.statSync(p).size === 2048
    })
    assert.equal(mgr.getStatus().installed, false)
    const inst = await mgr.install()
    assert.equal(inst.ok, true)
    assert.equal(mgr.getStatus().installed, true)
    assert.equal(mgr.getStatus().version, CLIP_ENGINE_RELEASE)
    assert.ok(fsMod.existsSync(mgr.getInstalledBinaryPath()))
    const rem = await mgr.sync(false)
    assert.equal(rem.ok, true)
    assert.equal(mgr.getStatus().installed, false)
    assert.equal(fsMod.existsSync(mgr.engineDir), false, 'disabling Clip Maker deletes its folder from disk')
  } finally {
    fsMod.rmSync(clipTmpDir, { recursive: true, force: true })
  }

  // Shared Player Keybinds Registry (unique defaults, reload persistence, conflict swapping, single-source desc)
  const { PLAYER_KEYBIND_CATALOG, resolveKeybindMap, computeRemapResult, formatKeyCode, registerPlayerKeybinds } = await import('../common/modules/player/keybindRegistry.js')
  const defIds = new Set(PLAYER_KEYBIND_CATALOG.map((c) => c.id))
  const defCodes = new Set(PLAYER_KEYBIND_CATALOG.map((c) => c.defaultCode))
  assert.equal(defIds.size, PLAYER_KEYBIND_CATALOG.length, 'every keybind id is unique')
  assert.equal(defCodes.size, PLAYER_KEYBIND_CATALOG.length, 'zero default key collisions in catalog')
  const resolvedKb = resolveKeybindMap({ screenshot_monitor: { code: 'KeyP' } })
  assert.equal(resolvedKb.screenshot_monitor, 'KeyP', 'user remap persists across reload')
  const remapped = computeRemapResult({ screenshot_monitor: 'KeyX', screenshot_clean: 'KeyZ' }, 'screenshot_monitor', 'KeyZ')
  assert.equal(remapped.ok, true)
  assert.equal(remapped.nextById.screenshot_monitor, 'KeyZ')
  assert.equal(remapped.nextById.screenshot_clean, 'KeyX', 'conflict swaps cleanly')
  assert.equal(remapped.swappedWithId, 'screenshot_clean')
  assert.equal(formatKeyCode('BracketLeft'), '[')
  assert.equal(formatKeyCode('KeyR'), 'R')
  let capturedBinds = null
  registerPlayerKeybinds({ KeyV: { id: 'toggle_gain', desc: 'Stale Name' } }, { set: (v) => { capturedBinds = v } })
  assert.equal(capturedBinds?.KeyV?.desc, 'Toggle Volume Boost', 'registerPlayerKeybinds enforces catalog description')

  const { getEffectiveKeybinds } = await import('../common/modules/player/keybindRegistry.js')
  const descOf = (opts) => getEffectiveKeybinds(opts).filter((k) => /^fast_/.test(k.id)).map((k) => k.desc)
  assert.deepEqual(descOf({ seekSeconds: 7 }), ['Rewind 7s', 'Fast Forward 7s'], 'the keys say how far they move')
  assert.deepEqual(descOf(), ['Rewind', 'Fast Forward'])

  // The key an action has now, and what it is called on the viewer's keyboard
  {
    const keys = await import('../common/modules/player/keybindRegistry.js')
    let live = null
    let told = null
    const store = { set (v) { live = v; told?.(v) }, subscribe (fn) { told = fn; fn(live); return () => { told = null } } }
    const entries = Object.fromEntries(keys.PLAYER_KEYBIND_CATALOG.map(({ id, defaultCode }) => [defaultCode, { id }]))
    keys.registerPlayerKeybinds(entries, store)
    const names = () => ['volume_off', 'history', 'frame_next_or_sub_delay', 'fast_rewind'].map(keys.keyNameOfAction)
    assert.deepEqual(names(), ['M', '[', '.', '←'], 'no layout known: the names as before')

    keys.remapPlayerKeybind('episode_drawer', 'KeyQ')
    assert.equal(keys.actionOfPress({ code: 'KeyQ' }), 'episode_drawer')
    assert.equal(keys.actionOfPress({ code: 'KeyE' }), '', 'the old key no longer does it')
    assert.equal(keys.keyNameOfAction('episode_drawer'), 'Q')
    // Dragged on the player's keyboard picture: only the store changes
    store.set({ ...live, KeyJ: live.KeyM, KeyM: live.KeyJ })
    assert.equal(keys.keyNameOfAction('volume_off'), 'J')
    keys.resetAllPlayerKeybinds()

    // A French keyboard: A is where Q is, M is where ; is, and the key of . types :
    keys.setKeyboardLayout(new Map([['KeyQ', 'a'], ['KeyA', 'q'], ['Semicolon', 'm'], ['KeyM', ','], ['Comma', ';'], ['Period', ':'], ['BracketLeft', '^'], ['KeyE', 'e']]))
    assert.equal(keys.actionOfPress({ code: 'Semicolon' }), 'volume_off', 'M mutes wherever it sits')
    assert.deepEqual(names(), ['M', '^', ':', '←'], 'a key known by its place is called what is printed there')
    assert.equal(keys.remapPlayerKeybind('cycle_audio', 'KeyQ').code, 'KeyA', 'the key marked A was pressed')
    assert.equal(keys.actionOfPress({ code: 'KeyQ' }), 'cycle_audio', 'and it does what it was given')
    assert.equal(keys.eventCodeOfAction('cycle_audio'), 'KeyQ')
    const ran = []
    store.set({ KeyA: { id: 'deblur', fn: (e) => ran.push(['A', e]) }, KeyQ: { id: 'list', fn: () => ran.push(['Q']) } })
    keys.runPictureKey('KeyA', 'the click')
    keys.runPictureKey('KeyW', 'the click')
    assert.deepEqual(ran, [['A', 'the click']], 'the key marked A on the picture does what A does')
    keys.registerPlayerKeybinds(entries, store)
    keys.setKeyboardLayout(null)
    keys.resetAllPlayerKeybinds()

    const asks = (code, repeat) => keys.asksOnce({ code, repeat }, 'episode_drawer', 'chapters_drawer')
    assert.deepEqual([asks('KeyE', false), asks('KeyU', false), asks('KeyE', true), asks('KeyN', false)], [true, true, false, false], 'a held key does not close what it opened')

    const held = (code) => keys.repeatsWhenHeld({ code })
    assert.deepEqual(['ArrowRight', 'ArrowUp', 'Equal', 'KeyN', 'KeyM', 'Space'].map(held), [true, true, true, false, false, false])
  }

  // The player's episode list of a show with an episode 0, and its last episode
  {
    const { drawerNumbers, countedEpisode } = await import('../common/routes/player/drawerNumbers.js')
    assert.deepEqual(drawerNumbers({ hasZero: true, counts: [4, 4, 0], own: [2] }), [0, 1, 2, 3])
    assert.deepEqual(drawerNumbers({ hasZero: true, counts: [4], own: [4] }), [0, 1, 2, 3, 4], 'a saved episode has the show\'s own number')
    assert.deepEqual(drawerNumbers({ counts: [3, null, 0], own: [undefined] }), [1, 2, 3])
    assert.deepEqual(drawerNumbers({}), [])
    assert.equal(countedEpisode(12, true), 13, 'episode 12 is the last of 13')
    assert.equal(countedEpisode(12, false), 12)
  }

  // Single-group episode picker & full-series single-group helpers
  const { pickBestGroupRowForEpisode, collectGroupEpisodesFromList, entireAnimeEpisodeList } = await import('../common/modules/seasonal/grab/groupEpisodes.js')
  const sampleRows = [
    { title: '[SubsPlease] Frieren - 01 (720p).mkv', link: 'magnet:?xt=1', seeders: 40, parseObject: { release_group: 'SubsPlease', episode_number: '1', video_resolution: '720p' } },
    { title: '[SubsPlease] Frieren - 01 (1080p).mkv', link: 'magnet:?xt=2', seeders: 25, parseObject: { release_group: 'SubsPlease', episode_number: '1', video_resolution: '1080p' } },
    { title: '[SubsPlease] Frieren - 01-28 Batch (1080p)', link: 'magnet:?xt=3', batch: true, seeders: 200, parseObject: { release_group: 'SubsPlease' } },
    { title: '[Erai-raws] Frieren - 01 (1080p).mkv', link: 'magnet:?xt=4', seeders: 99, parseObject: { release_group: 'Erai-raws', episode_number: '1', video_resolution: '1080p' } },
    { title: '[SubsPlease] Frieren - 02 (1080p).mkv', link: 'magnet:?xt=5', seeders: 30, parseObject: { release_group: 'SubsPlease', episode_number: '2', video_resolution: '1080p' } }
  ]
  const pickedEp1 = pickBestGroupRowForEpisode(sampleRows.slice(0, 4), 'subsplease', { resolution: '1080' })
  assert.equal(pickedEp1.link, 'magnet:?xt=2', 'picks non-batch 1080p row from exact group')
  const groupEps = collectGroupEpisodesFromList(sampleRows, 'SubsPlease', { resolution: '1080' })
  assert.deepEqual(groupEps.map((e) => e.episode), [1, 2])
  assert.equal(groupEps[0].result.link, 'magnet:?xt=2')
  assert.deepEqual(entireAnimeEpisodeList(4), [1, 2, 3, 4])

  // Franchise Watch-Order Graph builder
  const { buildFranchiseWatchOrder } = await import('../common/modules/anime/franchiseGraph.js')
  const s1 = {
    id: 101, title: { userPreferred: 'Season 1' }, seasonYear: 2021, format: 'TV', episodes: 12,
    mediaListEntry: { status: 'COMPLETED' },
    relations: { edges: [{ relationType: 'SEQUEL', node: { id: 102, type: 'ANIME', format: 'TV', title: { userPreferred: 'Season 2' }, seasonYear: 2023 } }] }
  }
  const s3 = {
    id: 103, title: { userPreferred: 'Season 3' }, seasonYear: 2025, format: 'TV', episodes: 12,
    mediaListEntry: { status: 'PLANNING' },
    relations: { edges: [{ relationType: 'PREQUEL', node: { id: 102, type: 'ANIME', format: 'TV' } }] }
  }
  const s2 = {
    id: 102, title: { userPreferred: 'Season 2' }, seasonYear: 2023, format: 'TV', episodes: 12,
    mediaListEntry: { status: 'CURRENT' },
    relations: {
      edges: [
        { relationType: 'PREQUEL', node: s1 },
        { relationType: 'SEQUEL', node: s3 },
        { relationType: 'SIDE_STORY', node: { id: 104, type: 'ANIME', format: 'OVA', title: { userPreferred: 'Special OVA' }, seasonYear: 2024 } }
      ]
    }
  }
  const fg = buildFranchiseWatchOrder(s2, { mediaLookup: { 101: s1, 102: s2, 103: s3 } })
  assert.deepEqual(fg.mainChain.map((n) => n.id), [101, 102, 103])
  assert.equal(fg.mainChain[1].isCurrent, true)
  assert.equal(fg.sideBranches.length, 1)
  assert.equal(fg.sideBranches[0].id, 104)
  assert.equal(fg.completedCount, 1)
  assert.equal(fg.totalCount, 4)

  // Gamepad navigation key mapping
  const { readGamepadPressedKeys } = await import('../common/modules/lib/gamepadNavigate.js')
  const mkGp = (pressedIndices = [], axes = [0, 0]) => ({
    axes,
    buttons: Array.from({ length: 16 }, (_, idx) => ({ pressed: pressedIndices.includes(idx), value: pressedIndices.includes(idx) ? 1 : 0 }))
  })
  assert.ok(readGamepadPressedKeys(mkGp([12]), { inPlayer: false }).includes('ArrowUp'))
  assert.ok(readGamepadPressedKeys(mkGp([0]), { inPlayer: false }).includes('Enter'))
  assert.ok(readGamepadPressedKeys(mkGp([1]), { inPlayer: false }).includes('Escape'))
  assert.ok(readGamepadPressedKeys(mkGp([2]), { inPlayer: true }).includes('Space'))
  assert.ok(readGamepadPressedKeys(mkGp([3]), { inPlayer: true }).includes('PlayerMenu'))
  assert.deepEqual(readGamepadPressedKeys(mkGp([6, 7]), { inPlayer: true }), ['VolumeDown', 'VolumeUp'], 'the triggers are the volume, not arrows')
  assert.ok(readGamepadPressedKeys(mkGp([4]), { inPlayer: true }).includes('PageUp'))
  assert.ok(readGamepadPressedKeys(mkGp([5]), { inPlayer: true }).includes('PageDown'))
  assert.ok(readGamepadPressedKeys(mkGp([], [0.85, 0]), { inPlayer: false }).includes('ArrowRight'))
}

// 5.1 surround audio detection for Dialogue Boost + normalized track channel fields
{
  const { is51ChannelSpec, is51AudioTrack, isActiveMpvAudio51 } = await import('../common/modules/player/audioChannels.js')
  assert.equal(is51ChannelSpec('5.1', 6), true)
  assert.equal(is51ChannelSpec('5.1(side)', 6), true)
  assert.equal(is51ChannelSpec('5.1(back)', 6), true)
  assert.equal(is51ChannelSpec('fl-fr-fc-lfe-bl-br', 6), true)
  assert.equal(is51ChannelSpec('fl-fr-fc-lfe-sl-sr', 6), true)
  assert.equal(is51ChannelSpec('', 6), true)
  assert.equal(is51ChannelSpec('unknown6', 6), true)
  assert.equal(is51ChannelSpec('stereo', 2), false)
  assert.equal(is51ChannelSpec('2.0', 2), false)
  assert.equal(is51ChannelSpec('mono', 1), false)
  assert.equal(is51ChannelSpec('5.0(side)', 5), false)
  assert.equal(is51ChannelSpec('6.0', 6), false)
  assert.equal(is51ChannelSpec('7.1', 8), false)
  assert.equal(is51ChannelSpec('', 2), false)

  const tracksWithChannels = normalizeMpvTrackList([
    { id: 1, type: 'audio', lang: 'jpn', title: 'Japanese 2.0', 'demux-channels': 'stereo', 'demux-channel-count': 2, selected: false },
    { id: 2, type: 'audio', lang: 'eng', title: 'English 5.1', 'demux-channels': '5.1(side)', 'demux-channel-count': 6, selected: true }
  ])
  assert.equal(tracksWithChannels.audio[0].channels, 'stereo')
  assert.equal(tracksWithChannels.audio[0].channelCount, 2)
  assert.equal(tracksWithChannels.audio[1].channels, '5.1(side)')
  assert.equal(tracksWithChannels.audio[1].channelCount, 6)
  assert.equal(is51AudioTrack(tracksWithChannels.audio[0]), false)
  assert.equal(is51AudioTrack(tracksWithChannels.audio[1]), true)

  // Raw mpv track-list takes priority over downmixed audio-params
  assert.equal(isActiveMpvAudio51(
    [
      { id: 1, type: 'audio', selected: false, 'demux-channels': 'stereo', 'demux-channel-count': 2 },
      { id: 2, type: 'audio', selected: true, 'demux-channels': '5.1(side)', 'demux-channel-count': 6 }
    ],
    { channels: 'stereo', 'channel-count': 2 }
  ), true, '5.1 source track stays 5.1 even if downmixed')
  assert.equal(isActiveMpvAudio51(
    [
      { id: 1, type: 'audio', selected: true, 'demux-channels': 'stereo', 'demux-channel-count': 2 },
      { id: 2, type: 'audio', selected: false, 'demux-channels': '5.1', 'demux-channel-count': 6 }
    ],
    { channels: '5.1', 'channel-count': 6 }
  ), false, 'selected stereo track does not trigger Dialogue Boost')
  assert.equal(isActiveMpvAudio51(
    [{ id: 1, type: 'audio', selected: true }],
    { channels: '5.1', 'channel-count': 6 }
  ), true, 'falls back to audio-params when demux channel info is missing')
  assert.equal(isActiveMpvAudio51([], null), false)

  // Dialogue boost is shown in general (simple) settings alongside Night mode
  const playerTabSrc = readFileSync(new URL('../common/routes/settings/tabs/PlayerTab.svelte', import.meta.url), 'utf8')
  const nightIdx = playerTabSrc.indexOf("title='Night mode (volume leveling)'")
  const dialogueIdx = playerTabSrc.indexOf("title='Dialogue boost'")
  const simpleGateAfterNight = playerTabSrc.indexOf('{#if !simple}', nightIdx)
  assert.ok(nightIdx > 0 && dialogueIdx > nightIdx && simpleGateAfterNight > dialogueIdx, 'Dialogue boost sits in general settings alongside Night mode')
}

// The desktop player's own side, with a stand-in for the native player.
{
  const { register } = await import('node:module')
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'shiro-mpv-main-'))
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    electron: stub(`export const app = { getPath: () => ${JSON.stringify(dir)}, getAppPath: () => ${JSON.stringify(dir)}, isPackaged: false }; export const sharedTexture = null`),
    'electron-libmpv': stub('export default class { constructor (o) { this.o = o; globalThis.__mpvMade(this) } initialize () { return { ok: true } } property () {} observeProperty () {} getRawProperty () { return null } releaseFrame () {} destroy () {} resize () {} command (...a) { return globalThis.__mpvCommand(this, a) } commandSync (...a) { return globalThis.__mpvCommand(this, a) } }')
  }
  register(stub(`const stubs = ${JSON.stringify(stubs)}; export const resolve = (s, c, next) => stubs[s] ? { shortCircuit: true, url: stubs[s] } : next(s, c)`))
  globalThis.__mpvMade = () => {}
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  // A preview picture belongs to the moment it was asked for, or there is none.
  const { ElectronMpvThumbnailer } = await import('../electron/src/main/mpv/thumbnailer.js')
  let shows = -1
  let seekMs = 5
  globalThis.__mpvCommand = (player, [name, arg]) => {
    const arrive = (at, ms) => setTimeout(() => { shows = at; player.o.onEvent({ type: 'playback-restart' }) }, ms)
    if (name === 'loadfile') setTimeout(() => { player.o.onEvent({ type: 'file-loaded' }); arrive(0, 30) }, 5)
    if (name === 'seek') arrive(Number(arg), seekMs)
    if (name === 'screenshot-to-file') writeFileSync(arg, String(shows))
    return 0
  }
  const thumbs = new ElectronMpvThumbnailer()
  const at = async (timeSec) => {
    const got = await thumbs.getThumbnail({ url: 'http://127.0.0.1/a.mkv', timeSec })
    return got ? Number(Buffer.from(got.bytes).toString()) : null
  }
  assert.equal(await at(50), 50, 'not the start, where the file opened a moment later')
  seekMs = 2700
  assert.equal(await at(100), null, 'a jump that takes too long gives no picture')
  seekMs = 400
  assert.equal(await at(200), 200, 'and its late arrival does not pass for the next one')
  await thumbs.destroy()

  // The track menu shows a subtitle's own name; only the file on disk gets a plain one.
  const { ElectronMpvController } = await import('../electron/src/main/mpv/controller.js')
  const added = []
  globalThis.__mpvCommand = (_player, args) => { if (args[0] === 'sub-add') added.push(args); return 0 }
  const main = new ElectronMpvController(null, { info () {}, warn () {}, error () {} })
  assert.equal(main.init().ok, true)
  for (const name of ['Zażółć gęślą.ass', '葬送のフリーレン 01.ass', '../Fate/Zero 1.5.srt', '']) assert.equal((await main.addSubtitleContent({ content: 'x', name })).ok, true)
  assert.deepEqual(added.map((args) => args[3]), ['Zażółć gęślą', '葬送のフリーレン 01', '../Fate/Zero 1.5', 'Subtitle'])
  for (const [, file] of added) assert.match(file.slice(join(dir, 'tmp', 'mpv-subs').length + 1), /^[\w.\-()[\] ]+$/)
  await main.destroy()

  // A list of addresses that calls itself a video is not opened, from the disk or from a server; a server's key stays with it.
  const { isReferenceHead, inspectMedia } = await import('../electron/src/main/mpv/mediaHead.js')
  const mkv = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 0, 0, 0])
  const utf16 = (text) => Buffer.from('\ufeff' + text, 'utf16le')
  for (const list of ['#EXTM3U\nhttp://a.example/b', '\r\n #extm3u\n', '\ufeff#EXTM3U\n', '# mpv EDL v0\nhttp://a', 'ffconcat version 1.0\n', '[playlist]\nFile1=a', '[Reference]\nRef1=a',
    '[InternetShortcut]\nURL=a', 'FILE "a" WAVE\n', 'REM a\n', '<?xml version="1.0"?><MPD a>', 'v=0\nc=IN IP4 10.0.0.1', 'PK\x03\x04aa', 'Rar!\x1a\x07', utf16('#EXTM3U\n'), utf16('#EXTM3U\n').swap16()]) {
    assert.equal(isReferenceHead(Buffer.from(list)), true, String(list))
  }
  for (const start of ['', '\0'.repeat(4096), '\x1aE\xdf\xa3\x01\0', '\0\0\0 ftypisom', 'RIFF\x10\0\0\0AVI LIST', 'G@\0\x10', '\0\0\0\0G@\0\x10', 'OggS\0\x02', 'FLV\x01\x05\0', '0&\xb2u\x8ef\xcf\x11',
    '.RMF\0\0\0\x12', '\0\0\x01\xba', 'junk before it \x1aE\xdf\xa3', '\xff\xfe\x1aE\xdf\xa3\x01\0', '\xef\xbb\xbf\x1aE\xdf\xa3']) {
    assert.equal(isReferenceHead(Buffer.from(start, 'latin1')), false, start.slice(0, 20))
  }

  const http = await import('node:http')
  const asked = []
  const pages = {
    '/real.mkv': mkv, '/fake.mkv': '#EXTM3U\nhttp://localhost/a', '/own/index.m3u8': '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:1,\n0.ts\n',
    '/far/index.m3u8': '#EXTM3U\n#EXTINF:1,\nhttp://other.example/0.ts\n', '/local/index.m3u8': '#EXTM3U\n', '/remote/v1/stream/a': mkv
  }
  const servers = await Promise.all(['first', 'other'].map((name) => new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const at = req.url.split('?')[0]
      asked.push([name, at, req.headers['x-emby-token']])
      if (at === '/slow.mkv') return
      if (at === '/moved.mkv') return res.writeHead(302, { location: `${other}/real.mkv` }).end()
      res.writeHead(pages[at] ? 200 : 404).end(pages[at])
    })
    server.listen(0, '127.0.0.1', () => resolve(server))
  })))
  const [first, other] = servers.map((server) => `http://127.0.0.1:${server.address().port}`)
  const libraryFs = await import('../electron/src/main/libraryFs.js')
  const disk = (name, content) => { const file = join(dir, name); writeFileSync(file, content); libraryFs.registerPickedVideoFile(file); return file }
  const opened = []
  const set = {}
  globalThis.__mpvMade = (player) => { player.property = (name, value) => { set[name] = value } }
  globalThis.__mpvCommand = (_player, [name, ...rest]) => {
    if (name === 'change-list') { if (rest[1] === 'clr') set.headers = []; else set.headers.push(rest[2]) }
    if (name === 'loadfile') opened.push([rest[0], set['access-references'], set.headers.join()])
    return 0
  }
  const headers = { 'X-Emby-Token': 'secret' }
  const player = new ElectronMpvController(null, { info () {}, warn () {}, error () {} })
  const open = async (source) => { opened.length = 0; const res = await player.load(source); return res.ok ? opened[0] : res.code }
  try {
    assert.equal(await open({ localPath: disk('fake.mkv', '#EXTM3U\n\\\\other\\share\\a.mkv') }), 'unsupported')
    assert.equal((await open({ localPath: disk('real.mkv', mkv) }))[1], 'yes', 'chapters in the files beside it')
    assert.equal((await open({ localPath: disk('coming.mkv', Buffer.alloc(5000)) }))[1], 'no')
    if (process.platform === 'win32') {
      mkdirSync(join(dir, 'Show.'))
      assert.match((await open({ localPath: disk('Show./01.mkv', mkv) }))[0], /^\\\\\?\\.*\\Show\.\\01\.mkv$/, 'the player would look in "Show"')
    }
    assert.equal(await open({ url: `${first}/fake.mkv`, headers }), 'unsupported')
    assert.deepEqual(await open({ url: `${first}/real.mkv`, headers }), [`${first}/real.mkv`, 'no', 'X-Emby-Token: secret'])
    assert.deepEqual(await open({ url: `${first}/moved.mkv`, headers }), [`${other}/real.mkv`, 'no', ''])
    assert.deepEqual(await open({ url: `${first}/own/index.m3u8`, headers }), [`${first}/own/index.m3u8`, 'yes', 'X-Emby-Token: secret'])
    assert.deepEqual(await open({ url: `${first}/far/index.m3u8`, headers }), [`${first}/far/index.m3u8`, 'yes', ''])
    assert.equal(await open({ url: `${first}/local/index.m3u8` }), 'unsupported', 'a name a stranger chose')
    asked.length = 0
    await open({ url: `${first}/remote/v1/stream/a?quality=720p`, headers })
    assert.deepEqual(asked, [], 'a conversion is not started twice')
    assert.deepEqual((await inspectMedia(`${first}/slow.mkv`, headers, { timeoutMs: 100 })), { isRefused: false, target: `${first}/slow.mkv`, headers, followsReferences: false })
    assert.deepEqual(asked.filter(([name, , key]) => name === 'other' && key), [])

    const pictures = new ElectronMpvThumbnailer()
    opened.length = 0
    assert.equal(await pictures.getThumbnail({ url: `${first}/fake.mkv`, headers, timeSec: 1 }), null)
    assert.deepEqual(opened, [])
    await pictures.destroy()
  } finally {
    await player.destroy()
    for (const server of servers) { server.closeAllConnections(); server.close() }
  }
  await pause(50)
  rmSync(dir, { recursive: true, force: true })
}

console.log('mpv-engine-selftest: ok')
process.exit(0)
