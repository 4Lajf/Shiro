/**
 * Real encoder integration selftest (H8):
 * Exercises `exportAnimeClip()` (MP4 with burned-in .ass subs, subtitle-missing fallback, GIF, and plain error
 * wording) and `buildFfmpegTranscodeArgs()` (720p H.264 Matroska) against a real local encoder binary
 * when installed on the host. Skips cleanly on minimal CI hosts without an encoder binary.
 *
 * Run: node --experimental-default-type=module scripts/encoder-integration-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { detectFfmpegPath, buildFfmpegTranscodeArgs } from '../electron/src/main/remoteHost/transcode.js'
import { exportAnimeClip } from '../electron/src/main/mpv/clipRecorder.js'

const bin = detectFfmpegPath()
if (!bin) {
  console.log('encoder-integration-selftest: skip (no encoder binary installed on this host)')
  process.exit(0)
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-encoder-selftest-'))
try {
  const assPath = path.join(tmp, 'sample.ass')
  fs.writeFileSync(assPath, [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 320',
    'PlayResY: 180',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,18,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,Shiro Smoke Subtitle'
  ].join('\n'), 'utf8')

  const mkvWithSubs = path.join(tmp, 'with-subs.mkv')
  const mkvNoSubs = path.join(tmp, 'no-subs.mkv')

  // Generate 2-second 320x180 synthetic MKV with video + audio + embedded ASS subtitle.
  const genWithSubs = spawnSync(bin, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-i', assPath,
    '-map', '0:v:0', '-map', '1:a:0', '-map', '2:s:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k',
    '-c:s', 'ass',
    mkvWithSubs
  ], { encoding: 'utf8', timeout: 30_000, windowsHide: true })
  assert.equal(genWithSubs.status, 0, `failed to synthesize MKV with subs: ${genWithSubs.stderr}`)

  // Generate 2-second synthetic MKV with NO subtitle stream.
  const genNoSubs = spawnSync(bin, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k',
    mkvNoSubs
  ], { encoding: 'utf8', timeout: 30_000, windowsHide: true })
  assert.equal(genNoSubs.status, 0, `failed to synthesize MKV without subs: ${genNoSubs.stderr}`)

  const outDir = path.join(tmp, 'out')

  // 1. MP4 clip with embedded ASS subtitles burned in.
  const mp4Res = await exportAnimeClip({
    videoPath: mkvWithSubs,
    startSec: 0,
    endSec: 1.2,
    format: 'mp4',
    includeSubs: true,
    folder: outDir,
    filename: 'clip-sub.mp4',
    ffmpegPath: bin
  })
  assert.equal(mp4Res.ok, true, `MP4 clip export failed: ${mp4Res.error}`)
  assert.equal(mp4Res.includeSubs, true)
  const mp4Bytes = fs.readFileSync(mp4Res.path)
  assert.ok(mp4Bytes.length > 2048, 'exported MP4 must be non-empty')
  assert.equal(mp4Bytes.subarray(4, 8).toString('ascii'), 'ftyp', 'exported MP4 must have valid ftyp box')

  // 2. Subtitle-missing fallback: includeSubs: true on a video with no subtitle stream retries cleanly.
  const fbRes = await exportAnimeClip({
    videoPath: mkvNoSubs,
    startSec: 0,
    endSec: 1.2,
    format: 'mp4',
    includeSubs: true,
    folder: outDir,
    filename: 'clip-fallback.mp4',
    ffmpegPath: bin
  })
  assert.equal(fbRes.ok, true, `fallback clip export failed: ${fbRes.error}`)
  assert.equal(fbRes.subtitleFallback, true, 'must report subtitleFallback when source has no subtitle stream')
  assert.equal(fbRes.includeSubs, false)
  assert.ok(fs.statSync(fbRes.path).size > 2048)

  // 3. GIF export with palettegen/paletteuse.
  const gifRes = await exportAnimeClip({
    videoPath: mkvNoSubs,
    startSec: 0,
    endSec: 1.0,
    format: 'gif',
    includeSubs: false,
    gifFps: 10,
    gifWidth: 160,
    folder: outDir,
    filename: 'clip.gif',
    ffmpegPath: bin
  })
  assert.equal(gifRes.ok, true, `GIF clip export failed: ${gifRes.error}`)
  const gifBytes = fs.readFileSync(gifRes.path)
  assert.equal(gifBytes.subarray(0, 6).toString('ascii'), 'GIF89a', 'exported GIF must start with GIF89a header')

  // 3b. Burned-in subtitles stand where the viewer's delay put them, in a video and in a GIF.
  const black = path.join(tmp, 'black.mkv')
  const genBlack = spawnSync(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:size=320x180:rate=15:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', black], { encoding: 'utf8', timeout: 30_000, windowsHide: true })
  assert.equal(genBlack.status, 0, `failed to make the black video: ${genBlack.stderr}`)
  const line = fs.readFileSync(assPath, 'utf8').replace('0:00:00.00,0:00:02.00', '0:00:02.00,0:00:04.00')
  const isShown = async (format, startSec, subtitleDelay) => {
    const res = await exportAnimeClip({ videoPath: black, startSec, endSec: startSec + 0.5, format, subtitleContent: line, subtitleName: 'line.ass', subtitleDelay, folder: outDir, filename: `delay.${format}`, gifWidth: 320 })
    assert.equal(res.ok, true, `${format} with a delay of ${subtitleDelay}: ${res.error}`)
    const frame = spawnSync(bin, ['-loglevel', 'error', '-i', res.path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024 }).stdout
    assert.equal(frame.length, 320 * 180)
    return frame.some((light) => light > 120)
  }
  for (const format of ['mp4', 'gif']) {
    assert.deepEqual([await isShown(format, 1, 0), await isShown(format, 2.5, 0)], [false, true], `${format}: no delay`)
    assert.deepEqual([await isShown(format, 2.5, 1.5), await isShown(format, 5, 1.5)], [false, true], `${format}: later`)
    assert.deepEqual([await isShown(format, 1, -1.5), await isShown(format, 3, -1.5)], [true, false], `${format}: earlier`)
  }
  assert.equal(await isShown('mp4', 0.5, 1.5), false, 'a clip that starts before the delay is over')

  // 4. Plain-language error wording on failure (never leaks raw "ffmpeg" or stderr).
  const badRes = await exportAnimeClip({
    videoPath: path.join(tmp, 'corrupt.mkv'),
    startSec: 0,
    endSec: 1.0,
    format: 'mp4',
    includeSubs: false,
    folder: outDir,
    filename: 'bad.mp4',
    ffmpegPath: bin
  })
  assert.equal(badRes.ok, false)
  assert.ok(!/ffmpeg/i.test(badRes.error || ''), `clip error must not leak "ffmpeg" jargon: ${badRes.error}`)

  // 5. Remote transcode pipeline (`buildFfmpegTranscodeArgs`) produces valid Matroska H.264 stream.
  const transcodeArgs = buildFfmpegTranscodeArgs(mkvWithSubs, '720p', 0)
  assert.ok(Array.isArray(transcodeArgs) && transcodeArgs.length > 0, 'buildFfmpegTranscodeArgs must return args array')
  const trans = spawnSync(bin, transcodeArgs, { timeout: 30_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
  assert.equal(trans.status, 0, `remote transcode failed: ${trans.stderr?.toString?.()}`)
  assert.ok(trans.stdout.length > 4096, 'transcoded Matroska stream must be non-empty')
  // Matroska EBML header magic bytes: 0x1A 0x45 0xDF 0xA3
  assert.deepEqual([...trans.stdout.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], 'transcoded output must be valid Matroska')

  console.log('encoder-integration-selftest: ok (MP4+subs, fallback, GIF, plain-error, 720p MKV transcode)')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
