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

// Online subtitle search (AnimeTosho + Jimaku)
{
  const { parseAnimeToshoAttachments, normalizeJimakuFiles, searchOnlineSubtitles, downloadOnlineSubtitle } = await import('../common/modules/player/subtitleSearch.js')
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

  const searchRes = await searchOnlineSubtitles({
    anilistId: 154587,
    title: 'Frieren',
    episode: 1,
    jimakuApiKey: 'test-key',
    fetchImpl: async (url) => {
      if (String(url).includes('entries/search')) return { ok: true, json: async () => [{ id: 55 }] }
      if (String(url).includes('/files')) return { ok: true, json: async () => [{ name: 'Frieren.E01.ja.srt', url: 'https://jimaku.cc/1.srt', size: 500 }] }
      return { ok: true, json: async () => [{ id: 9, title: 'Frieren 01', subtitles_url: 'https://animetosho.org/1.ass' }] }
    }
  })
  assert.equal(searchRes.ok, true)
  assert.equal(searchRes.results.length, 2)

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

// 9. GLSL shader catalog, ZIP extractor, checksum enforcement & custom shader manager
{
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const zlib = await import('node:zlib')
  const { SHADER_PRESETS, getShaderPreset, getVisibleShaderPresets, resolveShaderPresetSpec, parseGlslDescription, isValidGlslShaderText } = await import('../common/modules/player/shaders.js')
  const { createShaderManager, extractGlslFilesFromZip } = await import('../electron/src/main/mpv/shaders.js')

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

  // Build a minimal real ZIP archive with DEFLATE entry + zip-slip name + ignored txt file
  function buildZip (files) {
    const locals = []
    const centrals = []
    let offset = 0
    for (const { name, data } of files) {
      const nameBuf = Buffer.from(name, 'utf8')
      const rawBuf = Buffer.from(data, 'utf8')
      const compBuf = zlib.deflateRawSync(rawBuf)
      const local = Buffer.alloc(30 + nameBuf.length)
      local.writeUInt32LE(0x04034b50, 0)
      local.writeUInt16LE(20, 4)
      local.writeUInt16LE(8, 8) // DEFLATE
      local.writeUInt32LE(compBuf.length, 18)
      local.writeUInt32LE(rawBuf.length, 22)
      local.writeUInt16LE(nameBuf.length, 26)
      nameBuf.copy(local, 30)
      locals.push(local, compBuf)

      const central = Buffer.alloc(46 + nameBuf.length)
      central.writeUInt32LE(0x02014b50, 0)
      central.writeUInt16LE(20, 4)
      central.writeUInt16LE(20, 6)
      central.writeUInt16LE(8, 10)
      central.writeUInt32LE(compBuf.length, 20)
      central.writeUInt32LE(rawBuf.length, 24)
      central.writeUInt16LE(nameBuf.length, 28)
      central.writeUInt32LE(offset, 42)
      nameBuf.copy(central, 46)
      centrals.push(central)
      offset += local.length + compBuf.length
    }
    const cdBuf = Buffer.concat(centrals)
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(files.length, 8)
    eocd.writeUInt16LE(files.length, 10)
    eocd.writeUInt32LE(cdBuf.length, 12)
    eocd.writeUInt32LE(offset, 16)
    return Buffer.concat([...locals, cdBuf, eocd])
  }

  const zipBuf = buildZip([
    { name: 'nested/../../Anime4K_Clamp_Highlights.glsl', data: sampleGlsl },
    { name: 'README.txt', data: 'ignore me' }
  ])
  const extracted = extractGlslFilesFromZip(zipBuf)
  assert.equal(extracted.length, 1, 'only .glsl entries extracted')
  assert.equal(extracted[0].name, 'Anime4K_Clamp_Highlights.glsl', 'zip-slip traversal stripped to basename')

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-shaders-test-'))
  try {
    const mgr = createShaderManager(tmpDir)
    assert.equal(mgr.listShaders().anime4kInstalled, false)

    // Checksum mismatch must fail closed
    const badInstall = await mgr.installAnime4K({ archiveBuffer: zipBuf })
    assert.equal(badInstall.ok, false)
    assert.match(badInstall.error, /checksum mismatch/i)

    // Fallback before Anime4K is installed
    const fallbackChain = mgr.resolveShaderChain('a4k-a-fast')
    assert.equal(fallbackChain.missingAnime4K, true)
    assert.equal(fallbackChain.files.length, 1)

    // Populate Anime4K Mode A files and confirm full 6-file official chain resolves
    const modeAFiles = getShaderPreset('a4k-a-fast').anime4kFiles
    for (const f of modeAFiles) {
      fs.writeFileSync(path.join(tmpDir, 'anime4k', f), sampleGlsl, 'utf8')
    }
    assert.equal(mgr.listShaders().anime4kInstalled, true)
    const modeAChain = mgr.resolveShaderChain('a4k-a-fast')
    assert.equal(modeAChain.missingAnime4K, false)
    assert.equal(modeAChain.files.length, 6)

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
    mgr.removeAnime4K()
    assert.equal(mgr.listShaders().anime4kInstalled, false)

    // Bundled Anime4K v4.0.1 assets exist in Electron and are wired into Android APK builds, auto-syncing on startup.
    const electronBundled = path.resolve('electron/resources/shaders/anime4k')
    const androidGradle = fs.readFileSync(path.resolve('capacitor/android/app/build.gradle'), 'utf8')
    assert.equal(fs.existsSync(path.join(electronBundled, 'Anime4K_Clamp_Highlights.glsl')), true, 'Electron bundled Anime4K present')
    assert.ok(androidGradle.includes('copyBundledAnime4KShaders'), 'Android build copies bundled Anime4K into assets/shaders/anime4k')
    const bundledTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-bundled-a4k-'))
    try {
      const bundledMgr = createShaderManager(bundledTmp, { bundledAnime4kDir: electronBundled })
      const inv = bundledMgr.listShaders()
      assert.equal(inv.anime4kInstalled, true, 'bundled Anime4K auto-installs on first listShaders')
      assert.equal(inv.anime4kBundled, true, 'anime4kBundled reported true')
      assert.ok(inv.anime4kCount >= 37, 'all official Anime4K shaders synced')
      const autoChain = bundledMgr.resolveShaderChain('a4k-auto', [], { quality: 'fast', videoHeight: 1080 })
      assert.equal(autoChain.missingAnime4K, false)
      assert.equal(autoChain.files.length, 6)
    } finally {
      fs.rmSync(bundledTmp, { recursive: true, force: true })
    }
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

  // Watch History grouping & Viewing Stats aggregation
  const { groupWatchHistoryByDate, computeViewingStats } = await import('../common/modules/watchHistoryStats.js')
  const nowMs = new Date(2026, 11, 6, 18, 0, 0).getTime()
  const groups = groupWatchHistoryByDate([
    { id: 'a', mediaId: 1, episode: 1, watchedAt: nowMs - 1000 },
    { id: 'b', mediaId: 1, episode: 2, watchedAt: nowMs - 26 * 3600 * 1000 },
    { id: 'c', mediaId: 1, episode: 3, watchedAt: nowMs - 10 * 86400 * 1000 }
  ], nowMs)
  assert.deepEqual(groups.map((g) => g.key), ['today', 'yesterday', 'earlier'])
  const vStats = computeViewingStats({
    history: [{ mediaId: 154587, episode: 1, durationSec: 1440, genres: ['Fantasy', 'Adventure'], watchedAt: nowMs }],
    listEntries: [{ mediaId: 154587, status: 'COMPLETED', progress: 28, score: 10, media: { episodes: 28, duration: 24, genres: ['Fantasy', 'Adventure'] } }],
    diskMap: { '/a/ep1.mkv': { mediaId: 154587, size: 1024 * 1024 * 500 } },
    mediaLookup: sampleMedia
  })
  assert.equal(vStats.completedSeries, 1)
  assert.equal(vStats.meanScore, 10)
  assert.equal(vStats.totalEpisodes, 28)
  assert.equal(vStats.topGenres[0].genre, 'Adventure')
  assert.equal(vStats.totalDiskBytes, 1024 * 1024 * 500)

  // Clip & GIF Recorder (bundled ffmpeg args: MP4+subs default, clean MP4, WebM, palette GIF)
  const { escapeFfmpegFilterPath, sanitizeClipFilename, buildClipExportArgs, getClipRecorderStatus } = await import('../electron/src/main/mpv/clipRecorder.js')
  assert.equal(escapeFfmpegFilterPath("C:\\Anime\\Show's [Ep 1].mkv"), "C\\:/Anime/Show\\'s \\[Ep 1\\].mkv")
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

  // On-demand Clip Maker manager (download -> verify -> auto-update -> delete on disable)
  const fsMod = await import('node:fs')
  const osMod = await import('node:os')
  const pathMod = await import('node:path')
  const zlibMod = await import('node:zlib')
  const { createClipEngineManager, getPlatformClipAsset, CLIP_ENGINE_RELEASE } = await import('../electron/src/main/mpv/clipEngineManager.js')
  assert.ok(getPlatformClipAsset('win32', 'x64')?.url.endsWith('.gz'))
  assert.equal(getPlatformClipAsset('sunos', 'sparc'), null)
  const clipTmpDir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'shiru-clip-engine-test-'))
  try {
    const fakeGz = zlibMod.gzipSync(Buffer.alloc(2048, 0x41))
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
    const mgr = createClipEngineManager({
      rootDir: pathMod.join(clipTmpDir, 'clip-engine'),
      platform: 'win32',
      arch: 'x64',
      fetchImpl: mockFetch,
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

  // Shared Player Keybinds Registry (unique defaults, reload persistence, conflict swapping)
  const { PLAYER_KEYBIND_CATALOG, resolveKeybindMap, computeRemapResult, formatKeyCode } = await import('../common/modules/player/keybindRegistry.js')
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
  assert.ok(readGamepadPressedKeys(mkGp([3]), { inPlayer: true }).includes('KeyQ'))
  assert.ok(readGamepadPressedKeys(mkGp([4]), { inPlayer: true }).includes('PageUp'))
  assert.ok(readGamepadPressedKeys(mkGp([5]), { inPlayer: true }).includes('PageDown'))
  assert.ok(readGamepadPressedKeys(mkGp([], [0.85, 0]), { inPlayer: false }).includes('ArrowRight'))
}

console.log('mpv-engine-selftest: ok')
process.exit(0)
