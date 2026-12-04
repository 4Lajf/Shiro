import { toTS } from '@/modules/util.js'
import Debug from 'debug'
const debug = Debug('ui:thumbnails')

export default class Thumbnails {
  #data
  #process = null
  #retryTimer = null
  #genToken = 0
  #pendingCaptures = new Set()
  #destroyed = false

  constructor() {
    const canvas = document.createElement('canvas')
    canvas.width = 200
    this.#data = {
      thumbnails: [],
      canvas,
      context: canvas.getContext('2d', { alpha: false }),
      interval: null,
      video: null
    }
    return Object.assign(this.#init.bind(this), {
      get: this.get.bind(this),
      capture: this.capture.bind(this),
      start: this.start.bind(this),
      clear: this.clear.bind(this),
      update: this.update.bind(this),
      destroy: this.destroy.bind(this)
    })
  }

  /** Releases Chromium's secondary decoder pipeline and HTTP stream socket immediately. */
  #releaseVideo (videoEl) {
    if (!videoEl) return
    videoEl.onloadeddata = null
    videoEl.onseeked = null
    videoEl.onerror = null
    try { videoEl.pause() } catch {}
    try { videoEl.removeAttribute('src') } catch {}
    try { videoEl.load() } catch {}
    try { videoEl.remove() } catch {}
  }

  #stopProcess () {
    this.#genToken++
    clearTimeout(this.#retryTimer)
    this.#retryTimer = null
    if (this.#process) {
      this.#process.running = false
      this.#releaseVideo(this.#process.videoDraw)
      this.#process = null
    }
    if (this.#data.video) {
      this.#releaseVideo(this.#data.video)
      this.#data.video = null
    }
  }

  #setThumbnail (index, blob) {
    if (!blob) return
    if (this.#destroyed) return
    const prev = this.#data.thumbnails[index]
    if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
    this.#data.thumbnails[index] = URL.createObjectURL(blob)
  }

  #init(video, options) {
    this.#destroyed = false
    this.update(video, options)
    return {
      update: options => this.update(video, options),
      destroy: () => this.destroy()
    }
  }

  async #generate() {
    if (this.externalPlayback) return
    debug('Starting thumbnail generation...')
    const token = ++this.#genToken
    if (this.#process && this.#process.running) {
      debug('Detected a currently running thumbnail generation process, interrupting...')
      clearTimeout(this.#retryTimer)
      this.#retryTimer = null
      this.#process.running = false
      this.#releaseVideo(this.#process.videoDraw)
      this.#process = null
      await new Promise(resolve => setTimeout(resolve, 5 * 1_000))
    }
    if (token !== this.#genToken) return
    if (this.#destroyed || !this.current) return
    const t0 = performance.now()
    this.#process = { videoDraw: document.createElement('video'), running: true }
    const proc = this.#process
    const videoDraw = proc.videoDraw
    this.#data.video = videoDraw
    videoDraw.src = this.current.url
    videoDraw.preload = 'auto'
    videoDraw.volume = 0
    videoDraw.playbackRate = 0
    videoDraw.onloadeddata = () => {
      let index = 0
      let lastIndex = 0
      const captureNext = () => {
        if (!proc.running || this.#destroyed) {
          debug('Thumbnail generation process was interrupted due to a change in the video url, exiting...')
          return
        }
        const dynamicDuration = (this.buffer / 100) * videoDraw.duration
        if (!isFinite(dynamicDuration)) {
          debug('Video is still loading... waiting to generate thumbnails...')
          clearTimeout(this.#retryTimer)
          this.#retryTimer = setTimeout(() => captureNext(), 1_000)
          return
        }
        while (this.#data.thumbnails[index]) index++
        const currentTime = index * this.#data.interval
        if (!this.externalPlayback && currentTime >= dynamicDuration && currentTime < videoDraw.duration) {
          if (lastIndex !== index) {
            lastIndex = index
            debug(`Reached currently downloaded video duration, current seek time is: ${currentTime}s (${index} of ${this.buffer}%), waiting for buffer update...`)
          }
          clearTimeout(this.#retryTimer)
          this.#retryTimer = setTimeout(() => {
            if (currentTime < (this.buffer / 100) * videoDraw.duration) {
              lastIndex = 0
              debug('Detected a buffer change, continuing thumbnail generation...')
            }
            captureNext()
          }, 1_000)
          return
        }

        if (this.externalPlayback || currentTime >= videoDraw.duration) {
          debug('Thumbnail generation has successfully completed, took:', (toTS((performance.now() - t0) / 1_000)))
          proc.running = false
          if (this.#process === proc) this.#process = null
          if (this.#data.video === videoDraw) this.#data.video = null
          this.#releaseVideo(videoDraw)
          return
        } else if (isFinite(currentTime) && currentTime >= 0 && currentTime <= dynamicDuration) {
          videoDraw.currentTime = currentTime
        } else {
          debug('Something went wrong calculating the current time for the thumbnails video, calculated:', currentTime, dynamicDuration, this.buffer)
          return
        }

        videoDraw.onseeked = () => {
          if (this.externalPlayback || !proc.running || this.#destroyed) {
            debug('Thumbnail generation process was interrupted due to a change in the video url, exiting...')
            return
          }
          this.#data.context.drawImage(videoDraw, 0, 0, 200, this.#data.canvas.height)
          const capturedIndex = index
          this.#data.canvas.toBlob(blob => {
            if (!proc.running || this.#destroyed) return
            this.#setThumbnail(capturedIndex, blob)
            captureNext()
          }, 'image/jpeg', 0.7)
        }
      }
      captureNext()
    }
    videoDraw.onerror = (e) => {
      debug('Error loading video for thumbnail generation:', e)
      proc.running = false
      if (this.#process === proc) this.#process = null
      this.#data.thumbnails.forEach(url => { if (url?.startsWith?.('blob:')) URL.revokeObjectURL(url) })
      this.#data.thumbnails = []
      if (this.#data.video === videoDraw) this.#data.video = null
      this.#releaseVideo(videoDraw)
    }
  }

  start() {
    if (this.externalPlayback) return
    const height = 200 / (this.video.videoWidth / this.video.videoHeight)
    if (!isNaN(height)) {
      const duration = isFinite(this.video.duration) ? this.video.duration : this.video.currentTime
      this.#data.interval = duration / 300 < 5 ? 5 : duration / 300
      this.#data.canvas.height = height
      this.#generate()
    }
  }

  capture(video = this.video) {
    if (video?.readyState >= 2 && this.#data.interval) {
      const index = Math.floor(video.currentTime / this.#data.interval)
      if (!this.#data.thumbnails[index] && !this.#pendingCaptures.has(index)) {
        const token = this.#genToken
        this.#pendingCaptures.add(index)
        this.#data.context.drawImage(video, 0, 0, 200, this.#data.canvas.height)
        this.#data.canvas.toBlob(blob => {
          this.#pendingCaptures.delete(index)
          if (this.#destroyed || token !== this.#genToken) return
          this.#setThumbnail(index, blob)
        }, 'image/jpeg', 0.7)
      }
    }
  }

  get(percent) {
    return this.#data.thumbnails[Math.floor(percent / 100 * this.safeduration / this.#data.interval)] || ' '
  }

  clear() {
    this.#stopProcess()
    this.#pendingCaptures.clear()
    if (this.#data.thumbnails?.length) {
      for (const url of this.#data.thumbnails) {
        if (url?.startsWith?.('blob:')) URL.revokeObjectURL(url)
      }
    }
    Object.assign(this.#data, {
      thumbnails: [],
      interval: undefined,
      video: undefined
    })
  }

  update(video, { current, safeduration, externalPlayback, buffer }) {
    this.video = video
    this.current = current
    this.safeduration = safeduration
    this.externalPlayback = externalPlayback
    this.buffer = buffer
  }

  destroy() {
    this.#destroyed = true
    this.clear()
    this.video = null
    this.current = null
  }
}
