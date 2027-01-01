import { SUPPORTS } from '@/modules/support.js'
import Debug from 'debug'
const debug = Debug('ui:thumbnails')

const MAX_CACHED_BLOBS = 320

/**
 * Seekbar thumbnail generator backed by `PlayerEngine.getThumbnail()` (headless software libmpv).
 * Replaces the previous secondary HTML5 `<video>` decoder while preserving `Seekbar.svelte`'s
 * async `getThumbnail(percent)` interface and buffer-aware torrent throttling.
 */
export default class Thumbnails {
  #thumbnails = new Map()
  #inFlight = new Map()
  #interval = 0
  #genToken = 0
  #bgTimer = null
  #destroyed = false

  constructor () {
    return Object.assign(this.#init.bind(this), {
      get: this.get.bind(this),
      start: this.start.bind(this),
      clear: this.clear.bind(this),
      update: this.update.bind(this),
      destroy: this.destroy.bind(this)
    })
  }

  #init (_node, options) {
    this.#destroyed = false
    this.update(options)
    return {
      update: next => this.update(next),
      destroy: () => this.destroy()
    }
  }

  #setThumbnail (index, bytes) {
    if (!bytes || !bytes.byteLength || this.#destroyed) return null
    const prev = this.#thumbnails.get(index)
    if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))
    this.#thumbnails.set(index, url)
    while (this.#thumbnails.size > MAX_CACHED_BLOBS) {
      const oldestKey = this.#thumbnails.keys().next().value
      const oldestUrl = this.#thumbnails.get(oldestKey)
      this.#thumbnails.delete(oldestKey)
      if (oldestUrl && oldestUrl.startsWith('blob:')) URL.revokeObjectURL(oldestUrl)
    }
    return url
  }

  #isTranscodedSource () {
    if (!this.current) return false
    if (this.current.remoteFile && this.current.remoteStreamQuality && this.current.remoteStreamQuality !== 'original') {
      return true
    }
    const url = String(this.current.url || '')
    if (!url) return false
    try {
      const u = new URL(url, 'http://localhost')
      if (/\/remote\/v1\/hls\//i.test(u.pathname)) return true
      if (/\/remote\/v1\/stream\//i.test(u.pathname)) {
        const q = String(u.searchParams.get('quality') || '').trim().toLowerCase()
        if (q && q !== 'original') return true
      }
    } catch {}
    return false
  }

  #currentSource () {
    if (!this.current || this.#isTranscodedSource()) return null
    return {
      url: this.current.url || '',
      localPath: (!SUPPORTS.isAndroid && this.current.localFile && this.current.path) ? this.current.path : '',
      headers: this.current.headers || null
    }
  }

  #stopBackground () {
    this.#genToken++
    clearTimeout(this.#bgTimer)
    this.#bgTimer = null
    this.#inFlight.clear()
  }

  async #fetchIndex (index, token, priority = 'hover') {
    if (this.#destroyed || !this.current || !this.engine || token !== this.#genToken) return ''
    if (this.#thumbnails.has(index)) return this.#thumbnails.get(index)
    if (this.#inFlight.has(index)) return this.#inFlight.get(index)

    const timeSec = index * this.#interval
    const source = this.#currentSource()
    if (!source || (!source.url && !source.localPath)) return ''

    const job = (async () => {
      try {
        const bytes = await this.engine.getThumbnail(source, timeSec, 260, priority)
        if (this.#destroyed || token !== this.#genToken) return ''
        return this.#setThumbnail(index, bytes) || ''
      } catch (err) {
        debug('Thumbnail decode failed:', err?.message || err)
        return ''
      } finally {
        this.#inFlight.delete(index)
      }
    })()
    this.#inFlight.set(index, job)
    return job
  }

  start () {
    if (this.#destroyed || !this.current || this.externalPlayback || !this.engine || this.#isTranscodedSource()) return
    const dur = Number(this.engine.duration || this.safeduration) || 0
    if (!Number.isFinite(dur) || dur <= 0) return
    this.#interval = dur / 300 < 5 ? 5 : dur / 300

    // On Desktop, pre-warm thumbnails lazily for local/buffered ranges; on Android/TV decode on-demand when scrubbing
    // to keep RAM/CPU minimal on low-power sticks.
    if (SUPPORTS.isAndroid) return
    const token = ++this.#genToken
    let index = 0
    let retries = 0
    const step = async () => {
      if (this.#destroyed || !this.current || this.externalPlayback || token !== this.#genToken) return
      const duration = Number(this.engine?.duration || this.safeduration) || 0
      const bufferedDur = ((Number(this.buffer) || 0) / 100) * duration
      while (this.#thumbnails.has(index)) {
        index++
        retries = 0
      }
      const targetTime = index * this.#interval
      if (targetTime >= duration) return
      if (targetTime > bufferedDur) {
        this.#bgTimer = setTimeout(step, 1_500)
        this.#bgTimer.unref?.()
        return
      }
      const url = await this.#fetchIndex(index, token, 'background')
      if (url) {
        index++
        retries = 0
      } else if (++retries >= 3) {
        index++
        retries = 0
      }
      if (token === this.#genToken && !this.#destroyed) {
        this.#bgTimer = setTimeout(step, url ? 60 : 250)
        this.#bgTimer.unref?.()
      }
    }
    this.#bgTimer = setTimeout(step, 1_200)
    this.#bgTimer.unref?.()
  }

  async get (percent) {
    if (this.#destroyed || !this.current || this.externalPlayback || !this.#interval || !this.safeduration || this.#isTranscodedSource()) return ''
    const index = Math.max(0, Math.floor((Number(percent) || 0) / 100 * this.safeduration / this.#interval))
    if (this.#thumbnails.has(index)) return this.#thumbnails.get(index)
    const targetTime = index * this.#interval
    const bufferedDur = ((Number(this.buffer) || 0) / 100) * this.safeduration
    if (!this.current.localFile && !this.current.remoteFile && targetTime > bufferedDur) return ''
    return this.#fetchIndex(index, this.#genToken, 'hover')
  }

  clear () {
    this.#stopBackground()
    for (const url of this.#thumbnails.values()) {
      if (url && url.startsWith('blob:')) URL.revokeObjectURL(url)
    }
    this.#thumbnails.clear()
    this.#interval = 0
  }

  update ({ engine, current, safeduration, externalPlayback, buffer } = {}) {
    this.engine = engine ?? null
    this.current = current ?? null
    this.safeduration = safeduration || 0
    this.externalPlayback = !!externalPlayback
    this.buffer = buffer || 0
  }

  destroy () {
    this.#destroyed = true
    this.clear()
    this.engine = null
    this.current = null
  }
}
