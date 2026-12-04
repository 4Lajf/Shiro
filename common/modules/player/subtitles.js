import JASSUB from 'jassub'
import { toTS, subRx, videoRx } from '@/modules/util.js'
import { settings } from '@/modules/settings.js'
import clipboard from '@/modules/lib/clipboard.js'
import { TORRENT } from '@/modules/bridge.js'
import { fallbackFonts } from '@/modules/subtitleFonts.js'

const defaultHeader = `[Script Info]
Title: English (US)
ScriptType: v4.00+
WrapStyle: 0
PlayResX: 1280
PlayResY: 720
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default, ${settings.value.font?.name.toLowerCase() || 'Roboto Medium'},52,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2.6,0,2,20,20,46,1
[Events]

`
const cueEntities = { amp: '&', lt: '<', gt: '>', nbsp: '\\h' }

const isAssType = type => type === 'ass' || type === 'ssa'

function getStyleIndexes (header) {
  const styles = new Map([['Default', 0]])
  let inStyles = false
  let nameColumn = 0
  let index = 1
  for (const line of header.split(/[\r\n]+/)) {
    const value = line.trimStart()
    if (value.startsWith('[')) inStyles = /^\[V4\+? Styles]/i.test(value)
    if (!inStyles) continue
    if (value.startsWith('Format:')) {
      nameColumn = value.slice(7).split(',').findIndex(field => field.trim().toLowerCase() === 'name')
    } else if (value.startsWith('Style:')) {
      const name = value.slice(6).split(',')[nameColumn]?.trimStart().replace(/^\*+/, '') || 'Default'
      styles.set(name, index++)
    }
  }
  return styles
}

function formatCueText (text) {
  return text.replace(/<(\/?)([^\s>][^>]*)>/g, (_tag, closing, name) =>
    /^[bius]$/i.test(name) ? '{\\' + name.toLowerCase() + (closing ? '0' : '1') + '}' : ''
  ).replace(/&(amp|lt|gt|nbsp);/g, (_entity, name) => cueEntities[name]).replace(/\r?\n/g, '\\N')
}

function hashSubtitleText (str) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

export default class Subtitles {
  /**
   * Initializes subtitle delivery and loads tracks after playback is selected.
   * @param {HTMLVideoElement} video Video element used for subtitle rendering.
   * @param {object[]} files Available torrent files.
   * @param {object|null} selected Selected video file.
   * @param {(tracksChanged?: boolean) => void} onHeader Refreshes subtitle choices when headers arrive.
   */
  constructor (video, files, selected, onHeader) {
    this.video = video
    this.selected = selected || null
    this.files = files || []
    this.headers = []
    this.embeddedTracks = new Map()
    /** @type {{subtitle: any, trackNumber: number}[]} */
    this.pendingSubtitles = []
    /** @type {boolean} */
    this.tracksReady = false
    // (Shiru: as full addresses beside the app's page. '/Roboto.ttf' is the drive's root for an app opened from a file, and the
    // renderer's worker asked for file:///D:/Roboto.ttf at every playback: subtitleFonts.js.)
    this.fonts = Object.values(fallbackFonts())
    this.dropAllBlur = !!settings.value.disableSubtitleBlur
    this.renderer = null
    this._renderQueue = Promise.resolve()
    this.parsed = false
    this.stream = null
    this.parser = null
    this.current = 0
    this.onHeader = onHeader
    this.videoFiles = files.filter(file => videoRx.test(file.name))
    this.subtitleFiles = []
    this.timeout = null

    /** Registers a remotely exposed font file.
     * @param {{url: string}} detail Font attachment URL.
     * @returns {void}
     */
    this.handleFile = detail => {
      if (!this.selected || !detail?.url) return
      this.fonts.push(detail.url)
      this._runOnRenderer(target => target.addFonts ? target.addFonts([detail.url]) : target.addFont?.(detail.url))
    }

    /** Buffers or renders a subtitle packet for its track.
     * @param {{subtitle: any, trackNumber: number}} packet Subtitle packet and track identifier.
     * @returns {void}
     */
    this.handleSubtitle = ({ subtitle, trackNumber }) => {
      if (!this.selected) return
      const track = this.embeddedTracks.get(trackNumber)
      if (!track) {
        if (!this.tracksReady) this.pendingSubtitles.push({ subtitle, trackNumber })
        return
      }
      const text = String(subtitle.text ?? '')
      const key = `${subtitle.time}|${subtitle.duration}|${subtitle.readOrder ?? ''}|${subtitle.layer ?? ''}|${subtitle.style ?? ''}|${subtitle.name ?? ''}|${subtitle.effect ?? ''}|${subtitle.marginL ?? ''}|${subtitle.marginR ?? ''}|${subtitle.marginV ?? ''}|${text.length}|${hashSubtitleText(text)}`
      if (track.seen.has(key)) return
      const event = this.constructSub(subtitle, track)
      track.seen.add(key)
      track.events.push(event)
      if (this.current === track.number) this._runOnRenderer(target => target.createEvent?.(event))
    }

    /** Initializes track headers, drains queued packets, and selects a subtitle language.
     * @param {any[]} detail Parsed subtitle tracks.
     * @returns {void}
     */
    this.handleTracks = (detail) => {
      if (!this.selected) return
      for (const track of detail || []) {
        if (this.embeddedTracks.has(track.number)) continue
        const header = isAssType(track.type) ? track.header : defaultHeader
        if (!header?.trim()) continue
        // A sidecar can arrive before the MKV track numbers are known.
        const number = this.headers[track.number] ? this.headers.length : track.number
        const entry = { ...track, number, header, styles: getStyleIndexes(header), events: [], seen: new Set() }
        this.embeddedTracks.set(track.number, entry)
        this.headers[number] = entry
      }
      this.tracksReady = true
      for (const packet of this.pendingSubtitles.splice(0)) this.handleSubtitle(packet)
      if (this.headers.length) this.initSubtitleRenderer()
      this.onHeader(true)
      const tracks = this.headers.filter(Boolean)
      const language = settings.value.subtitleLanguage
      if (!this.current && tracks.length && language) {
        const wantedTrack = tracks.find(track => (track.language ?? 'eng') === language)
          || tracks.find(track => track.name?.toLowerCase().includes(language.toLowerCase()))
          || tracks.find(track => (track.language ?? 'eng') === 'eng')
          || tracks[0]
        this.selectCaptions(wantedTrack.number)
      }
    }

    this.handleClipboardText = ({ detail }) => {
      for (const { text, type } of detail) {
        if (text.startsWith('[Script Info]')) this.addSingleSubtitleFile(new File([text], 'Subtitle.ass', { type }))
      }
    }
    this.handleClipboardFiles = ({ detail }) => {
      for (const file of detail) {
        if (subRx.test(file.name)) this.addSingleSubtitleFile(file)
      }
    }
    this.handleSubtitleFile = (detail) => {
      if (!this.selected) return
      this.addSingleSubtitleFile(new File([detail.data], detail.name), true)
    }

    TORRENT.onTracks(this.handleTracks)
    TORRENT.onSubtitles(this.handleSubtitle, this.handleFile, this.handleSubtitleFile)
    clipboard.addEventListener('text', this.handleClipboardText)
    clipboard.addEventListener('files', this.handleClipboardFiles)
  }

  /**
   * Serializes mutations to the JASSUB v2 worker proxy after `ready`, bailing if destroyed/replaced.
   * @param {(target: any, instance: any) => any} fn
   */
  _runOnRenderer (fn) {
    const instance = this.renderer
    if (!instance) return
    this._renderQueue = this._renderQueue.then(async () => {
      if (this.renderer !== instance) return
      if (instance.ready) await instance.ready
      if (this.renderer !== instance) return
      const target = instance.renderer || instance
      await fn(target, instance)
    }).catch(error => console.warn('Subtitle renderer error:', error))
  }

  /**
   * Resizes/repaints the subtitle canvas safely after `ready`.
   * @param {boolean} [forceRepaint=false]
   * @param {number} [renderWidth=0]
   * @param {number} [renderHeight=0]
   */
  resize (forceRepaint = false, renderWidth = 0, renderHeight = 0) {
    this._runOnRenderer((_target, instance) => instance.resize?.(forceRepaint, renderWidth, renderHeight))
  }

  /**
   * Adds a local subtitle file, selects it when no track is active, and refreshes the UI.
   * @param {File} file Subtitle file to parse and register.
   * @param {boolean} [automatic=false] True for sidecar subtitles loaded automatically.
   * @returns {Promise<boolean>} True if parsed as a valid subtitle file.
   */
  async addSingleSubtitleFile (file, automatic = false) {
    if (!this.selected) return false
    const dot = file.name.lastIndexOf('.')
    const type = dot < 0 ? '' : file.name.slice(dot + 1).toLowerCase()
    let subtitles
    try {
      subtitles = Subtitles.convertSubText(await file.text(), type)
    } catch (error) {
      if (this.selected) console.warn('Failed to load subtitle file', error)
      return false
    }
    if (!this.selected || !subtitles?.length) {
      console.debug(`Failed to load the file ${file.name} as it is not a subtitle file.`)
      return false
    }

    // lets hope there's no more than 100 subtitle tracks in a file
    const index = Math.max(100, this.headers.length)
    // the name shown when the file name says nothing beyond the video's name: its place among the visible tracks
    const position = this.headers.filter(Boolean).length + 1
    this.subtitleFiles[index] = file
    const subname = dot < 0 ? file.name : file.name.slice(0, dot)
    // sub name could contain video name with or without extension, possibly followed by lang, or not.
    const name = subname.includes(this.selected.name)
      ? subname.replace(this.selected.name, '')
      : subname.replace(this.selected.name.slice(0, this.selected.name.lastIndexOf('.')), '')
    this.headers[index] = {
      header: typeof subtitles === 'string' ? subtitles : defaultHeader + subtitles.join('\n'),
      language: name.replace(/[,._-]/g, ' ').trim() || subname.trim() || 'Track ' + position,
      number: index,
      type
    }
    this.onHeader(true)
    if (!this.current && (!automatic || (this.tracksReady && settings.value.subtitleLanguage))) {
      this.selectCaptions(index)
    }
    return true
  }

  initSubtitleRenderer () {
    if (!this.renderer) {
      const lowMem = (typeof navigator !== 'undefined' && Number(navigator.deviceMemory) > 0 && Number(navigator.deviceMemory) <= 4)
      const options = {
        video: this.video,
        subContent: defaultHeader,
        fonts: [...this.fonts],
        // Keep libass WASM bitmap/glyph caches bounded (4x below 1 GiB / 80k) while giving heavy typesetting headroom.
        libassMemoryLimit: lowMem ? 128 : 256,
        libassGlyphLimit: lowMem ? 12000 : 30000,
        maxRenderHeight: parseInt(settings.value.subtitleRenderHeight) || 0,
        defaultFont: (settings.value.font?.name || 'roboto medium').toLowerCase(),
        availableFonts: fallbackFonts(), // (Shiru: as full addresses; the worker read './Roboto.ttf' against the drive's root)
        queryFonts: settings.value.missingFont ? 'local' : false
      }
      this.renderer = new JASSUB(options)
    }
  }

  static convertSubText (text, type) {
    if (isAssType(type)) return text.trim() ? text : undefined

    const normalized = text.replace(/\r\n?/g, '\n')
    const srtRx = /^((?:\d+:)?\d{2}:\d{2}[.,]\d{2,3})[ \t]*-->[ \t]*((?:\d+:)?\d{2}:\d{2}[.,]\d{2,3})[^\n]*\n([\s\S]*)$/m
    const subRx = /^[{[](\d+)[}\]][{[](\d+)[}\]](.+)$/
    if (type === 'srt' || type === 'vtt' || (type !== 'sub' && srtRx.test(normalized))) {
      const assTime = value => {
        const [clock, fraction] = value.split(/[.,]/)
        const timestamp = clock + '.' + fraction.slice(0, 2)
        return timestamp.split(':').length === 2 ? '0:' + timestamp : timestamp
      }
      const subtitles = []
      for (const block of normalized.split(/\n[ \t]*\n/)) {
        const match = block.match(srtRx)
        if (!match) continue
        const [, start, end, cue] = match
        subtitles.push('Dialogue: 0,' + assTime(start) + ',' + assTime(end) + ',Default,,0,0,0,,' + formatCueText(cue.replace(/\n+$/, '')))
      }
      return subtitles
    }

    const cues = normalized.split('\n').map(line => line.match(subRx)).filter(Boolean)
    const first = cues[0]
    const fps = Number(first?.[3])
    const hasFps = first && first[1] === first[2] && Number(first[1]) <= 1 && Number.isFinite(fps) && fps > 0
    const secondsPerFrame = hasFps ? 1 / fps : 0.041708
    return cues.slice(hasFps ? 1 : 0).map(([, start, end, cue]) =>
      'Dialogue: 0,' + toTS(Number(start) * secondsPerFrame, 1) + ',' + toTS(Number(end) * secondsPerFrame, 1) + ',Default,,0,0,0,,' + cue.replaceAll('|', '\\N')
    )
  }

  constructSub (subtitle, track) {
    const style = (subtitle.style || '').trimStart().replace(/^\*+/, '').replace(/^default$/i, 'Default')
    const text = subtitle.text || ''
    const cue = isAssType(track.type) ? text : formatCueText(text)
    const readOrder = Number(subtitle.readOrder ?? 1)
    return {
      Start: subtitle.time,
      Duration: subtitle.duration,
      Style: track.styles.get(style) ?? track.styles.get('Default'),
      Name: subtitle.name || '',
      MarginL: Number(subtitle.marginL) || 0,
      MarginR: Number(subtitle.marginR) || 0,
      MarginV: Number(subtitle.marginV) || 0,
      Effect: subtitle.effect?.trimStart() || '',
      Text: this.dropAllBlur ? cue.replace(/\\blur(?:[0-9]+\.)?[0-9]+/g, '') : cue,
      ReadOrder: Number.isInteger(readOrder) ? readOrder : 1,
      Layer: Number(subtitle.layer) || 0
    }
  }

  selectCaptions (trackNumber) {
    if (trackNumber == null || !this.headers) return
    const current = Number(trackNumber)
    if (current === this.current) return
    const track = this.headers[current]
    if (current !== -1 && !track) return
    this.current = current
    if (track) this.initSubtitleRenderer()
    const content = track?.header || defaultHeader
    const queued = track?.events ? [...track.events] : []
    this._runOnRenderer(async (target, instance) => {
      await target.setTrack?.(content)
      for (const subtitle of queued) await target.createEvent?.(subtitle)
      await instance.resize?.(true)
    })
    this.onHeader()
  }

  destroy () {
    TORRENT.offTracks()
    TORRENT.offSubtitles()
    clipboard.removeEventListener('text', this.handleClipboardText)
    clipboard.removeEventListener('files', this.handleClipboardFiles)
    this.stream?.destroy()
    this.parser?.destroy()
    const renderer = this.renderer
    this.renderer = null
    Promise.resolve(renderer?.destroy?.()).catch(() => {})
    this.files = null
    this.video = null
    this.selected = null
    this.pendingSubtitles = []
    this.subtitleFiles = []
    this.fonts = []
    this.tracksReady = false
    this.embeddedTracks.clear()
    this.headers = null
    this.onHeader()
  }
}
