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
const stylesRx = /^Style:[^,]*/gm
export default class Subtitles {
  /**
   * Initializes subtitle delivery and loads tracks after playback is selected.
   * @param {HTMLVideoElement} video Video element used for subtitle rendering.
   * @param {object[]} files Available torrent files.
   * @param {object|null} selected Selected video file.
   * @param {() => void} onHeader Refreshes subtitle choices when headers arrive.
   */
  constructor (video, files, selected, onHeader) {
    this.video = video
    this.selected = selected || null
    this.files = files || []
    this.headers = []
    this.tracks = []
    /** @type {{subtitle: any, trackNumber: number}[]} */
    this.pendingSubtitles = []
    /** @type {boolean} */
    this.tracksReady = false
    this._tracksString = []
    this._stylesMap = []
    // (Shiru: as full addresses beside the app's page. '/Roboto.ttf' is the drive's root for an app opened from a file, and the
    // renderer's worker asked for file:///D:/Roboto.ttf at every playback: subtitleFonts.js.)
    this.fonts = Object.values(fallbackFonts())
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
      const seen = this._tracksString[trackNumber]
      if (!seen) {
        if (!this.tracksReady) this.pendingSubtitles.push({ subtitle, trackNumber })
        return
      }
      const string = JSON.stringify(subtitle)
      if (seen.has(string)) return
      const assSub = this.constructSub({ ...subtitle }, this.headers[trackNumber].type !== 'ass', this.tracks[trackNumber].length, trackNumber)
      seen.add(string)
      this.tracks[trackNumber].push(assSub)
      if (this.current === trackNumber) this._runOnRenderer(target => target.createEvent?.(assSub))
    }

    /** Initializes track headers, drains queued packets, and selects a subtitle language.
     * @param {any[]} detail Parsed subtitle tracks.
     * @returns {void}
     */
    this.handleTracks = (detail) => {
      if (this.selected) {
        for (const track of detail) {
          if (!this.tracks[track.number]) {
            // overwrite webvtt or other header with custom one
            if (track.type !== 'ass') track.header = defaultHeader
            this.tracks[track.number] = []
            this._tracksString[track.number] = new Set()
            this.headers[track.number] = track
            this._stylesMap[track.number] = {
              Default: 0
            }
            const styleMatches = track.header.match(stylesRx) ?? []
            for (let i = 0; i < styleMatches.length; ++i) {
              const style = styleMatches[i].replace('Style:', '').trim()
              this._stylesMap[track.number][style] = i + 1
            }

            this.onHeader()
          }
        }
        this.tracksReady = true
        for (const subtitle of this.pendingSubtitles.splice(0)) {
          if (this._tracksString[subtitle.trackNumber]) this.handleSubtitle(subtitle)
        }
        this.initSubtitleRenderer()
        const tracks = this.headers?.filter(t => t)
        if (tracks?.length && settings.value.subtitleLanguage) {
          if (tracks.length === 1) {
            this.selectCaptions(tracks[0].number)
          } else {
            let wantedTrack = tracks.find(({ language }) => {
              if (language == null) language = 'eng'
              return language === settings.value.subtitleLanguage
            })
            if (!wantedTrack) wantedTrack = tracks.find(track => (track.name?.toLowerCase() ?? '').includes(settings.value.subtitleLanguage.toLowerCase()))
            if (wantedTrack) return this.selectCaptions(wantedTrack.number)

            const englishTrack = tracks.find(({ language }) => language == null || language === 'eng')
            if (englishTrack) return this.selectCaptions(englishTrack.number)

            this.selectCaptions(tracks[0].number)
          }
        }
      }
    }
    this.handleClipboardText = ({ detail }) => {
      for (const { text, type } of detail) {
        if (text.startsWith('[Script Info]')) this.addSingleSubtitleFile(new File([text], 'Subtitle', { type }))
      }
    }
    this.handleClipboardFiles = ({ detail }) => {
      for (const file of detail) {
        if (subRx.test(file.name)) this.addSingleSubtitleFile(file)
      }
    }
    this.handleSubtitleFile = (detail) => {
      this.addSingleSubtitleFile(new File([detail.data], detail.name))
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
   * @returns {Promise<boolean>} True if parsed as a valid subtitle file.
   */
  async addSingleSubtitleFile (file) {
    // lets hope there's no more than 100 subtitle tracks in a file
    const index = 100 + this.headers.length
    // the name shown when the file name says nothing beyond the video's name: its place among the visible tracks
    const position = this.headers.filter(Boolean).length + 1
    this.subtitleFiles[index] = file
    const type = file.name.substring(file.name.lastIndexOf('.') + 1).toLowerCase()
    const subname = file.name.lastIndexOf('.') > 0 ? file.name.slice(0, file.name.lastIndexOf('.')) : file.name
    // sub name could contain video name with or without extension, possibly followed by lang, or not.
    const name = subname.includes(this.selected.name)
      ? subname.replace(this.selected.name, '')
      : subname.replace(this.selected.name.slice(0, this.selected.name.lastIndexOf('.')), '')
    this.headers[index] = {
      header: defaultHeader,
      language: name.replace(/[,._-]/g, ' ').trim() || subname.trim() || 'Track ' + position,
      number: index,
      type
    }
    this.onHeader()
    this.tracks[index] = []
    const subtitles = Subtitles.convertSubText(await file.text(), type)
    if (subtitles) {
      if (type === 'ass') this.headers[index].header = subtitles
      else this.headers[index].header += subtitles.join('\n')
      if (!this.current) {
        this.current = index
        this.initSubtitleRenderer()
        this.selectCaptions(this.current)
        this.onHeader()
      }
      return true
    }
    console.debug(`Failed to load the file ${file.name} as it is not a subtitle file.`)
    return false
  }

  initSubtitleRenderer () {
    if (!this.renderer) {
      const options = {
        video: this.video,
        subContent: defaultHeader,
        fonts: [...this.fonts],
        libassMemoryLimit: 1024,
        libassGlyphLimit: 80000,
        maxRenderHeight: parseInt(settings.value.subtitleRenderHeight) || 0,
        defaultFont: (settings.value.font?.name || 'roboto medium').toLowerCase(),
        availableFonts: fallbackFonts(), // (Shiru: as full addresses; the worker read './Roboto.ttf' against the drive's root)
        queryFonts: settings.value.missingFont ? 'local' : false
      }
      this.renderer = new JASSUB(options)
    }
  }

  static convertSubText (text, type) {
    const srtRx = /(?:\d+\r?\n)?(\S{9,12})\s?-->\s?(\S{9,12})(.*)\r?\n([\s\S]*)$/i
    const srt = text => {
      const subtitles = []
      const replaced = text.replace(/\r/g, '')
      for (const split of replaced.split(/\r?\n\r?\n/)) {
        const match = split.match(srtRx)
        if (match) {
          // timestamps
          match[1] = match[1].match(/.*[.,]\d{2}/)[0]
          match[2] = match[2].match(/.*[.,]\d{2}/)[0]
          if (match[1].length === 9) {
            match[1] = '0:' + match[1]
          } else {
            if (match[1][0] === '0') {
              match[1] = match[1].substring(1)
            }
          }
          match[1].replace(',', '.')
          if (match[2].length === 9) {
            match[2] = '0:' + match[2]
          } else {
            if (match[2][0] === '0') {
              match[2] = match[2].substring(1)
            }
          }
          match[2].replace(',', '.')
          // create array of all tags
          const matches = match[4].match(/<[^>]+>/g)
          if (matches) {
            matches.forEach(matched => {
              if (/<\//.test(matched)) { // check if its a closing tag
                match[4] = match[4].replace(matched, matched.replace('</', '{\\').replace('>', '0}'))
              } else {
                match[4] = match[4].replace(matched, matched.replace('<', '{\\').replace('>', '1}'))
              }
            })
          }
          subtitles.push('Dialogue: 0,' + match[1].replace(',', '.') + ',' + match[2].replace(',', '.') + ',Default,,0,0,0,,' + match[4].replace(/\r?\n/g, '\\N'))
        }
      }
      return subtitles
    }
    const subRx = /[{[](\d+)[}\]][{[](\d+)[}\]](.+)/i
    const sub = text => {
      const subtitles = []
      const replaced = text.replace(/\r/g, '')
      let frames = 1000 / Number(replaced.match(subRx)[3])
      if (!frames || isNaN(frames)) frames = 41.708
      for (const split of replaced.split('\r?\n')) {
        const match = split.match(subRx)
        if (match) subtitles.push('Dialogue: 0,' + toTS((match[1] * frames) / 1000, 1) + ',' + toTS((match[2] * frames) / 1000, 1) + ',Default,,0,0,0,,' + match[3].replace('|', '\\N'))
      }
      return subtitles
    }
    const subtitles = type === 'ass' ? text : []
    if (type === 'ass') {
      return subtitles
    } else if (type === 'srt' || type === 'vtt') {
      return srt(text)
    } else if (type === 'sub') {
      return sub(text)
    } else {
      // subbers have a tendency to not set the extensions properly
      if (srtRx.test(text)) return srt(text)
      if (subRx.test(text)) return sub(text)
    }
  }

  constructSub (subtitle, isNotAss, subtitleIndex, trackNumber) {
    if (isNotAss === true) { // converts VTT or other to SSA
      const matches = subtitle.text.match(/<[^>]+>/g) // create array of all tags
      if (matches) {
        matches.forEach(match => {
          if (/<\//.test(match)) { // check if its a closing tag
            subtitle.text = subtitle.text.replace(match, match.replace('</', '{\\').replace('>', '0}'))
          } else {
            subtitle.text = subtitle.text.replace(match, match.replace('<', '{\\').replace('>', '1}'))
          }
        })
      }
      // replace all html special tags with normal ones
      subtitle.text = subtitle.text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\\h').replace(/\r?\n/g, '\\N')
    }
    return {
      Start: subtitle.time,
      Duration: subtitle.duration,
      Style: this._stylesMap[trackNumber][subtitle.style || 'Default'] || 0,
      Name: subtitle.name || '',
      MarginL: Number(subtitle.marginL) || 0,
      MarginR: Number(subtitle.marginR) || 0,
      MarginV: Number(subtitle.marginV) || 0,
      Effect: subtitle.effect || '',
      Text: subtitle.text || '',
      ReadOrder: 1,
      Layer: Number(subtitle.layer) || 0,
      _index: subtitleIndex
    }
  }

  selectCaptions (trackNumber) {
    if (trackNumber != null) {
      this.current = Number(trackNumber)
      this.onHeader()
      if (this.headers) {
        const content = this.current !== -1 ? this.headers[this.current].header.slice(0, -1) : defaultHeader
        const queued = this.tracks[this.current] ? [...this.tracks[this.current]] : []
        this._runOnRenderer(async (target, instance) => {
          await target.setTrack?.(content)
          for (const subtitle of queued) await target.createEvent?.(subtitle)
          await instance.resize?.(true)
        })
      }
    }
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
    this.tracks = null
    this.pendingSubtitles = []
    this.tracksReady = false
    this.headers = null
    this.onHeader()
  }
}
