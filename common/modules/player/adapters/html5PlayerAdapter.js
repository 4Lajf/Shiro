import { toast } from 'svelte-sonner'
import { decodeSubtitleBytes } from '@/modules/player/subtitleEncoding.js'
import { BasePlayerEngine } from '../baseEngine.js'
import { SUPPORTS } from '@/modules/support.js'

const ASS_HEADER_RX = /^\uFEFF?\s*\[Script Info\]/im
/** A subtitle inside a large video is read from the whole of it: after so long the viewer is told. */
const SUBTITLE_SLOW_MS = 4_000
const SUBTITLE_TOAST = 'player-subtitle'
const REMOTE_STREAM_RX = /^(https?:\/\/[^?#]+?)\/remote\/v1\/stream\/([^/?#]+)(?:\/hls\/index\.m3u8)?$/i

/**
 * Parse a Shiro PC Remote Host stream URL (`/remote/v1/stream/{episodeId}` or
 * `/remote/v1/stream/{episodeId}/hls/index.m3u8`) and extract base URL, episode ID,
 * auth token (from `?token=` or `Authorization: Bearer ...`), and query options.
 * Pure helper exported for unit tests.
 * @param {string} rawUrl
 * @param {Record<string, string> | null} [headers]
 */
export function parseRemoteStreamUrl (rawUrl, headers = null) {
  const input = String(rawUrl || '').trim()
  if (!input) return null
  let parsed
  try {
    parsed = new URL(input)
  } catch {
    return null
  }
  const baseAndPath = `${parsed.origin}${parsed.pathname}`
  const m = REMOTE_STREAM_RX.exec(baseAndPath)
  if (!m) return null
  const baseUrl = m[1]
  let episodeId = m[2]
  try { episodeId = decodeURIComponent(episodeId) } catch {}
  let token = parsed.searchParams.get('token') || ''
  if (!token && headers && typeof headers === 'object') {
    const auth = headers.Authorization || headers.authorization || ''
    const bm = /^Bearer\s+(.+)$/i.exec(String(auth).trim())
    if (bm) token = bm[1].trim()
  }
  const isHlsPath = /\/hls\/index\.m3u8$/i.test(parsed.pathname)
  const quality = String(parsed.searchParams.get('quality') || (isHlsPath ? 'tv-compat' : 'original')).toLowerCase()
  const format = String(parsed.searchParams.get('format') || (isHlsPath ? 'hls' : '')).toLowerCase()
  const startSec = Math.max(0, Number(parsed.searchParams.get('start')) || 0)
  const audioTrack = Math.max(0, Number(parsed.searchParams.get('audioTrack')) || 0)
  return { baseUrl, episodeId, token, quality, format, startSec, audioTrack }
}

/**
 * Build an authenticated MPEG-TS HLS playlist URL (`/remote/v1/stream/{episodeId}/hls/index.m3u8`)
 * for transcoded LG webOS (`hls.js` / native Starfish HLS) and browser playback.
 */
export function ensureHtml5HlsUrl (rawUrl, headers = null, overrides = {}) {
  const info = parseRemoteStreamUrl(rawUrl, headers)
  if (!info) return ''
  const rawQ = overrides.quality !== undefined ? String(overrides.quality).toLowerCase() : info.quality
  const quality = (rawQ === '720p' || rawQ === '480p' || rawQ === 'tv-compat') ? rawQ : 'tv-compat'
  const startSec = overrides.startSec !== undefined ? Math.max(0, Math.floor(Number(overrides.startSec) || 0)) : info.startSec
  const audioTrack = overrides.audioTrack !== undefined ? Math.max(0, Math.floor(Number(overrides.audioTrack) || 0)) : info.audioTrack

  const qs = new URLSearchParams()
  if (info.token) qs.set('token', info.token)
  qs.set('quality', quality)
  if (audioTrack > 0) qs.set('audioTrack', String(audioTrack))
  if (startSec > 0) qs.set('start', String(startSec))
  return `${info.baseUrl}/remote/v1/stream/${encodeURIComponent(info.episodeId)}/hls/index.m3u8?${qs.toString()}`
}

/**
 * Build an HTML5-playable `<video src>` URL, ensuring `?token=` is attached for Shiro Remote Host
 * streams (because `<video>` cannot send custom `Authorization` headers) and forcing `format=mp4`
 * when server-side transcoding is active.
 */
export function ensureHtml5StreamUrl (rawUrl, headers = null, overrides = {}) {
  const info = parseRemoteStreamUrl(rawUrl, headers)
  if (!info) return String(rawUrl || '')
  const quality = overrides.quality !== undefined ? String(overrides.quality).toLowerCase() : info.quality
  const isTranscode = quality === 'tv-compat' || quality === '720p' || quality === '480p'
  const format = overrides.format !== undefined ? String(overrides.format).toLowerCase() : (isTranscode ? 'mp4' : info.format)
  const startSec = overrides.startSec !== undefined ? Math.max(0, Math.floor(Number(overrides.startSec) || 0)) : info.startSec
  const audioTrack = overrides.audioTrack !== undefined ? Math.max(0, Math.floor(Number(overrides.audioTrack) || 0)) : info.audioTrack

  const qs = new URLSearchParams()
  if (info.token) qs.set('token', info.token)
  if (isTranscode) qs.set('quality', quality)
  if (format === 'mp4') qs.set('format', 'mp4')
  if (audioTrack > 0) qs.set('audioTrack', String(audioTrack))
  if (isTranscode && startSec > 0) qs.set('start', String(startSec))
  return `${info.baseUrl}/remote/v1/stream/${encodeURIComponent(info.episodeId)}?${qs.toString()}`
}

function parseTimestampSec (raw) {
  const clean = String(raw || '').trim().replace(',', '.')
  const parts = clean.split(':').map((p) => Number(p))
  if (parts.some((n) => !Number.isFinite(n))) return null
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return null
}

function formatAssTime (sec) {
  const clamped = Math.max(0, Number(sec) || 0)
  const h = Math.floor(clamped / 3600)
  const m = Math.floor((clamped % 3600) / 60)
  const s = Math.floor(clamped % 60)
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100)
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function formatVttTime (sec) {
  const total = Math.round(Math.max(0, Number(sec) || 0) * 1000) // rounded first, so 3.9999 s is 4.000 and not 3.1000
  const h = Math.floor(total / 3_600_000)
  const m = Math.floor((total % 3_600_000) / 60_000)
  const s = Math.floor((total % 60_000) / 1000)
  const ms = total % 1000
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

/**
 * What an ASS line says, without its formatting. A drawn shape (`{\p1}m 0 0 l 640 0{\p0}`, the background of a translated sign) is no
 * text: its coordinates stood on the screen as rows of numbers.
 * @param {string} body
 */
function assLineText (body) {
  let isDrawing = false
  let text = ''
  for (const part of body.split(/(\{[^}]*\})/)) {
    if (/^\{[^}]*\}$/.test(part)) {
      for (const [, scale] of part.matchAll(/\\p(\d+)/g)) isDrawing = Number(scale) > 0
    } else if (!isDrawing) text += part
  }
  return text
}

/**
 * The lines of an ASS file that say something, each once: a sign is often there several times over, one layer for its glow and one for
 * its letters, which without the formatting is the same text again.
 * @param {string} text @returns {Array<{ start: string, end: string, raw: string, said: string }>} the times as the file writes them
 */
function assLines (text) {
  const lines = []
  const seen = new Set()
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!/^Dialogue:/i.test(line)) continue
    const parts = line.slice(line.indexOf(':') + 1).split(',')
    if (parts.length < 10) continue
    const [start, end] = [parts[1].trim(), parts[2].trim()]
    const raw = parts.slice(9).join(',')
    const said = assLineText(raw).trim()
    const key = [start, end, said].join()
    if (!said || seen.has(key)) continue
    seen.add(key)
    lines.push({ start, end, raw, said })
  }
  return lines
}

/** ASS writes a line break as `\N` and a hard space as `\h`. @param {string} said */
const withLineBreaks = (said) => said.replace(/\\N|\\n/g, '\n').replace(/\\h/g, ' ').trim()

function parseSrtOrVttCues (rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = text.split(/\n{2,}/)
  const cues = []
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    if (!lines.length) continue
    if (/^WEBVTT/i.test(lines[0]) || /^NOTE\b/i.test(lines[0]) || /^STYLE\b/i.test(lines[0])) continue
    const timeIdx = lines.findIndex((l) => l.includes('-->'))
    if (timeIdx < 0) continue
    const [rawStart, rawEndRest] = lines[timeIdx].split('-->')
    const rawEnd = String(rawEndRest || '').trim().split(/\s+/)[0]
    const start = parseTimestampSec(rawStart)
    const end = parseTimestampSec(rawEnd)
    if (start == null || end == null || end <= start) continue
    const body = lines.slice(timeIdx + 1).join('\n').trim()
    if (!body) continue
    cues.push({ start, end, body })
  }
  return cues
}

/**
 * Convert `.srt` or `.vtt` subtitle text into a crisp 1080p ASS script for JASSUB.
 * Returns ASS/SSA inputs untouched when no scale/background/override transformation is requested.
 * Pure helper exported for unit tests.
 * @param {string} rawText
 * @param {{ font?: string, scale?: number, bgOpacity?: number, assOverride?: string }} [opts]
 */
export function convertPlainSubToAss (rawText, opts = {}) {
  const text = String(rawText || '')
  const scale = Math.max(0.5, Math.min(2.5, Number(opts.scale) || 1))
  const bgOpacity = Math.max(0, Math.min(1, Number(opts.bgOpacity) || 0))
  const assOverride = String(opts.assOverride || 'no').toLowerCase()
  const font = String(opts.font || 'Liberation Sans').replace(/[,;\r\n]/g, '')
  const backAlphaHex = Math.max(0, Math.min(255, Math.round((1 - bgOpacity) * 255))).toString(16).padStart(2, '0').toUpperCase()
  const backColour = bgOpacity > 0 ? `&H${backAlphaHex}000000` : '&H64000000'
  const borderStyle = bgOpacity > 0 ? 3 : 1
  const fontSize = Math.round(62 * scale)

  if (ASS_HEADER_RX.test(text)) {
    const forcePlain = assOverride === 'force' || assOverride === 'strip'
    if (!forcePlain && Math.abs(scale - 1) < 0.01 && bgOpacity <= 0) return text
    if (forcePlain) {
      const lines = [
        '[Script Info]',
        'ScriptType: v4.00+',
        'PlayResX: 1920',
        'PlayResY: 1080',
        'WrapStyle: 0',
        'ScaledBorderAndShadow: yes',
        '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        `Style: Default,${font},${fontSize},&H00FFFFFF,&H000000FF,&H00000000,${backColour},-1,0,0,0,100,100,0,0,${borderStyle},3,1.5,2,48,48,44,1`,
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
      ]
      // One layer: lines of two layers are drawn over each other, and those of one are put above each other.
      for (const { start, end, said } of assLines(text)) lines.push(`Dialogue: 0,${start},${end},Default,,0,0,0,,${said}`)
      return lines.join('\n')
    }
    // Scale ASS `[V4+ Styles]` font sizes and/or enable opaque background box while keeping script layout.
    let inStyles = false
    let formatCols = []
    const outLines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => {
      const trimmed = line.trim()
      if (/^\[.+\]$/.test(trimmed)) {
        inStyles = /^\[V4\+? Styles\]$/i.test(trimmed)
        formatCols = []
        return line
      }
      if (!inStyles) return line
      if (/^Format:/i.test(trimmed)) {
        formatCols = trimmed.slice(trimmed.indexOf(':') + 1).split(',').map((c) => c.trim().toLowerCase())
        return line
      }
      if (/^Style:/i.test(trimmed) && formatCols.length) {
        const prefix = line.slice(0, line.indexOf(':') + 1)
        const vals = line.slice(line.indexOf(':') + 1).split(',')
        const fsIdx = formatCols.indexOf('fontsize')
        if (fsIdx >= 0 && fsIdx < vals.length) {
          const orig = Number(vals[fsIdx])
          if (Number.isFinite(orig) && orig > 0) vals[fsIdx] = String(Math.max(8, Math.round(orig * scale)))
        }
        if (bgOpacity > 0) {
          const bsIdx = formatCols.indexOf('borderstyle')
          const bcIdx = formatCols.indexOf('backcolour')
          const ocIdx = formatCols.indexOf('outlinecolour')
          if (bsIdx >= 0 && bsIdx < vals.length) vals[bsIdx] = '3'
          if (bcIdx >= 0 && bcIdx < vals.length) vals[bcIdx] = backColour
          if (ocIdx >= 0 && ocIdx < vals.length) vals[ocIdx] = backColour
        }
        return `${prefix} ${vals.map((v) => v.trim()).join(',')}`
      }
      return line
    })
    return outLines.join('\n')
  }

  const cues = parseSrtOrVttCues(text)
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${font},${fontSize},&H00FFFFFF,&H000000FF,${bgOpacity > 0 ? backColour : '&H00000000'},${backColour},-1,0,0,0,100,100,0,0,${borderStyle},3,1.5,2,48,48,44,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ]
  for (const cue of cues) {
    const clean = cue.body
      .replace(/<i>/gi, '{\\i1}').replace(/<\/i>/gi, '{\\i0}')
      .replace(/<b>/gi, '{\\b1}').replace(/<\/b>/gi, '{\\b0}')
      .replace(/<u>/gi, '{\\u1}').replace(/<\/u>/gi, '{\\u0}')
      .replace(/<[^>]+>/g, '')
      .replace(/\n/g, '\\N')
    lines.push(`Dialogue: 0,${formatAssTime(cue.start)},${formatAssTime(cue.end)},Default,,0,0,0,,${clean}`)
  }
  return lines.join('\n')
}

/**
 * Convert ASS/SSA or SRT text into WebVTT for native `<track>` fallback when OffscreenCanvas/WASM
 * is unavailable (e.g. legacy webOS 6.0 / Chrome 79).
 * Shifts cue timestamps by `-offsetSec` so transcoded streams starting at `startSec > 0` and
 * user subtitle delays stay in sync with `<video>.currentTime`.
 */
export function convertSubToWebVtt (rawText, offsetSec = 0, opts = {}) {
  const shift = Number.isFinite(Number(offsetSec)) ? Number(offsetSec) : 0
  const pos = Number.isFinite(Number(opts?.pos)) ? Number(opts.pos) : 100
  const bottomLinePct = Math.max(10, Math.min(95, Math.round(82 + ((pos - 100) * 0.6))))
  const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (/^\s*WEBVTT/i.test(text) && shift === 0 && pos === 100) return text
  const out = ['WEBVTT', '']
  if (ASS_HEADER_RX.test(text)) {
    for (const line of assLines(text)) {
      const rawStart = parseTimestampSec(line.start)
      const rawEnd = parseTimestampSec(line.end)
      if (rawStart == null || rawEnd == null || rawEnd <= rawStart) continue
      const end = rawEnd - shift
      if (end <= 0) continue
      const start = Math.max(0, rawStart - shift)
      let cueSettings = ` line:${bottomLinePct}%`
      if (/\{\\[^}]*\\?an[789]\b/i.test(line.raw)) cueSettings = ' line:6%'
      else if (/\{\\[^}]*\\?an[456]\b/i.test(line.raw)) cueSettings = ' line:50%'
      const body = withLineBreaks(line.said)
      if (body) out.push(`${formatVttTime(start)} --> ${formatVttTime(end)}${cueSettings}`, body, '')
    }
    return out.join('\n')
  }
  const cues = parseSrtOrVttCues(text)
  for (const cue of cues) {
    const end = cue.end - shift
    if (end <= 0) continue
    const start = Math.max(0, cue.start - shift)
    out.push(`${formatVttTime(start)} --> ${formatVttTime(end)} line:${bottomLinePct}%`, cue.body, '')
  }
  return out.join('\n')
}

/**
 * Parse ASS/SSA, SRT, or WebVTT text into plain timed cue objects for lightweight secondary
 * (Dual Subtitles) overlay rendering on LG webOS / HTML5 players.
 * @param {string} rawText
 * @returns {Array<{ start: number, end: number, text: string }>}
 */
export function parseSubtitleCues (rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!text.trim()) return []
  const cues = []
  if (ASS_HEADER_RX.test(text)) {
    for (const line of assLines(text)) {
      const start = parseTimestampSec(line.start)
      const end = parseTimestampSec(line.end)
      if (start == null || end == null || end <= start) continue
      const body = withLineBreaks(line.said)
      if (body) cues.push({ start, end, text: body })
    }
  } else {
    for (const cue of parseSrtOrVttCues(text)) {
      const body = String(cue.body || '').replace(/<[^>]+>/g, '').trim()
      if (body) cues.push({ start: cue.start, end: cue.end, text: body })
    }
  }
  cues.sort((a, b) => a.start - b.start || a.end - b.end)
  return cues
}

function resolveJassubAssetUrls (baseUrl = '') {
  const root = baseUrl || (typeof window !== 'undefined' && window.location?.href ? window.location.href : 'http://localhost/')
  const rel = (p) => {
    try { return new URL(p, root).href } catch { return p }
  }
  return {
    workerUrl: rel('./jassub/worker.js'),
    wasmUrl: rel('./jassub/jassub-worker.wasm'),
    modernWasmUrl: rel('./jassub/jassub-worker-modern.wasm'),
    wasmWorkerUrl: rel('./jassub/jassub-worker.js'),
    modernWasmWorkerUrl: rel('./jassub/jassub-worker-modern.js'),
    defaultFontUrl: rel('./jassub/default.woff2')
  }
}

function guessTrackName (name, fallback) {
  const clean = String(name || '').trim()
  if (!clean) return fallback
  return clean.replace(/\.[^.]+$/, '')
}

/**
 * HTML5 `<video>` + JASSUB (`libass` WASM) `PlayerEngine` adapter for LG webOS TV and browsers.
 *
 * Implements the same `BasePlayerEngine` contract as `ElectronMpvAdapter` and `AndroidMpvAdapter`:
 * - Direct play for browser/webOS-compatible streams + automatic fallback to Shiro PC's
 *   fragmented MP4 transcode (`quality=tv-compat&format=mp4`) on unsupported anime MKV codecs.
 * - Automatic `/remote/v1/stream/{id}/probe` discovery of embedded audio tracks, embedded `.ass`/`.srt`
 *   subtitles, attached MKV fonts, and chapters.
 * - Full styled `.ass`/`.ssa` rendering via JASSUB (with TV-safe memory caps and WebVTT `<track>` fallback).
 */
export class Html5PlayerAdapter extends BasePlayerEngine {
  #stageEl = null
  #videoEl = null
  #trackEl = null
  #trackBlobUrl = ''
  #jassub = null
  #jassubFactory = null
  #jassubBaseUrl = ''
  #hls = null
  #hlsFactory = null
  #usingHls = false
  #hlsDisabledForSource = false
  #fetchFn = null
  #boundHandlers = []
  #loadGen = 0
  #source = null
  #remoteInfo = null
  #activeQuality = 'original'
  #activeAudioIndex = 0
  #transcodeStartSec = 0
  #probedDuration = 0
  #didTranscodeFallback = false
  #hasEmittedMetadataForLoad = false
  #activeHlsSessionId = ''
  #hlsSessionRetried = false
  #activeNativeSub = null
  #fontUrls = []
  #subContentCache = new Map()
  /** Ends what is asked for the first and for the second subtitle: another is chosen, or none, or another video. */
  #subtitleAsks = { first: new AbortController(), second: new AbortController() }
  #subDelay = 0
  #secondarySubDelay = 0
  #subBgOpacity = 0
  #subAssOverride = 'no'
  #subFont = ''
  #activePrimaryRaw = null
  #cueStyleEl = null
  #primaryCues = []
  #secondarySubEl = null
  #secondaryCues = []
  #secondarySubPos = 5
  #secondarySubScale = 0.85
  #lastSecondaryText = ''
  #pendingStartTime = 0
  #seeking = false
  #abLoopSeeking = false

  constructor (opts = {}) {
    super()
    this.#jassubFactory = typeof opts.jassubFactory === 'function' ? opts.jassubFactory : null
    this.#jassubBaseUrl = String(opts.jassubBaseUrl || '')
    this.#hlsFactory = typeof opts.hlsFactory === 'function' ? opts.hlsFactory : null
    this.#fetchFn = typeof opts.fetchFn === 'function' ? opts.fetchFn : (typeof fetch === 'function' ? fetch.bind(globalThis) : null)
    this._backendInfo = {
      backend: SUPPORTS.isWebOS ? 'webos-html5-hls-jassub' : 'html5-hls-jassub',
      sharedTexture: false,
      hdrSupported: false
    }
  }

  get isTranscodeStream () {
    return this._isTranscodeStream
  }

  get _isTranscodeStream () {
    return this.#activeQuality === 'tv-compat' || this.#activeQuality === '720p' || this.#activeQuality === '480p'
  }

  #effectiveTimeFromVideo () {
    const raw = Number(this.#videoEl?.currentTime)
    const vTime = Number.isFinite(raw) && raw >= 0 ? raw : 0
    return this._isTranscodeStream ? (this.#transcodeStartSec + vTime) : vTime
  }

  #currentSubtitleOffset () {
    return (this._isTranscodeStream ? this.#transcodeStartSec : 0) - this.#subDelay
  }

  #syncJassubOffset () {
    const offset = this.#currentSubtitleOffset()
    if (this.#jassub) {
      this.#jassub.timeOffset = offset
      try { this.#jassub.resize?.(true) } catch {}
    } else if (this.#activeNativeSub && this.#trackEl) {
      this.#renderSubtitleWithNativeTrack(this.#activeNativeSub.rawText, this.#activeNativeSub.title)
    }
  }

  #applyPrimarySubtitleStyle () {
    // Shift JASSUB canvas vertically via CSS custom property so user Subtitle Position composes with HUD-visible lift.
    const posOffsetPct = Math.max(-40, Math.min(20, (Number(this._subPos) || 100) - 100))
    const canvas = this.#jassub?._canvas || (typeof document !== 'undefined' ? this.#stageEl?.querySelector?.('canvas.JASSUB') : null)
    if (canvas && canvas.style) {
      if (typeof canvas.style.setProperty === 'function') canvas.style.setProperty('--shiro-sub-offset', `${posOffsetPct}%`)
      else canvas.style.transform = posOffsetPct !== 0 ? `translateY(${posOffsetPct}%)` : ''
    }
    if (this.#stageEl && typeof document !== 'undefined') {
      if (!this.#cueStyleEl) {
        this.#cueStyleEl = document.createElement('style')
        this.#cueStyleEl.className = 'shiro-html5-cue-style'
        this.#stageEl.appendChild(this.#cueStyleEl)
      }
      const scalePct = Math.round(Math.max(50, Math.min(250, (Number(this._subScale) || 1) * 100)))
      const bg = this.#subBgOpacity > 0 ? `rgba(0, 0, 0, ${this.#subBgOpacity.toFixed(2)})` : 'transparent'
      this.#cueStyleEl.textContent = `.shiro-html5-video::cue { font-size: ${scalePct}%; background-color: ${bg}; }`
    }
  }

  async mount (containerEl) {
    if (this._destroyed) return
    this._container = containerEl || null
    if (!containerEl || typeof document === 'undefined') return

    const stage = document.createElement('div')
    stage.className = 'shiro-html5-stage'
    stage.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;width:100%;height:100%;background:#000;overflow:hidden;pointer-events:none;'

    const video = document.createElement('video')
    video.className = 'shiro-html5-video'
    video.setAttribute('playsinline', '')
    video.setAttribute('webkit-playsinline', '')
    video.crossOrigin = 'anonymous'
    video.preload = 'auto'
    video.style.cssText = 'width:100%;height:100%;display:block;object-fit:contain;background:#000;'

    stage.appendChild(video)
    containerEl.appendChild(stage)
    this.#stageEl = stage
    this.#videoEl = video

    this.#bindVideoEvents(video)
  }

  #bindVideoEvents (video) {
    const add = (ev, fn) => {
      video.addEventListener(ev, fn)
      this.#boundHandlers.push([video, ev, fn])
    }

    add('loadedmetadata', () => {
      if (this._destroyed) return
      const vDur = Number(video.duration)
      const resolvedDur = (this._isTranscodeStream && this.#probedDuration > 0)
        ? this.#probedDuration
        : (this._isTranscodeStream && this.#transcodeStartSec > 0
            ? 0
            : ((Number.isFinite(vDur) && vDur > 0 && vDur !== Infinity) ? vDur : this.#probedDuration))
      if (resolvedDur > 0) this._duration = resolvedDur
      this._videoWidth = Number(video.videoWidth) || this._videoWidth
      this._videoHeight = Number(video.videoHeight) || this._videoHeight
      this._ready = true
      this._hasFrame = true
      this._ended = false
      const desiredRate = this._playbackRate || 1
      if (Number(video.playbackRate) !== desiredRate) {
        try {
          video.defaultPlaybackRate = desiredRate
          video.playbackRate = desiredRate
        } catch {}
      }
      // Re-arm JASSUB render loop & timeOffset after any fMP4 reload/seek/audio-switch.
      if (this.#jassub) {
        this.#syncJassubOffset()
        try { this.#jassub.resize?.(true) } catch {}
      }

      if (this.#pendingStartTime > 0 && !this._isTranscodeStream) {
        const target = this._duration > 0 ? Math.min(this._duration - 0.5, this.#pendingStartTime) : this.#pendingStartTime
        this.#pendingStartTime = 0
        if (target > 0) {
          try { video.currentTime = target } catch {}
        }
      } else {
        this.#pendingStartTime = 0
      }

      // Discover native HTMLMediaElement.audioTracks if no server probe populated audio tracks yet (webOS direct play).
      if (!this._tracks.audio.length && video.audioTracks && video.audioTracks.length) {
        const nativeAudio = []
        for (let i = 0; i < video.audioTracks.length; i++) {
          const t = video.audioTracks[i]
          nativeAudio.push({
            id: i + 1,
            audioIndex: i,
            title: t.label || `Audio ${i + 1}`,
            label: t.label || '',
            lang: t.language || '',
            language: t.language || '',
            selected: !!t.enabled,
            default: i === 0
          })
        }
        this._tracks = { ...this._tracks, audio: nativeAudio }
        this._emit('trackschange', this._tracks)
      }

      if (!this.#hasEmittedMetadataForLoad) {
        this.#hasEmittedMetadataForLoad = true
        this._emit('loadedmetadata', {
          duration: this._duration,
          videoWidth: this._videoWidth,
          videoHeight: this._videoHeight
        })
      } else if (this._buffering) {
        this._buffering = false
        this._emit('buffering', { buffering: false })
      }
      if (this._videoWidth > 0 && this._videoHeight > 0) {
        this._emit('videoresize', { videoWidth: this._videoWidth, videoHeight: this._videoHeight })
      }
      if (this._duration > 0) this._emit('durationchange', { duration: this._duration })
    })

    add('durationchange', () => {
      if (this._destroyed) return
      // On progressive fMP4 transcodes, browser `video.duration` reflects only streamed/buffered bytes from `startSec`;
      // keep the full probed episode duration so the seekbar never shrinks.
      if (this._isTranscodeStream && this.#probedDuration > 0) {
        if (this._duration !== this.#probedDuration) {
          this._duration = this.#probedDuration
          this._emit('durationchange', { duration: this.#probedDuration })
        }
        return
      }
      const vDur = Number(video.duration)
      if (Number.isFinite(vDur) && vDur > 0 && vDur !== Infinity && vDur !== this._duration) {
        this._duration = vDur
        this._emit('durationchange', { duration: vDur })
      }
    })

    add('timeupdate', () => {
      if (this._destroyed || !this._ready) return
      const now = this.#effectiveTimeFromVideo()
      this._setTimeBase(now)
      this.#updateSecondaryOverlay(now)
      this._emit('timeupdate', { currentTime: now })
      if (this._abLoop.a != null && this._abLoop.b != null && now >= this._abLoop.b && !this.#abLoopSeeking) {
        this.#abLoopSeeking = true
        this.seek(this._abLoop.a, 'exact').finally(() => { this.#abLoopSeeking = false })
      }
    })

    add('play', () => {
      if (this._destroyed) return
      this._paused = false
      this._ended = false
      this._setTimeBase(this.#effectiveTimeFromVideo())
      this._emit('play')
    })

    add('playing', () => {
      if (this._destroyed) return
      this._paused = false
      this._ended = false
      if (this._buffering) {
        this._buffering = false
        this._emit('buffering', { buffering: false })
      }
      this._setTimeBase(this.#effectiveTimeFromVideo())
      this._emit('playing')
    })

    add('pause', () => {
      if (this._destroyed) return
      this._paused = true
      this._setTimeBase(this.#effectiveTimeFromVideo())
      this._emit('pause')
    })

    add('waiting', () => {
      if (this._destroyed) return
      if (!this._buffering) {
        this._buffering = true
        this._setTimeBase(this.#effectiveTimeFromVideo())
        this._emit('buffering', { buffering: true })
      }
    })

    add('canplay', () => {
      if (this._destroyed) return
      if (this._buffering) {
        this._buffering = false
        this._emit('buffering', { buffering: false })
      }
    })

    add('seeked', () => {
      if (this._destroyed) return
      this.#seeking = false
      const now = this.#effectiveTimeFromVideo()
      this._setTimeBase(now)
      this._emit('seeked', { currentTime: now })
    })

    add('ratechange', () => {
      if (this._destroyed) return
      const r = Number(video.playbackRate) || 1
      this._playbackRate = r
      this._setTimeBase(this.#effectiveTimeFromVideo())
      this._emit('ratechange', { rate: r })
    })

    add('ended', () => {
      if (this._destroyed || this._ended) return
      const livePos = this.#effectiveTimeFromVideo()
      // If a transcoded stream stops well before the episode ends (FFmpeg crash, eviction, or network drop),
      // never snap `currentTime` to full duration or emit `ended` (which would falsely scrobble & auto-advance).
      if (this._isTranscodeStream && this._duration > 60 && (this._duration - livePos) > 15) {
        this._paused = true
        this._setTimeBase(livePos)
        this._emit('timeupdate', { currentTime: this.currentTime })
        this._emit('pause')
        this._emit('error', { message: 'Transcoded stream ended before the episode finished', code: 'network', fatal: true })
        return
      }
      this._ended = true
      this._paused = true
      if (this._duration > 0) this._setTimeBase(this._duration)
      this._emit('timeupdate', { currentTime: this.currentTime })
      this._emit('pause')
      this._emit('ended')
    })

    add('error', () => {
      if (this._destroyed || !this.#source) return
      const mediaErr = video.error
      const errCode = mediaErr?.code || 0
      // Auto-fallback to Shiro PC's HLS (or fMP4) transcode if the original anime MKV fails to decode.
      if (
        this.#remoteInfo &&
        !this._isTranscodeStream &&
        !this.#didTranscodeFallback &&
        (errCode === 3 || errCode === 4)
      ) {
        this.#didTranscodeFallback = true
        const resumeAt = Math.max(0, Math.floor(this.#effectiveTimeFromVideo() || this.#pendingStartTime || 0))
        this.#reloadRemoteStream({ quality: 'tv-compat', format: 'hls', startSec: resumeAt, audioTrack: this.#activeAudioIndex }).catch(() => {})
        return
      }
      this._buffering = false
      this._emit('buffering', { buffering: false })
      const codeMap = { 1: 'aborted', 2: 'network', 3: 'decode', 4: 'unsupported' }
      this._emit('error', {
        code: codeMap[errCode] || 'unknown',
        message: mediaErr?.message || 'HTML5 video playback failed'
      })
    })
  }

  setViewport ({ visible = true, mode = 'full' } = {}) {
    if (!this.#stageEl || this._destroyed) return
    const effectiveVisible = SUPPORTS.isTV && mode === 'mini' ? false : !!visible
    this.#stageEl.style.display = effectiveVisible ? 'block' : 'none'
    if (effectiveVisible && this.#jassub) {
      try { this.#jassub.resize?.(false) } catch {}
    }
  }

  async #destroySubtitles () {
    const inst = this.#jassub
    this.#jassub = null
    if (this.#trackEl) {
      try { this.#trackEl.remove() } catch {}
      this.#trackEl = null
    }
    if (this.#trackBlobUrl) {
      try { URL.revokeObjectURL(this.#trackBlobUrl) } catch {}
      this.#trackBlobUrl = ''
    }
    this.#activePrimaryRaw = null
    this.#primaryCues = []
    this.#secondaryCues = []
    this._secondarySubId = 'no'
    this.#lastSecondaryText = ''
    if (this.#secondarySubEl) {
      try { this.#secondarySubEl.textContent = ''; this.#secondarySubEl.style.display = 'none' } catch {}
    }
    // Last: what is loaded while this waits is not cleared with it.
    try { await inst?.destroy() } catch {}
  }

  #teardownRemoteHlsSession () {
    const sid = this.#activeHlsSessionId
    this.#activeHlsSessionId = ''
    if (!sid || !this.#remoteInfo) return
    const qs = new URLSearchParams({ session: sid })
    if (this.#remoteInfo.token) qs.set('token', this.#remoteInfo.token)
    const stopUrl = `${this.#remoteInfo.baseUrl}/remote/v1/stream/${encodeURIComponent(this.#remoteInfo.episodeId)}/hls?${qs.toString()}`
    if (this.#fetchFn) {
      try {
        this.#fetchFn(stopUrl, { method: 'DELETE', keepalive: true }).catch(() => {})
      } catch {}
    }
  }

  #destroyHls () {
    this.#usingHls = false
    this.#teardownRemoteHlsSession()
    if (this.#hls) {
      const inst = this.#hls
      this.#hls = null
      try { inst.destroy?.() } catch {}
    }
  }

  async #loadHlsCtor () {
    if (this.#hlsFactory) return this.#hlsFactory
    if (typeof globalThis.__SHIRO_LOAD_HLS__ === 'function') {
      const mod = await globalThis.__SHIRO_LOAD_HLS__().catch(() => null)
      return mod?.default || mod || null
    }
    return null
  }

  async #attachSourceToVideo (url, { useHls = false, fallbackUrl = '', gen = this.#loadGen } = {}) {
    if (!this.#videoEl || gen !== this.#loadGen || this._destroyed) return
    this.#destroyHls()
    const video = this.#videoEl

    if (useHls && !this.#hlsDisabledForSource) {
      const HlsCtor = await this.#loadHlsCtor()
      if (gen !== this.#loadGen || this._destroyed) return

      const canHlsJs = Boolean(
        HlsCtor &&
        (typeof HlsCtor.isSupported !== 'function' || HlsCtor.isSupported())
      )
      if (canHlsJs) {
        try {
          const hlsConfig = {
            enableWorker: typeof Worker === 'function',
            lowLatencyMode: false,
            maxBufferLength: SUPPORTS.isWebOS || SUPPORTS.isTV ? 24 : 30,
            maxMaxBufferLength: SUPPORTS.isWebOS || SUPPORTS.isTV ? 48 : 60,
            backBufferLength: SUPPORTS.isWebOS || SUPPORTS.isTV ? 16 : 30,
            startPosition: 0
          }
          const hls = typeof HlsCtor.isSupported === 'function'
            ? new HlsCtor(hlsConfig)
            : await HlsCtor(hlsConfig)
          if (gen !== this.#loadGen || this._destroyed) {
            try { hls.destroy?.() } catch {}
            return
          }
          this.#hls = hls
          this.#usingHls = true
          let mediaRecovered = false
          const MANIFEST_LOADED = HlsCtor.Events?.MANIFEST_LOADED || 'hlsManifestLoaded'
          const MANIFEST_PARSED = HlsCtor.Events?.MANIFEST_PARSED || 'hlsManifestParsed'
          const ERROR_EVENT = HlsCtor.Events?.ERROR || 'hlsError'
          const MEDIA_ERR = HlsCtor.ErrorTypes?.MEDIA_ERROR || 'mediaError'

          hls.on?.(MANIFEST_LOADED, (_evt, data) => {
            if (gen !== this.#loadGen || this._destroyed) return
            try {
              const hdr = data?.networkDetails?.getResponseHeader?.('x-shiro-hls-session')
              if (hdr) this.#activeHlsSessionId = String(hdr).trim()
            } catch {}
          })

          hls.on?.(MANIFEST_PARSED, () => {
            if (gen !== this.#loadGen || this._destroyed) return
            this.#hlsSessionRetried = false
            if (!this._paused) { // as it is now: paused or left while the PC was starting, it stays so
              try { video.play().catch(() => {}) } catch {}
            }
          })

          hls.on?.(ERROR_EVENT, (_evt, data) => {
            if (gen !== this.#loadGen || this._destroyed || !data?.fatal) return
            if (data.type === MEDIA_ERR && !mediaRecovered && typeof hls.recoverMediaError === 'function') {
              mediaRecovered = true
              try { hls.recoverMediaError() } catch {}
              return
            }
            const resumeAt = Math.max(0, Math.floor(this.currentTime || this.#transcodeStartSec || 0))
            // If an HLS session timed out after a long pause (404 on segment), restart HLS once at current position!
            const isSegment404 = Number(data?.response?.code) === 404 && /frag/i.test(String(data?.details || ''))
            if (isSegment404 && !this.#hlsSessionRetried && this.#remoteInfo) {
              this.#hlsSessionRetried = true
              this.#reloadRemoteStream({
                quality: this.#activeQuality,
                format: 'hls',
                startSec: resumeAt,
                audioTrack: this.#activeAudioIndex
              }).catch(() => {})
              return
            }
            // Fall back seamlessly to progressive fMP4 at the CURRENT playback position (never stale initial startSec).
            if (fallbackUrl) {
              this.#hlsDisabledForSource = true
              const dynamicMp4 = this.#source
                ? ensureHtml5StreamUrl(this.#source.url, this.#source.headers, {
                    quality: this.#activeQuality,
                    format: 'mp4',
                    startSec: resumeAt,
                    audioTrack: this.#activeAudioIndex
                  })
                : fallbackUrl
              this.#transcodeStartSec = resumeAt
              this.#syncJassubOffset()
              this.#attachSourceToVideo(dynamicMp4 || fallbackUrl, { useHls: false, gen }).catch(() => {})
              return
            }
            this._buffering = false
            this._emit('buffering', { buffering: false })
            this._emit('error', { code: 'network', message: data?.details || 'HLS playback failed', fatal: true })
          })
          hls.loadSource(url)
          hls.attachMedia(video)
          return
        } catch {
          this.#destroyHls()
        }
      }

      // Native HLS fallback (e.g., LG webOS Starfish or Safari without MSE/hls.js).
      if (typeof video.canPlayType === 'function' && video.canPlayType('application/vnd.apple.mpegurl')) {
        this.#usingHls = true
        video.src = url
        video.load()
        if (!this._paused) {
          try { await video.play() } catch {}
        }
        return
      }
    }

    const directUrl = (useHls && fallbackUrl) ? fallbackUrl : url
    video.src = directUrl
    video.load()
    if (!this._paused) {
      try { await video.play() } catch {}
    }
  }

  async #reloadRemoteStream ({ quality, format = 'hls', startSec = 0, audioTrack = 0 }) {
    if (!this.#source || !this.#videoEl) return
    const gen = this.#loadGen
    this.#activeQuality = quality
    this.#activeAudioIndex = audioTrack
    this.#transcodeStartSec = quality === 'original' ? 0 : Math.max(0, Math.floor(Number(startSec) || 0))
    const isTranscode = quality === 'tv-compat' || quality === '720p' || quality === '480p'
    const wantHls = isTranscode && format !== 'mp4' && !this.#hlsDisabledForSource
    const mp4Url = ensureHtml5StreamUrl(this.#source.url, this.#source.headers, {
      quality,
      format: isTranscode ? 'mp4' : '',
      startSec: this.#transcodeStartSec,
      audioTrack
    })
    const primaryUrl = wantHls
      ? ensureHtml5HlsUrl(this.#source.url, this.#source.headers, { quality, startSec: this.#transcodeStartSec, audioTrack })
      : mp4Url
    this._buffering = true
    this._emit('buffering', { buffering: true })
    this.#syncJassubOffset()
    const desiredRate = this._playbackRate || 1
    this.#videoEl.defaultPlaybackRate = desiredRate
    this.#videoEl.playbackRate = desiredRate
    await this.#attachSourceToVideo(primaryUrl || mp4Url, {
      useHls: Boolean(wantHls && primaryUrl),
      fallbackUrl: mp4Url,
      gen
    })
  }

  async #probeRemoteMedia (gen, remoteInfo) {
    if (!remoteInfo || !this.#fetchFn) return
    const qs = remoteInfo.token ? `?token=${encodeURIComponent(remoteInfo.token)}` : ''
    const probeUrl = `${remoteInfo.baseUrl}/remote/v1/stream/${encodeURIComponent(remoteInfo.episodeId)}/probe${qs}`
    const res = await this.#fetchFn(probeUrl).catch(() => null)
    if (!res || !res.ok || gen !== this.#loadGen || this._destroyed) return
    const data = await res.json().catch(() => null)
    if (!data || !data.ok || gen !== this.#loadGen || this._destroyed) return

    if (Number.isFinite(data.duration) && data.duration > 0) {
      this.#probedDuration = data.duration
      if (this._isTranscodeStream || !this._duration || !Number.isFinite(this._duration) || data.duration > this._duration) {
        this._duration = data.duration
        this._emit('durationchange', { duration: data.duration })
      }
    }

    const tokParam = remoteInfo.token ? `?token=${encodeURIComponent(remoteInfo.token)}` : ''
    this.#fontUrls = (Array.isArray(data.fonts) ? data.fonts : []).map((f) =>
      `${remoteInfo.baseUrl}/remote/v1/stream/${encodeURIComponent(remoteInfo.episodeId)}/attachment/${Number(f.index)}${tokParam}`
    )

    const videoTracks = (Array.isArray(data.video) ? data.video : []).map((v, idx) => ({
      id: v.id || idx + 1,
      title: v.title || `${v.width || '?'}x${v.height || '?'} (${v.codec || 'video'})`,
      lang: v.lang || '',
      codec: v.codec || '',
      selected: idx === 0,
      default: !!v.isDefault
    }))

    const audioTracks = (Array.isArray(data.audio) ? data.audio : []).map((a, idx) => ({
      id: a.id || idx + 1,
      audioIndex: Number.isInteger(a.audioIndex) ? a.audioIndex : idx,
      title: a.title || (a.lang ? a.lang.toUpperCase() : `Audio ${idx + 1}`),
      label: a.title || '',
      lang: a.lang || '',
      language: a.lang || '',
      codec: a.codec || '',
      channels: a.channels || 2,
      selected: (Number.isInteger(a.audioIndex) ? a.audioIndex : idx) === this.#activeAudioIndex,
      default: !!a.isDefault
    }))

    const embeddedSubs = (Array.isArray(data.subtitles) ? data.subtitles : [])
      .filter((s) => s && s.isText !== false)
      .map((s, idx) => ({
        id: idx + 1,
        subIndex: Number.isInteger(s.subIndex) ? s.subIndex : idx,
        title: s.title || (s.lang ? s.lang.toUpperCase() : `Subtitle ${idx + 1}`),
        name: s.title || '',
        lang: s.lang || '',
        language: s.lang || '',
        codec: s.codec || 'ass',
        external: false,
        isExternal: false,
        selected: false,
        default: !!s.isDefault,
        isDefault: !!s.isDefault,
        forced: !!s.isForced,
        isForced: !!s.isForced,
        url: `${remoteInfo.baseUrl}/remote/v1/stream/${encodeURIComponent(remoteInfo.episodeId)}/embedded-sub/${Number(s.subIndex)}${tokParam}`
      }))

    // Preserve any external/sidecar tracks already registered via `addExternalSubtitle`,
    // remapping `#subContentCache` and `_secondarySubId` so embedded tracks never collide with old IDs.
    const existingExternal = this._tracks.sub.filter((t) => t.external)
    let nextId = embeddedSubs.length + 1
    const extIdMap = new Map()
    const reindexedExternal = existingExternal.map((t) => {
      const oldId = Number(t.id)
      const newId = nextId++
      if (Number.isFinite(oldId)) extIdMap.set(oldId, newId)
      return { ...t, id: newId }
    })
    if (extIdMap.size > 0) {
      const remappedCache = new Map()
      for (const [oldId, newId] of extIdMap.entries()) {
        if (this.#subContentCache.has(oldId)) {
          remappedCache.set(newId, this.#subContentCache.get(oldId))
        }
      }
      for (const oldId of extIdMap.keys()) {
        this.#subContentCache.delete(oldId)
      }
      for (const [newId, text] of remappedCache.entries()) {
        this.#subContentCache.set(newId, text)
      }
      const prevSec = Number(this._secondarySubId)
      if (this._secondarySubId != null && extIdMap.has(prevSec)) {
        this._secondarySubId = extIdMap.get(prevSec)
      }
    }

    this._tracks = {
      video: videoTracks,
      audio: audioTracks,
      sub: [...embeddedSubs, ...reindexedExternal]
    }
    this._emit('trackschange', extIdMap.size > 0 ? { ...this._tracks, subIdRemap: extIdMap } : this._tracks)

    if (Array.isArray(data.chapters) && data.chapters.length) {
      this._chapters = data.chapters
      this._emit('chapterschange', this._chapters)
    }
  }

  async load (source) {
    if (!source || (!source.url && !source.localPath)) return this.stop()
    const gen = ++this.#loadGen
    this.#endSubtitleAsks()
    this.#destroyHls()
    await this.#destroySubtitles()
    if (gen !== this.#loadGen || this._destroyed) return
    this._resetMediaState()
    this.#subContentCache.clear()
    this.#fontUrls = []
    this.#probedDuration = 0
    this.#didTranscodeFallback = false
    this.#hasEmittedMetadataForLoad = false
    this.#hlsDisabledForSource = false
    this.#hlsSessionRetried = false
    this.#activeNativeSub = null
    this.#seeking = false
    this.#source = source
    this.#remoteInfo = parseRemoteStreamUrl(source.url, source.headers)
    this.#activeQuality = this.#remoteInfo?.quality || 'original'
    this.#activeAudioIndex = this.#remoteInfo?.audioTrack || 0
    const requestedStart = source.explicitStartTime
      ? Math.max(0, Math.floor(Number(source.startTime) || 0))
      : Math.max(this.#remoteInfo?.startSec || 0, Math.floor(Number(source.startTime) || 0))
    this.#transcodeStartSec = this._isTranscodeStream ? requestedStart : 0
    this.#pendingStartTime = Number(source.startTime) > 0 ? Number(source.startTime) : 0

    const mp4OrDirectUrl = ensureHtml5StreamUrl(
      source.url || source.localPath,
      source.headers,
      this._isTranscodeStream
        ? { quality: this.#activeQuality, format: 'mp4', startSec: this.#transcodeStartSec, audioTrack: this.#activeAudioIndex }
        : {}
    )
    const wantHls = Boolean(this._isTranscodeStream && this.#remoteInfo)
    const primaryUrl = wantHls
      ? ensureHtml5HlsUrl(source.url, source.headers, {
          quality: this.#activeQuality,
          startSec: this.#transcodeStartSec,
          audioTrack: this.#activeAudioIndex
        })
      : mp4OrDirectUrl
    this._buffering = true
    this._emit('buffering', { buffering: true })

    if (this.#remoteInfo) {
      this.#probeRemoteMedia(gen, this.#remoteInfo).catch(() => {})
    }

    if (this.#videoEl) {
      const desiredRate = this._playbackRate || 1
      this.#videoEl.defaultPlaybackRate = desiredRate
      this.#videoEl.playbackRate = desiredRate
      this.#videoEl.volume = Math.max(0, Math.min(1, (this._volume || 100) / 100))
      this.#videoEl.muted = !!this._muted
      await this.#attachSourceToVideo(primaryUrl || mp4OrDirectUrl, {
        useHls: Boolean(wantHls && primaryUrl),
        fallbackUrl: mp4OrDirectUrl,
        gen
      })
    }
  }

  async stop () {
    const gen = ++this.#loadGen
    this.#endSubtitleAsks()
    // Tear down any active remote HLS session BEFORE clearing `#remoteInfo` so the PC stops FFmpeg immediately.
    this.#destroyHls()
    this.#source = null
    this.#remoteInfo = null
    this.#fontUrls = []
    this.#subContentCache.clear()
    this.#transcodeStartSec = 0
    this.#probedDuration = 0
    this.#hasEmittedMetadataForLoad = false
    this.#hlsDisabledForSource = false
    this.#hlsSessionRetried = false
    this.#activeNativeSub = null
    await this.#destroySubtitles()
    if (gen !== this.#loadGen) return
    if (this.#videoEl) {
      try {
        this.#videoEl.pause()
        this.#videoEl.removeAttribute('src')
        this.#videoEl.load()
      } catch {}
    }
    this._resetMediaState()
  }

  async play () {
    if (!this.#videoEl) return
    if (this._ended) {
      this._ended = false
      await this.seek(0, 'exact')
    }
    // Noted at once: what the video says of it is lost when its source is changed meanwhile.
    this._setTimeBase(this.currentTime)
    this._paused = false
    await this.#videoEl.play().catch((err) => {
      if (err?.name === 'AbortError') return
      if (err?.name === 'NotAllowedError') this._paused = true
      throw err
    })
  }

  async pause () {
    if (!this.#videoEl) return
    // A video whose source is being changed stands still already and says nothing of a pause.
    const isSilent = this.#videoEl.paused === true && !this._paused
    this._setTimeBase(this.currentTime)
    this._paused = true
    this.#videoEl.pause()
    if (isSilent) this._emit('pause')
  }

  async seek (seconds) {
    if (!this.#videoEl) return
    const target = Math.max(0, Number(seconds) || 0)
    const clamped = this._duration > 0 ? Math.min(this._duration, target) : target
    this.#seeking = true
    if (!(this._duration > 0) || clamped < this._duration - 0.25) this._ended = false
    this._setTimeBase(clamped)

    if (this._isTranscodeStream && this.#remoteInfo) {
      // On active HLS sessions, seek instantly inside already-transcoded segments without restarting FFmpeg!
      const hlsDur = Number(this.#videoEl.duration)
      if (
        this.#usingHls &&
        Number.isFinite(hlsDur) &&
        hlsDur > 1 &&
        clamped >= this.#transcodeStartSec &&
        clamped <= this.#transcodeStartSec + hlsDur - 0.5
      ) {
        this.#videoEl.currentTime = Math.max(0, clamped - this.#transcodeStartSec)
        return
      }
      await this.#reloadRemoteStream({
        quality: this.#activeQuality,
        format: 'hls',
        startSec: Math.floor(clamped),
        audioTrack: this.#activeAudioIndex
      })
      this.#seeking = false
      this._emit('seeked', { currentTime: clamped })
      return
    }

    this.#videoEl.currentTime = clamped
  }

  async setRate (rate) {
    const val = Math.max(0.25, Math.min(4, Number(rate) || 1))
    this._playbackRate = val
    if (this.#videoEl) {
      this.#videoEl.defaultPlaybackRate = val
      this.#videoEl.playbackRate = val
    }
    this._emit('ratechange', { rate: val })
  }

  async setVolume (percent0To300) {
    const val = Math.max(0, Math.min(300, Number(percent0To300) || 0))
    this._volume = val
    if (this.#videoEl) this.#videoEl.volume = Math.min(1, val / 100)
  }

  async setMute (muted) {
    const flag = !!muted
    this._muted = flag
    if (this.#videoEl) this.#videoEl.muted = flag
  }

  async selectAudioTrack (id) {
    if (id == null || id === 'no') return
    const numId = Number(id)
    const target = this._tracks.audio.find((t) => Number(t.id) === numId)
    if (!target) return
    const nextIdx = Number.isInteger(target.audioIndex) ? target.audioIndex : Math.max(0, numId - 1)
    this._tracks = {
      ...this._tracks,
      audio: this._tracks.audio.map((t) => ({ ...t, selected: Number(t.id) === numId }))
    }
    this._emit('trackschange', this._tracks)

    // Native HTML5 audioTracks (supported on LG webOS for direct-play streams).
    if (!this._isTranscodeStream && this.#videoEl?.audioTracks && this.#videoEl.audioTracks.length > nextIdx) {
      for (let i = 0; i < this.#videoEl.audioTracks.length; i++) {
        this.#videoEl.audioTracks[i].enabled = (i === nextIdx)
      }
      this.#activeAudioIndex = nextIdx
      return
    }

    // Server-side audio track selection via Shiro PC HLS (or fMP4) transcode.
    if (this.#remoteInfo) {
      const resumeAt = Math.max(0, Math.floor(this.currentTime))
      const quality = this._isTranscodeStream ? this.#activeQuality : 'tv-compat'
      await this.#reloadRemoteStream({ quality, format: 'hls', startSec: resumeAt, audioTrack: nextIdx })
    }
  }

  /** What was asked before is wanted no more: its notice goes, and the PC hears that nobody waits. @param {'first' | 'second'} place */
  #newSubtitleAsk (place) {
    this.#subtitleAsks[place].abort()
    this.#subtitleAsks[place] = new AbortController()
    toast.dismiss(`${SUBTITLE_TOAST}-${place}`)
  }

  #endSubtitleAsks () {
    this.#newSubtitleAsk('first')
    this.#newSubtitleAsk('second')
  }

  /** The text of a chosen subtitle. The viewer is told when it takes long, and when it cannot be shown. */
  async #chosenSubtitleText (track, place, isWanted) {
    const id = `${SUBTITLE_TOAST}-${place}`
    const slow = setTimeout(() => {
      if (isWanted()) toast.info('Getting the subtitles ready', { id, description: 'With a large video this can take a minute or two.', duration: Infinity })
    }, SUBTITLE_SLOW_MS)
    const text = await this.#fetchSubtitleText(track, this.#subtitleAsks[place].signal).catch(() => null)
    clearTimeout(slow)
    if (!isWanted()) return null
    if (text?.trim()) toast.dismiss(id)
    else toast.error('These subtitles cannot be shown', { id, description: 'They could not be loaded. Choose them again to try once more, or choose others.', duration: 10_000 })
    return text
  }

  async #fetchSubtitleText (track, signal, loadGen = this.#loadGen) {
    if (track.content != null) return String(track.content)
    if (this.#subContentCache.has(track.id)) return this.#subContentCache.get(track.id)
    if (!track.url || !this.#fetchFn) return null
    const fetchOpts = { signal, ...(track.headers && typeof track.headers === 'object' ? { headers: track.headers } : {}) }
    const res = await this.#fetchFn(track.url, fetchOpts).catch(() => null)
    if (!res || !res.ok) return null
    const text = typeof res.arrayBuffer === 'function' ? decodeSubtitleBytes(await res.arrayBuffer()) : await res.text()
    if (loadGen === this.#loadGen && !this._destroyed) {
      const currentTrack = this._tracks.sub.find((t) => t.url && t.url === track.url)
      this.#subContentCache.set(currentTrack ? currentTrack.id : track.id, text)
    }
    return text
  }

  async #renderSubtitleWithJassub (assContent, expectedLoadGen = this.#loadGen, expectedSelectGen = this.#subSelectGen) {
    if (!this.#videoEl || this._destroyed) return false
    const chromeMatch = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? /Chrome\/(\d+)/i.exec(navigator.userAgent)
      : null
    const chromeMajor = chromeMatch ? Number(chromeMatch[1]) : 999
    // JASSUB's worker uses module Workers & ES2020 (Chrome 80+); Chrome 80-93 (webOS 22) uses Canvas2DRenderer
    // via `jassubChrome87Shim.js`, while legacy webOS 6.0 (Chrome 79) uses styled WebVTT `<track>`.
    const canOffscreen = chromeMajor >= 80 &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.transferControlToOffscreen === 'function' &&
      typeof Worker === 'function'
    if (!canOffscreen && !this.#jassubFactory) return false

    if (this.#jassub) {
      try {
        const existing = this.#jassub
        await existing.ready
        if (this._destroyed || expectedLoadGen !== this.#loadGen || expectedSelectGen !== this.#subSelectGen || this.#jassub !== existing) {
          return false
        }
        await existing.renderer.setTrack(assContent)
        if (this._destroyed || expectedLoadGen !== this.#loadGen || expectedSelectGen !== this.#subSelectGen) return false
        this.#syncJassubOffset()
        return true
      } catch {
        if (expectedLoadGen === this.#loadGen && expectedSelectGen === this.#subSelectGen) {
          await this.#destroySubtitles()
        }
      }
    }

    const assets = resolveJassubAssetUrls(this.#jassubBaseUrl)
    const opts = {
      video: this.#videoEl,
      subContent: assContent,
      timeOffset: (this._isTranscodeStream ? this.#transcodeStartSec : 0) - this.#subDelay,
      workerUrl: assets.workerUrl,
      wasmUrl: assets.wasmUrl,
      modernWasmUrl: assets.modernWasmUrl,
      wasmWorkerUrl: assets.wasmWorkerUrl,
      modernWasmWorkerUrl: assets.modernWasmWorkerUrl,
      fonts: this.#fontUrls.slice(0, 24),
      availableFonts: { 'liberation sans': assets.defaultFontUrl },
      defaultFont: 'liberation sans',
      queryFonts: SUPPORTS.isWebOS || SUPPORTS.isTV ? false : 'local',
      libassMemoryLimit: SUPPORTS.isWebOS || SUPPORTS.isTV ? 32 : 128,
      libassGlyphLimit: SUPPORTS.isWebOS || SUPPORTS.isTV ? 1000 : 3000,
      maxRenderHeight: SUPPORTS.isWebOS || SUPPORTS.isTV ? 1080 : 2160
    }

    let inst = null
    try {
      if (this.#jassubFactory) {
        inst = await this.#jassubFactory(opts)
      } else if (typeof globalThis.__SHIRO_LOAD_JASSUB__ === 'function') {
        const mod = await globalThis.__SHIRO_LOAD_JASSUB__()
        const JASSUB = mod?.default || mod
        inst = new JASSUB(opts)
      } else {
        return false
      }
      await Promise.race([
        inst.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('JASSUB ready timeout')), 8000))
      ])
      if (this._destroyed || expectedLoadGen !== this.#loadGen || expectedSelectGen !== this.#subSelectGen) {
        try { await inst?.destroy?.() } catch {}
        return false
      }
      if (this.#jassub && this.#jassub !== inst) {
        try { await this.#jassub.destroy?.() } catch {}
      }
      this.#jassub = inst
      this.#activeNativeSub = null
      this.#syncJassubOffset()
      this.#applyPrimarySubtitleStyle()
      return true
    } catch {
      try { await inst?.destroy?.() } catch {}
      return false
    }
  }

  #renderSubtitleWithNativeTrack (rawText, title = 'Subtitles') {
    if (!this.#videoEl || typeof document === 'undefined' || typeof Blob === 'undefined') return
    this.#activeNativeSub = { rawText, title }
    if (this.#trackEl) {
      try { this.#trackEl.remove() } catch {}
      this.#trackEl = null
    }
    if (this.#trackBlobUrl) {
      try { URL.revokeObjectURL(this.#trackBlobUrl) } catch {}
      this.#trackBlobUrl = ''
    }
    const vtt = convertSubToWebVtt(rawText, this.#currentSubtitleOffset(), { pos: this._subPos })
    const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const track = document.createElement('track')
    track.kind = 'subtitles'
    track.label = title
    track.src = url
    track.default = true
    this.#videoEl.appendChild(track)
    this.#trackEl = track
    this.#trackBlobUrl = url
    if (track.track) track.track.mode = 'showing'
  }

  #subSelectGen = 0

  async selectSubtitleTrack (idOrNo) {
    const loadGen = this.#loadGen
    const selectGen = ++this.#subSelectGen
    this.#newSubtitleAsk('first')
    const off = idOrNo === 'no' || idOrNo === -1 || idOrNo == null
    if (off) {
      this._tracks = {
        ...this._tracks,
        sub: this._tracks.sub.map((t) => ({ ...t, selected: false }))
      }
      this._emit('trackschange', this._tracks)
      this.#activeNativeSub = null
      this.#activePrimaryRaw = null
      this.#primaryCues = []
      if (this.#jassub) {
        try {
          await this.#jassub.ready
          if (loadGen !== this.#loadGen || selectGen !== this.#subSelectGen || this._destroyed) return
          await this.#jassub.renderer.freeTrack()
        } catch {}
      }
      if (this.#trackEl) {
        try {
          if (this.#trackEl.track) this.#trackEl.track.mode = 'disabled'
          this.#trackEl.remove()
        } catch {}
        this.#trackEl = null
      }
      if (this.#trackBlobUrl) {
        try { URL.revokeObjectURL(this.#trackBlobUrl) } catch {}
        this.#trackBlobUrl = ''
      }
      return
    }

    const numId = Number(idOrNo)
    const track = this._tracks.sub.find((t) => Number(t.id) === numId)
    if (!track) return
    this._tracks = {
      ...this._tracks,
      sub: this._tracks.sub.map((t) => ({ ...t, selected: Number(t.id) === numId }))
    }
    this._emit('trackschange', this._tracks)

    const rawText = await this.#chosenSubtitleText(track, 'first', () => loadGen === this.#loadGen && selectGen === this.#subSelectGen && !this._destroyed)
    if (!rawText || loadGen !== this.#loadGen || selectGen !== this.#subSelectGen || this._destroyed) return
    this.#activePrimaryRaw = { rawText, title: track.title || 'Subtitles' }
    this.#primaryCues = parseSubtitleCues(rawText)
    const assText = convertPlainSubToAss(rawText, {
      font: this.#subFont || undefined,
      scale: this._subScale,
      bgOpacity: this.#subBgOpacity,
      assOverride: this.#subAssOverride
    })
    const ok = await this.#renderSubtitleWithJassub(assText, loadGen, selectGen)
    if (loadGen !== this.#loadGen || selectGen !== this.#subSelectGen || this._destroyed) return
    if (!ok) {
      this.#renderSubtitleWithNativeTrack(rawText, track.title || 'Subtitles')
    }
    this.#applyPrimarySubtitleStyle()
  }

  async addExternalSubtitle (source, select = true) {
    if (!source || (!source.content && !source.url)) return null
    const nextId = this._tracks.sub.reduce((max, t) => Math.max(max, Number(t.id) || 0), 0) + 1
    const added = {
      id: nextId,
      title: guessTrackName(source.name, `Subtitle ${nextId}`),
      name: guessTrackName(source.name, `Subtitle ${nextId}`),
      lang: source.lang || '',
      language: source.lang || '',
      codec: /\.ass$/i.test(String(source.name || '')) ? 'ass' : 'srt',
      external: true,
      isExternal: true,
      selected: false,
      default: false,
      isDefault: false,
      forced: false,
      isForced: false,
      url: source.url || '',
      headers: source.headers || null,
      content: source.content != null ? String(source.content) : null
    }
    this._tracks = {
      ...this._tracks,
      sub: [...this._tracks.sub, added]
    }
    this._emit('trackschange', this._tracks)
    if (select) {
      await this.selectSubtitleTrack(added.id)
    }
    return added
  }

  #ensureSecondaryOverlay () {
    if (this.#secondarySubEl || !this.#stageEl || typeof document === 'undefined') return this.#secondarySubEl
    const el = document.createElement('div')
    el.className = 'shiro-html5-secondary-sub'
    el.style.position = 'absolute'
    el.style.left = '6%'
    el.style.right = '6%'
    el.style.top = `${Math.max(2, Math.min(88, this.#secondarySubPos))}%`
    el.style.zIndex = '4'
    el.style.pointerEvents = 'none'
    el.style.textAlign = 'center'
    el.style.whiteSpace = 'pre-line'
    el.style.color = '#ffffff'
    el.style.fontFamily = 'Liberation Sans, Arial, sans-serif'
    if (typeof el.style.setProperty === 'function') el.style.setProperty('font-weight', '600', 'important')
    else el.style.fontWeight = '600'
    el.style.lineHeight = '1.3'
    el.style.fontSize = `${Math.round(34 * this.#secondarySubScale)}px`
    el.style.textShadow = '0 2px 4px rgba(0,0,0,0.95), 0 0 2px rgba(0,0,0,0.95)'
    el.style.display = 'none'
    this.#stageEl.appendChild(el)
    this.#secondarySubEl = el
    return el
  }

  #applySecondaryOverlayStyle () {
    if (!this.#secondarySubEl) return
    const pos = Math.max(2, Math.min(88, Number(this.#secondarySubPos) || 5))
    const scale = Math.max(0.5, Math.min(2.2, Number(this.#secondarySubScale) || 0.85))
    this.#secondarySubEl.style.top = `${pos}%`
    this.#secondarySubEl.style.fontSize = `${Math.round(34 * scale)}px`
  }

  #updateSecondaryOverlay (timeSec) {
    if (!this.#secondarySubEl) return
    if (!this.#secondaryCues.length || this._secondarySubId === 'no') {
      if (this.#lastSecondaryText) {
        this.#lastSecondaryText = ''
        this.#secondarySubEl.textContent = ''
        this.#secondarySubEl.style.display = 'none'
      }
      return
    }
    const t = (Number(timeSec) || 0) - this.#secondarySubDelay
    const lines = []
    for (const cue of this.#secondaryCues) {
      if (cue.start > t) break
      if (cue.end >= t) lines.push(cue.text)
    }
    const next = lines.join('\n')
    if (next === this.#lastSecondaryText) return
    this.#lastSecondaryText = next
    this.#secondarySubEl.textContent = next
    this.#secondarySubEl.style.display = next ? 'block' : 'none'
  }

  #secondarySubSelectGen = 0

  async selectSecondarySubtitleTrack (idOrNo) {
    const loadGen = this.#loadGen
    const secGen = ++this.#secondarySubSelectGen
    this.#newSubtitleAsk('second')
    const off = idOrNo === 'no' || idOrNo === -1 || idOrNo == null
    if (off) {
      this._secondarySubId = 'no'
      this.#secondaryCues = []
      this.#updateSecondaryOverlay(this.currentTime)
      return
    }
    const numId = Number(idOrNo)
    const track = this._tracks.sub.find((t) => Number(t.id) === numId)
    if (!track) return
    this._secondarySubId = numId
    const rawText = await this.#chosenSubtitleText(track, 'second', () => loadGen === this.#loadGen && secGen === this.#secondarySubSelectGen && !this._destroyed)
    if (loadGen !== this.#loadGen || secGen !== this.#secondarySubSelectGen || this._destroyed) return
    if (!rawText) {
      this.#secondaryCues = []
      this.#updateSecondaryOverlay(this.currentTime)
      return
    }
    this.#ensureSecondaryOverlay()
    this.#applySecondaryOverlayStyle()
    this.#secondaryCues = parseSubtitleCues(rawText)
    this.#updateSecondaryOverlay(this.currentTime)
  }

  async setSecondarySubStyle (opts = {}) {
    if (opts?.pos !== undefined && Number.isFinite(Number(opts.pos))) {
      this.#secondarySubPos = Math.max(0, Math.min(95, Math.round(Number(opts.pos))))
    }
    if (opts?.scale !== undefined && Number.isFinite(Number(opts.scale))) {
      this.#secondarySubScale = Math.max(0.4, Math.min(2.5, Number(opts.scale)))
    }
    this.#applySecondaryOverlayStyle()
  }

  async getSubtitleText () {
    let primary = ''
    if (this.#primaryCues.length && this.activeSubId !== 'no') {
      const t = (Number(this.currentTime) || 0) - this.#subDelay
      const lines = []
      for (const cue of this.#primaryCues) {
        if (cue.start > t) break
        if (cue.end >= t) lines.push(cue.text)
      }
      primary = lines.join('\n')
    }
    return {
      primary,
      secondary: this.#lastSecondaryText || ''
    }
  }

  async setSubtitleDelay (seconds) {
    this.#subDelay = Number(seconds) || 0
    this.#syncJassubOffset()
  }

  async setSecondarySubtitleDelay (seconds) {
    this.#secondarySubDelay = Number(seconds) || 0
    this.#updateSecondaryOverlay(this.currentTime)
  }

  async setSubtitleStyle (opts = {}) {
    let needsTrackRefresh = false
    let needsNativePosRefresh = false
    if (opts.scale !== undefined && Number.isFinite(Number(opts.scale))) {
      const nextScale = Math.max(0.2, Math.min(3, Number(opts.scale)))
      if (Math.abs(nextScale - this._subScale) >= 0.001) {
        this._subScale = nextScale
        needsTrackRefresh = true
      }
    }
    if (opts.pos !== undefined && Number.isFinite(Number(opts.pos))) {
      const nextPos = Math.max(0, Math.min(150, Math.round(Number(opts.pos))))
      if (nextPos !== this._subPos) {
        this._subPos = nextPos
        needsNativePosRefresh = true
      }
    }
    if (opts.bgOpacity !== undefined && Number.isFinite(Number(opts.bgOpacity))) {
      const nextBg = Math.max(0, Math.min(1, Number(opts.bgOpacity)))
      if (Math.abs(nextBg - this.#subBgOpacity) >= 0.001) {
        this.#subBgOpacity = nextBg
        needsTrackRefresh = true
      }
    }
    if (typeof opts.assOverride === 'string') {
      const nextOverride = opts.assOverride.trim().toLowerCase() || 'no'
      if (nextOverride !== this.#subAssOverride) {
        this.#subAssOverride = nextOverride
        needsTrackRefresh = true
      }
    }
    if (typeof opts.font === 'string' && opts.font.trim() !== this.#subFont) {
      this.#subFont = opts.font.trim()
      needsTrackRefresh = true
    }
    this.#applyPrimarySubtitleStyle()
    if (this.#activePrimaryRaw && this.activeSubId !== 'no') {
      if (needsTrackRefresh) {
        const loadGen = this.#loadGen
        const selectGen = this.#subSelectGen
        const { rawText, title } = this.#activePrimaryRaw
        const assText = convertPlainSubToAss(rawText, {
          font: this.#subFont || undefined,
          scale: this._subScale,
          bgOpacity: this.#subBgOpacity,
          assOverride: this.#subAssOverride
        })
        const ok = await this.#renderSubtitleWithJassub(assText, loadGen, selectGen)
        if (loadGen !== this.#loadGen || selectGen !== this.#subSelectGen || this._destroyed) return
        if (!ok) this.#renderSubtitleWithNativeTrack(rawText, title)
      } else if (needsNativePosRefresh && this.#activeNativeSub && this.#trackEl) {
        this.#renderSubtitleWithNativeTrack(this.#activeNativeSub.rawText, this.#activeNativeSub.title)
      }
    }
  }

  async setVideoFit (fit) {
    return this.setVideoAspect(fit === 'cover' ? 'fill' : 'auto')
  }

  async setVideoAspect (aspect = 'auto') {
    const mapped = aspect === 'fit' ? 'auto' : aspect
    const clean = ['auto', '16:9', '4:3', 'fill'].includes(mapped) ? mapped : 'auto'
    this._videoAspect = clean
    if (!this.#videoEl) return
    if (clean === 'fill') {
      this.#videoEl.style.objectFit = 'cover'
      this.#videoEl.style.aspectRatio = ''
    } else if (clean === 'auto') {
      this.#videoEl.style.objectFit = 'contain'
      this.#videoEl.style.aspectRatio = ''
    } else {
      this.#videoEl.style.objectFit = 'fill'
      this.#videoEl.style.aspectRatio = clean === '16:9' ? '16 / 9' : '4 / 3'
    }
    try { this.#jassub?.resize?.(true) } catch {}
  }

  async frameStep (dir = 1) {
    if (!this.#videoEl) return
    this.#videoEl.pause()
    const step = (dir < 0 ? -1 : 1) * (1 / 24)
    await this.seekRelative(step, 'exact')
  }

  async setAbLoop (action = 'cycle') {
    if (action === 'clear') {
      this._abLoop = { a: null, b: null }
      return this._abLoop
    }
    const now = Number(this.currentTime) || 0
    if (action === 'set-a' || (action === 'cycle' && this._abLoop.a == null)) {
      this._abLoop = { a: now, b: null }
    } else if (action === 'set-b' || (action === 'cycle' && this._abLoop.b == null)) {
      const a = this._abLoop.a ?? 0
      this._abLoop = { a, b: Math.max(now, a + 0.25) }
    } else {
      this._abLoop = { a: null, b: null }
    }
    return this._abLoop
  }

  async screenshot (opts = { includeSubs: true }) {
    if (!this.#videoEl || typeof document === 'undefined' || !this._videoWidth || !this._videoHeight) return null
    const canvas = document.createElement('canvas')
    canvas.width = this._videoWidth
    canvas.height = this._videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    try {
      ctx.drawImage(this.#videoEl, 0, 0, canvas.width, canvas.height)
      if (opts?.includeSubs !== false && this.#jassub?._canvas) {
        ctx.drawImage(this.#jassub._canvas, 0, 0, canvas.width, canvas.height)
      }
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) return null
      return new Uint8Array(await blob.arrayBuffer())
    } catch {
      return null
    }
  }

  async getStats () {
    const q = this.#videoEl?.getVideoPlaybackQuality?.() || {}
    let bufferSec = 0
    try {
      const b = this.#videoEl?.buffered
      const t = Number(this.#videoEl?.currentTime) || 0
      if (b && b.length) {
        for (let i = 0; i < b.length; i++) {
          if (b.start(i) <= t + 0.5 && b.end(i) >= t) {
            bufferSec = Math.max(0, b.end(i) - t)
            break
          }
        }
      }
    } catch {}
    return {
      fps: 0,
      presented: Number(q.totalVideoFrames) || 0,
      dropped: Number(q.droppedVideoFrames) || 0,
      processingMs: 0,
      viewportWidth: this._container?.clientWidth || 0,
      viewportHeight: this._container?.clientHeight || 0,
      videoWidth: this._videoWidth,
      videoHeight: this._videoHeight,
      bufferSec,
      speed: this._playbackRate,
      hwdec: SUPPORTS.isWebOS ? 'webos-hw' : 'browser',
      videoCodec: this.#usingHls ? 'h264 (HLS)' : (this._isTranscodeStream ? 'h264 (fMP4)' : ''),
      audioCodec: this._isTranscodeStream ? 'aac' : '',
      pixelFormat: 'yuv420p',
      hdr: false
    }
  }

  async unmount () {
    this.#destroyHls()
    await this.#destroySubtitles()
    for (const [el, ev, fn] of this.#boundHandlers) {
      try { el.removeEventListener(ev, fn) } catch {}
    }
    this.#boundHandlers = []
    if (this.#secondarySubEl) {
      try { this.#secondarySubEl.remove() } catch {}
      this.#secondarySubEl = null
    }
    if (this.#stageEl) {
      try { this.#stageEl.remove() } catch {}
      this.#stageEl = null
    }
    this.#videoEl = null
    this._container = null
  }

  async destroy () {
    await this.stop().catch(() => {})
    await this.unmount()
    await super.destroy()
  }
}
