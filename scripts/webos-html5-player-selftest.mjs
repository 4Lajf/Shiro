/**
 * Selftest for LG webOS TV shell & HTML5 `<video>` + JASSUB playback pipeline:
 * - PC Remote Host fMP4 transcode args, ffprobe payload normalization, and `/probe` + `/embedded-sub` + `/attachment` auth
 * - `Html5PlayerAdapter` URL auth/fallback, SRT/VTT -> ASS & ASS -> WebVTT conversion, JASSUB lifecycle & timeOffset math, audio switching
 * - `webos/src/remoteKeys.js` LG remote keycode mapping & `appinfo.json` manifest invariants
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/webos-html5-player-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

/** 0 means the usual port of the PC host, which Shiro itself or its helper can be using on this PC. */
const freePort = () => new Promise((resolve) => { const probe = http.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)) }) })

const ROOT = path.resolve(import.meta.dirname, '..')

const {
  buildFfmpegTranscodeArgs,
  buildFfmpegHlsArgs,
  rewriteHlsPlaylist,
  resolveHlsSegmentPath,
  normalizeFfprobePayload
} = await import('../electron/src/main/remoteHost/transcode.js')
const { createRemoteHostServer, deriveStreamToken } = await import('../electron/src/main/remoteHost/server.js')
const { createRequire } = await import('node:module')
const requireLocal = createRequire(import.meta.url)
const { transformWebOsCss } = requireLocal('../webos/scripts/cssCompatPlugin.cjs')
const {
  buildRemoteStreamUrl,
  buildRemoteHlsUrl,
  buildRemoteProbeUrl,
  buildRemoteEmbeddedSubUrl,
  buildRemoteAttachmentUrl
} = await import('../common/modules/remoteServer/protocol.js')
const {
  Html5PlayerAdapter,
  parseRemoteStreamUrl,
  ensureHtml5StreamUrl,
  ensureHtml5HlsUrl,
  convertPlainSubToAss,
  convertSubToWebVtt,
  parseSubtitleCues
} = await import('../common/modules/player/adapters/html5PlayerAdapter.js')
const { WEBOS_KEYS, mapWebOsKeyCode } = await import('../webos/src/keyMap.js')

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok  ${name}`)
}

// 1. FFmpeg Matroska vs fragmented-MP4 args
await check('buildFfmpegTranscodeArgs keeps Matroska default and supports fragmented MP4 with audioTrack', async () => {
  const mkv = buildFfmpegTranscodeArgs('/anime/ep01.mkv', 'tv-compat', 42, { encoder: 'libx264' })
  assert.ok(mkv.includes('-copyts'), 'Matroska transcode should preserve timestamps with -copyts')
  assert.ok(mkv.includes('matroska'))
  assert.ok(mkv.includes('0:s?'))

  const mp4 = buildFfmpegTranscodeArgs('/anime/ep01.mkv', 'tv-compat', 90, { encoder: 'libx264', format: 'mp4', audioTrack: 1 })
  assert.ok(!mp4.includes('-copyts'), 'fMP4 transcode must not pass -copyts so browser currentTime starts at 0')
  assert.ok(mp4.includes('0:a:1?'), 'fMP4 transcode must map requested audioTrack index')
  assert.ok(mp4.includes('-sn'), 'fMP4 transcode must strip subtitles (rendered by JASSUB)')
  assert.ok(mp4.includes('frag_keyframe+empty_moov+default_base_moof'))
  assert.ok(mp4.includes('mp4'))

  const hls = buildFfmpegHlsArgs('/anime/ep01.mkv', 'tv-compat', 60, {
    encoder: 'libx264',
    audioTrack: 1,
    segmentDuration: 4,
    playlistPath: '/tmp/hls/index.m3u8',
    segmentPattern: '/tmp/hls/seg_%05d.ts'
  })
  assert.ok(hls.includes('-f') && hls.includes('hls'))
  assert.ok(hls.includes('mpegts'))
  assert.ok(hls.includes('0:a:1?'))
  assert.ok(hls.includes('4.1'))
  assert.ok(hls.includes('-sn'))

  const rewritten = rewriteHlsPlaylist('#EXTM3U\n#EXTINF:4.0,\nseg_00000.ts\n#EXTINF:4.0,\nseg_00001.ts\n', {
    sessionId: '0123456789abcdef',
    token: 'tok1'
  })
  assert.match(rewritten, /seg_00000\.ts\?session=0123456789abcdef&token=tok1/)
  assert.match(rewritten, /seg_00001\.ts\?session=0123456789abcdef&token=tok1/)
  assert.equal(resolveHlsSegmentPath('0123456789abcdef', '../secret.txt'), null, 'HLS segment resolver must reject path traversal')
})

// 2. ffprobe normalization
await check('normalizeFfprobePayload extracts video, audio, text vs image subs, fonts, and chapters', async () => {
  const norm = normalizeFfprobePayload({
    format: { duration: '1442.5', format_name: 'matroska,webm' },
    streams: [
      { index: 0, codec_type: 'video', codec_name: 'hevc', width: 1920, height: 1080, pix_fmt: 'yuv420p10le', disposition: { default: 1 } },
      { index: 1, codec_type: 'audio', codec_name: 'flac', channels: 2, tags: { language: 'jpn', title: 'Japanese' }, disposition: { default: 1 } },
      { index: 2, codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'eng', title: 'English Dub' } },
      { index: 3, codec_type: 'subtitle', codec_name: 'ass', tags: { language: 'eng', title: 'Full Subtitles' }, disposition: { default: 1 } },
      { index: 4, codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng', title: 'PGS' } },
      { index: 5, codec_type: 'attachment', tags: { filename: 'OpenSans-Bold.ttf', mimetype: 'application/x-truetype-font' } }
    ],
    chapters: [
      { start_time: '0.0', end_time: '90.0', tags: { title: 'OP' } },
      { start_time: '90.0', end_time: '1442.5', tags: { title: 'Episode' } }
    ]
  })
  assert.equal(norm.duration, 1442.5)
  assert.equal(norm.video.length, 1)
  assert.equal(norm.audio.length, 2)
  assert.equal(norm.audio[1].audioIndex, 1)
  assert.equal(norm.subtitles.length, 2)
  assert.equal(norm.subtitles[0].isText, true)
  assert.equal(norm.subtitles[1].isText, false)
  assert.equal(norm.fonts.length, 1)
  assert.equal(norm.fonts[0].filename, 'OpenSans-Bold.ttf')
  assert.equal(norm.chapters.length, 2)
  assert.equal(norm.chapters[0].end, 90_000)
})

// 3. Protocol URL builders
await check('protocol URL helpers build authenticated fMP4, probe, embedded-sub, and attachment URLs', async () => {
  assert.equal(
    buildRemoteStreamUrl('http://192.168.1.5:48231', 'ep1', 'tok', { quality: 'tv-compat', format: 'mp4', audioTrack: 2, startSec: 45 }),
    'http://192.168.1.5:48231/remote/v1/stream/ep1?token=tok&quality=tv-compat&format=mp4&audioTrack=2&start=45'
  )
  assert.equal(
    buildRemoteHlsUrl('http://192.168.1.5:48231', 'ep1', 'tok', { quality: 'tv-compat', audioTrack: 1, startSec: 30 }),
    'http://192.168.1.5:48231/remote/v1/stream/ep1/hls/index.m3u8?token=tok&quality=tv-compat&audioTrack=1&start=30'
  )
  assert.equal(buildRemoteProbeUrl('http://192.168.1.5:48231', 'ep1', 'tok'), 'http://192.168.1.5:48231/remote/v1/stream/ep1/probe?token=tok')
  assert.equal(buildRemoteEmbeddedSubUrl('http://192.168.1.5:48231', 'ep1', 0, 'tok'), 'http://192.168.1.5:48231/remote/v1/stream/ep1/embedded-sub/0?token=tok')
  assert.equal(buildRemoteAttachmentUrl('http://192.168.1.5:48231', 'ep1', 5, 'tok'), 'http://192.168.1.5:48231/remote/v1/stream/ep1/attachment/5?token=tok')
})

// 4. Live Remote Host route auth & probe response
await check('Remote Host enforces auth on /probe, /embedded-sub, and /attachment and serves /probe JSON', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-webos-test-'))
  const videoPath = path.join(tmpDir, 'Show - 01.mkv')
  const subPath = path.join(tmpDir, 'Show - 01.ass')
  fs.writeFileSync(videoPath, Buffer.from('not-a-real-mkv'))
  fs.writeFileSync(subPath, '[Script Info]\nTitle: Test\n')

  const host = createRemoteHostServer({
    token: 'test-token-webos',
    port: await freePort(),
    exposeMode: 'local',
    serverName: 'TestPC',
    getAllowedRoots: () => [tmpDir]
  })
  try {
    await host.start()
    host.setLibrarySnapshot({
      episodes: [{ path: videoPath, name: 'Show - 01.mkv', size: 14, anilistId: 1, episode: 1 }],
      activeDownloads: []
    })
    const st = host.getStatus()
    const base = `http://127.0.0.1:${st.port}`
    const lib = await fetch(`${base}/remote/v1/library`, { headers: { Authorization: 'Bearer test-token-webos' } }).then((r) => r.json())
    const epId = lib.episodes[0].id

    assert.equal((await fetch(`${base}/remote/v1/stream/${epId}/probe`)).status, 401)
    assert.equal((await fetch(`${base}/remote/v1/stream/${epId}/embedded-sub/0`)).status, 401)
    assert.equal((await fetch(`${base}/remote/v1/stream/${epId}/attachment/0`)).status, 401)
    assert.equal((await fetch(`${base}/remote/v1/stream/${epId}/hls/index.m3u8`)).status, 401)
    assert.equal((await fetch(`${base}/remote/v1/stream/${epId}/hls/seg_00000.ts?session=deadbeefdeadbeef&token=test-token-webos`)).status, 404)

    const probeRes = await fetch(`${base}/remote/v1/stream/${epId}/probe?token=test-token-webos`)
    assert.equal(probeRes.status, 200)
    const probeJson = await probeRes.json()
    assert.equal(probeJson.ok, true)
    assert.equal(probeJson.sidecarSubtitles.length, 1)
    assert.equal(probeJson.sidecarSubtitles[0].ext, 'ass')

    const badIdx = await fetch(`${base}/remote/v1/stream/${epId}/embedded-sub/-1?token=test-token-webos`)
    assert.equal(badIdx.status, 400)
  } finally {
    await host.stop()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

// 5. Subtitle converters & URL parsing
await check('Html5PlayerAdapter URL helpers and SRT/ASS/WebVTT converters work cleanly', async () => {
  const parsed = parseRemoteStreamUrl('http://10.0.0.2:48231/remote/v1/stream/abc', { Authorization: 'Bearer secret123' })
  assert.equal(parsed.episodeId, 'abc')
  assert.equal(parsed.token, 'secret123')

  const authUrl = ensureHtml5StreamUrl('http://10.0.0.2:48231/remote/v1/stream/abc', { Authorization: 'Bearer secret123' }, { quality: 'tv-compat', startSec: 12 })
  assert.equal(authUrl, 'http://10.0.0.2:48231/remote/v1/stream/abc?token=secret123&quality=tv-compat&format=mp4&start=12')

  const hlsUrl = ensureHtml5HlsUrl('http://10.0.0.2:48231/remote/v1/stream/abc', { Authorization: 'Bearer secret123' }, { quality: 'tv-compat', audioTrack: 1, startSec: 12 })
  assert.equal(hlsUrl, 'http://10.0.0.2:48231/remote/v1/stream/abc/hls/index.m3u8?token=secret123&quality=tv-compat&audioTrack=1&start=12')
  assert.equal(parseRemoteStreamUrl(hlsUrl).episodeId, 'abc')
  assert.equal(parseRemoteStreamUrl(hlsUrl).format, 'hls')

  const assIn = '[Script Info]\nScriptType: v4.00+\n[Events]\nDialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\i1}Hello\\NWorld'
  assert.equal(convertPlainSubToAss(assIn), assIn)
  const vttFromAss = convertSubToWebVtt(assIn)
  assert.match(vttFromAss, /^WEBVTT/)
  assert.match(vttFromAss, /00:00:01\.000 --> 00:00:03\.500/)
  assert.match(vttFromAss, /Hello\nWorld/)

  // Transcode startSec / subDelay offset shifting for native WebVTT fallback (webOS 6.0)
  const vttShifted = convertSubToWebVtt(assIn, 1.5)
  assert.match(vttShifted, /00:00:00\.000 --> 00:00:02\.000/)

  // Read-only stream-scoped token differs from master admin token
  const streamTok = deriveStreamToken('master-secret-123')
  assert.ok(streamTok && streamTok !== 'master-secret-123' && streamTok.length === 32)

  const srtIn = '1\n00:00:02,500 --> 00:00:05,000\n<i>Hi there</i>\n'
  const assFromSrt = convertPlainSubToAss(srtIn)
  assert.match(assFromSrt, /\[Script Info\]/)
  assert.match(assFromSrt, /Dialogue: 0,0:00:02\.50,0:00:05\.00,Default,,0,0,0,,\{\\i1\}Hi there\{\\i0\}/)
})

// 6. Html5PlayerAdapter full lifecycle with mock DOM + mock JASSUB
await check('Html5PlayerAdapter manages probe, JASSUB offset/delay, audio switching, and transcode fallback', async () => {
  const origDocument = globalThis.document
  function makeEl (tag) {
    const listeners = new Map()
    const el = {
      tagName: tag.toUpperCase(),
      style: {},
      children: [],
      attributes: {},
      currentTime: 0,
      duration: 0,
      videoWidth: 1920,
      videoHeight: 1080,
      playbackRate: 1,
      volume: 1,
      muted: false,
      src: '',
      error: null,
      setAttribute (k, v) { this.attributes[k] = v },
      removeAttribute (k) { delete this.attributes[k]; if (k === 'src') this.src = '' },
      appendChild (child) { this.children.push(child); return child },
      remove () {},
      addEventListener (ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set())
        listeners.get(ev).add(fn)
      },
      removeEventListener (ev, fn) { listeners.get(ev)?.delete(fn) },
      dispatch (ev) { for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev }) },
      load () {},
      play () { this.dispatch('play'); this.dispatch('playing'); return Promise.resolve() },
      pause () { this.dispatch('pause') }
    }
    return el
  }
  globalThis.document = { createElement: (tag) => makeEl(tag) }

  try {
    const jassubCalls = []
    const createdJassub = []
    const mockFetch = async (url) => {
      if (url.includes('/probe')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            duration: 1420,
            video: [{ id: 1, codec: 'hevc', width: 1920, height: 1080, isDefault: true }],
            audio: [
              { id: 1, audioIndex: 0, codec: 'flac', lang: 'jpn', title: 'Japanese', isDefault: true },
              { id: 2, audioIndex: 1, codec: 'aac', lang: 'eng', title: 'English' }
            ],
            subtitles: [
              { id: 1, subIndex: 0, codec: 'ass', lang: 'eng', title: 'Fansub', isDefault: true, isText: true }
            ],
            fonts: [{ index: 5, filename: 'Main.ttf' }],
            chapters: [{ start: 0, end: 90_000, text: 'OP' }]
          })
        }
      }
      if (url.includes('/embedded-sub/0')) {
        return { ok: true, text: async () => '[Script Info]\nScriptType: v4.00+\n[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Test' }
      }
      return { ok: false, status: 404 }
    }

    const adapter = new Html5PlayerAdapter({
      fetchFn: mockFetch,
      jassubFactory: async (opts) => {
        jassubCalls.push(opts)
        const inst = {
          timeOffset: opts.timeOffset,
          ready: Promise.resolve(),
          freed: false,
          destroyed: false,
          lastTrack: opts.subContent,
          resize () {},
          renderer: {
            setTrack: async (c) => { inst.lastTrack = c },
            freeTrack: async () => { inst.freed = true }
          },
          destroy: async () => { inst.destroyed = true }
        }
        createdJassub.push(inst)
        return inst
      }
    })

    const container = makeEl('div')
    await adapter.mount(container)
    const videoEl = container.children[0].children[0]

    const events = []
    for (const ev of ['loadedmetadata', 'trackschange', 'chapterschange', 'play', 'pause', 'seeked']) {
      adapter.addEventListener(ev, () => events.push(ev))
    }

    await adapter.load({ url: 'http://192.168.1.9:48231/remote/v1/stream/ep42', headers: { Authorization: 'Bearer tok9' } })
    assert.match(videoEl.src, /token=tok9/)
    // Wait a tick for async /probe
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(adapter.tracks.audio.length, 2)
    assert.equal(adapter.tracks.sub.length, 1)
    assert.equal(adapter.chapters.length, 1)
    assert.equal(adapter.duration, 1420)

    // Simulate direct-play MKV decode error -> automatic tv-compat fMP4 fallback (when no hls.js is loaded)!
    videoEl.error = { code: 4, message: 'MEDIA_ERR_SRC_NOT_SUPPORTED' }
    videoEl.dispatch('error')
    await new Promise((r) => setTimeout(r, 10))
    assert.match(videoEl.src, /quality=tv-compat/)
    assert.match(videoEl.src, /format=mp4/)

    videoEl.duration = Infinity
    videoEl.dispatch('loadedmetadata')
    assert.equal(adapter.ready, true)
    assert.equal(adapter.duration, 1420)

    // Progressive fMP4 durationchange with partial buffered duration must never overwrite full probed duration.
    videoEl.duration = 12.5
    videoEl.dispatch('durationchange')
    assert.equal(adapter.duration, 1420)

    // Select embedded ASS subtitle -> JASSUB initialized with embedded MKV font URL
    await adapter.selectSubtitleTrack(1)
    assert.equal(jassubCalls.length, 1)
    assert.equal(jassubCalls[0].fonts.length, 1)
    assert.match(jassubCalls[0].fonts[0], /\/attachment\/5\?token=tok9/)

    // Seek inside transcoded fMP4 stream -> reloads with start=300 and updates JASSUB timeOffset
    await adapter.seek(300)
    assert.match(videoEl.src, /start=300/)
    assert.equal(createdJassub[0].timeOffset, 300)

    // Subtitle delay adjusts JASSUB timeOffset inversely (`transcodeStartSec - delay`)
    await adapter.setSubtitleDelay(1.5)
    assert.equal(createdJassub[0].timeOffset, 298.5)

    // Switch audio track -> reloads fMP4 with audioTrack=1 at current timestamp
    await adapter.selectAudioTrack(2)
    assert.match(videoEl.src, /audioTrack=1/)
    assert.match(videoEl.src, /format=mp4/)

    // Disable subtitle -> calls freeTrack()
    await adapter.selectSubtitleTrack('no')
    assert.equal(createdJassub[0].freed, true)

    await adapter.destroy()
    assert.equal(createdJassub[0].destroyed, true)

    // 6b. Headless hls.js integration: transcode uses HLS, in-buffer seek avoids reload, fatal error falls back to fMP4
    const hlsInstances = []
    class MockHls {
      static isSupported () { return true }
      static Events = { ERROR: 'hlsError' }
      static ErrorTypes = { MEDIA_ERROR: 'mediaError', NETWORK_ERROR: 'networkError' }
      constructor (cfg) {
        this.cfg = cfg
        this.loadedUrl = ''
        this.media = null
        this.destroyed = false
        this.handlers = new Map()
        hlsInstances.push(this)
      }
      on (ev, fn) { this.handlers.set(ev, fn) }
      loadSource (url) { this.loadedUrl = url }
      attachMedia (el) { this.media = el }
      destroy () { this.destroyed = true }
    }
    const hlsAdapter = new Html5PlayerAdapter({ fetchFn: mockFetch, hlsFactory: MockHls })
    const container2 = makeEl('div')
    await hlsAdapter.mount(container2)
    const videoEl2 = container2.children[0].children[0]

    await hlsAdapter.load({ url: 'http://192.168.1.9:48231/remote/v1/stream/ep42?quality=tv-compat&token=tok9' })
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(hlsInstances.length, 1)
    assert.match(hlsInstances[0].loadedUrl, /\/hls\/index\.m3u8\?token=tok9&quality=tv-compat/)
    assert.equal((await hlsAdapter.getStats()).videoCodec, 'h264 (HLS)')

    // Simulate 120s already transcoded into HLS playlist -> seek to 45s happens in-place without restarting FFmpeg!
    videoEl2.duration = 120
    videoEl2.dispatch('loadedmetadata')
    await hlsAdapter.seek(45)
    assert.equal(hlsInstances.length, 1, 'in-buffer HLS seek must not spawn a new HLS session')
    assert.equal(videoEl2.currentTime, 45)

    // Seeking past transcoded range (to 600s) starts a new HLS session at start=600 and destroys previous instance
    await hlsAdapter.seek(600)
    assert.equal(hlsInstances.length, 2)
    assert.equal(hlsInstances[0].destroyed, true)
    assert.match(hlsInstances[1].loadedUrl, /start=600/)

    // Fatal network error on HLS seamlessly falls back to progressive fMP4
    hlsInstances[1].handlers.get('hlsError')('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError' })
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(hlsInstances[1].destroyed, true)
    assert.match(videoEl2.src, /format=mp4/)
    assert.equal((await hlsAdapter.getStats()).videoCodec, 'h264 (fMP4)')

    await hlsAdapter.destroy()
  } finally {
    globalThis.document = origDocument
  }
})

// 7. LG webOS remote keys & manifest checks
await check('webOS remote key mapper and appinfo.json + icons meet webOS requirements', async () => {
  assert.deepEqual(mapWebOsKeyCode(WEBOS_KEYS.BACK), { action: 'back' })
  assert.deepEqual(mapWebOsKeyCode(WEBOS_KEYS.PLAY, { onPlayer: true }), { action: 'synthetic', synthetic: [' ', 'Space', 32] })
  assert.equal(mapWebOsKeyCode(WEBOS_KEYS.PLAY, { inInput: true, onPlayer: true }), null)
  assert.deepEqual(mapWebOsKeyCode(WEBOS_KEYS.REWIND, { onPlayer: true }), { action: 'synthetic', synthetic: ['ArrowLeft', 'ArrowLeft', 37] })

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'webos/public/appinfo.json'), 'utf8'))
  assert.equal(manifest.type, 'web')
  assert.equal(manifest.main, 'index.html')
  assert.equal(manifest.disableBackHistoryAPI, true)
  assert.ok(fs.existsSync(path.join(ROOT, 'webos/public', manifest.icon)), '80x80 webOS icon must exist')
  assert.ok(fs.existsSync(path.join(ROOT, 'webos/public', manifest.largeIcon)), '130x130 webOS largeIcon must exist')
})

// 8. WebOS CSS compatibility PostCSS pass
await check('WebOsCssCompatPlugin unwraps :where, expands inset, guards color-mix, emits flex-gap & @container fallbacks', async () => {
  const sample = `
    @font-face { font-family: 'Nunito Variable'; src: url(n.woff2) format('woff2-variations'); }
    :where([data-sonner-toaster]) { position: fixed; inset: 0; }
    .row { display: flex; gap: calc(var(--u) * 8) calc(var(--u) * 16); }
    .dismiss { margin-left: auto; font-weight: 900; }
    .col { display: flex; flex-direction: column; gap: calc(0.4 * var(--su)); }
    :root.tv .col { gap: 0.9rem; }
    .toolbar.svelte-abc { display: flex; gap: 1.6rem; }
    @media (max-width: 575px) { .toolbar.svelte-abc { flex-wrap: wrap; row-gap: 0.8rem; } }
    :root.phone .banner.svelte-xyz { flex-wrap: wrap; }
    .banner.svelte-xyz { display: flex; gap: 2.4rem; }
    .grid.svelte-g1.svelte-g1 { display: grid; gap: 1rem; }
    .paired .grid.svelte-g1 { gap: 1.5rem; }
    .chip { background: rgba(255,255,255,0.1); background: color-mix(in srgb, var(--x) 20%, transparent); }
    @container (min-width: 560px) { .card { flex-direction: row; } }
  `
  const out = transformWebOsCss(sample)
  assert.ok(!/:where\(/.test(out), 'must unwrap :where(...)')
  assert.ok(/\[data-sonner-toaster\]/.test(out))
  assert.ok(/top:\s*0/.test(out) && /left:\s*0/.test(out) && !/\binset\s*:/.test(out), 'must expand inset:')
  assert.ok(/format\('woff2'\)/.test(out) && !/woff2-variations/.test(out), 'must rewrite woff2-variations')
  assert.ok(/font-weight:\s*900\s*!important/.test(out), 'must promote author font-weight to !important to beat LG injected * { font-weight: 400 !important }')
  assert.ok(/:root:root\.webos-no-flex-gap \.dismiss \{\s*margin-left:\s*auto !important/.test(out), 'must preserve margin-left: auto on Chrome 79')
  assert.ok(/margin-left:\s*calc\(var\(--u\) \* 16\)\s*!important/.test(out), 'must keep calc() intact and beat .m-0 in row flex gap fallback')
  assert.ok(/margin-top:\s*calc\(0\.4 \* var\(--su\)\)\s*!important/.test(out), 'must keep calc() intact in col flex gap fallback')
  assert.ok(/:root\.webos-no-flex-gap\.tv \.col > \* \+ \* \{\s*margin-top:\s*0\.9rem\s*!important/.test(out), 'must inherit column axis for :root.tv gap overrides')
  assert.ok(!/:root\.webos-no-flex-gap\.tv \.col[^>]*> \* \+ \*:not\(\.ml-auto\)/.test(out), 'must NOT emit margin-left on inherited column flex override')
  assert.ok(/:root\.webos-no-flex-gap \.toolbar\.svelte-abc > \* \+ \*:not\(\.ml-auto\)/.test(out), 'must NOT leak @media flex-wrap into desktop/TV toolbar')
  assert.ok(/:root\.webos-no-flex-gap \.banner\.svelte-xyz > \* \+ \*:not\(\.ml-auto\)/.test(out), 'must NOT leak :root.phone flex-wrap into desktop/TV banner')
  assert.ok(!/webos-no-flex-gap[^\n]*\.grid\.svelte-g1/.test(out), 'must normalize doubled Svelte hashes and skip CSS Grid overrides')
  assert.ok(/@supports\s*\(color:\s*color-mix/.test(out), 'must guard bare color-mix() in @supports')
  assert.ok(/@supports\s+not\s*\(container-type:\s*inline-size\)/.test(out), 'must emit @container fallback')

  const vttAligned = convertSubToWebVtt('[Script Info]\n[Events]\nDialogue: 0,0:00:01.00,0:00:04.00,Sign,,0,0,0,,{\\an8}TOP SIGN\nDialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,Bottom line')
  assert.ok(/00:00:01\.000 --> 00:00:04\.000 line:6%/.test(vttAligned), 'must preserve {\\an8} top sign alignment in WebVTT')
  assert.ok(/00:00:01\.000 --> 00:00:04\.000 line:82%/.test(vttAligned), 'must lift bottom WebVTT cues above player controls')
})

// 8. LG webOS Dual Subtitles (secondary overlay + cue parsing)
await check('Html5PlayerAdapter renders secondary Dual Subtitles overlay cleanly on LG webOS', async () => {
  const cues = parseSubtitleCues('1\n00:00:01,000 --> 00:00:04,000\nLine one\n\n2\n00:00:05,000 --> 00:00:08,000\n<i>Line two</i>\n')
  assert.equal(cues.length, 2)
  assert.equal(cues[0].text, 'Line one')
  assert.equal(cues[1].text, 'Line two')

  const assCues = parseSubtitleCues('[Script Info]\n[Events]\nDialogue: 0,0:00:02.00,0:00:05.00,Default,,0,0,0,,{\\an8}Top\\NLine')
  assert.equal(assCues.length, 1)
  assert.equal(assCues[0].text, 'Top\nLine')

  const origDocument = globalThis.document
  function makeEl (tag) {
    const listeners = new Map()
    return {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      style: {},
      children: [],
      attributes: {},
      currentTime: 0,
      duration: 60,
      videoWidth: 1920,
      videoHeight: 1080,
      playbackRate: 1,
      volume: 1,
      muted: false,
      src: '',
      setAttribute (k, v) { this.attributes[k] = v },
      removeAttribute (k) { delete this.attributes[k] },
      appendChild (child) { this.children.push(child); return child },
      remove () {},
      addEventListener (ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set())
        listeners.get(ev).add(fn)
      },
      removeEventListener (ev, fn) { listeners.get(ev)?.delete(fn) },
      dispatch (ev) { for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev }) },
      load () {},
      play () { this.dispatch('play'); return Promise.resolve() },
      pause () { this.dispatch('pause') }
    }
  }
  globalThis.document = { createElement: (tag) => makeEl(tag) }
  try {
    const adapter = new Html5PlayerAdapter({ fetchFn: async () => ({ ok: false }) })
    const container = makeEl('div')
    await adapter.mount(container)
    const videoEl = container.children[0].children[0]
    await adapter.load({ url: 'http://127.0.0.1/video.mp4' })
    videoEl.dispatch('loadedmetadata')

    const secTrack = await adapter.addExternalSubtitle({
      name: 'jp.srt',
      content: '1\n00:00:02,000 --> 00:00:05,000\nこんにちは\n'
    }, false)
    assert.ok(secTrack?.id)
    await adapter.selectSecondarySubtitleTrack(secTrack.id)
    await adapter.setSecondarySubStyle({ pos: 8, scale: 1.1 })

    videoEl.currentTime = 3.0
    videoEl.dispatch('timeupdate')
    assert.equal((await adapter.getSubtitleText()).secondary, 'こんにちは')

    videoEl.currentTime = 6.0
    videoEl.dispatch('timeupdate')
    assert.equal((await adapter.getSubtitleText()).secondary, '')

    await adapter.selectSecondarySubtitleTrack('no')
    assert.equal(adapter.activeSecondarySubId, 'no')
    await adapter.destroy()
  } finally {
    globalThis.document = origDocument
  }
})

console.log(`webos-html5-player-selftest: ${passed} passed`)
