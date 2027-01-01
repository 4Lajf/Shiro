import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { app } from 'electron'
import Mpv from 'electron-libmpv'
import * as libraryFs from '../libraryFs.js'
import { resolveBundledLibmpvPath } from './controller.js'
import { inspectMedia } from './mediaHead.js'

let thumbTmpDirCache = ''
function getThumbTmpDir () {
  if (thumbTmpDirCache) return thumbTmpDirCache
  try {
    const base = app?.getPath?.('userData')
    if (base) {
      thumbTmpDirCache = path.join(base, 'tmp', 'mpv-thumbs')
      return thumbTmpDirCache
    }
  } catch {}
  thumbTmpDirCache = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-mpv-thumbs-'))
  return thumbTmpDirCache
}

/**
 * Low-priority headless software `libmpv` thumbnailer for seekbar previews.
 * Uses `preferGpu: false`, `hwdec=no`, `ao=null`, `aid=no`, `sid=no`, and keyframe-only fast seeking
 * so it never competes with main playback GPU/hardware decoder slots.
 */
export class ElectronMpvThumbnailer {
  #player = null
  #initialized = false
  #currentTarget = ''
  #fileLoaded = false
  /** The player has not yet said that it stands where it was last sent (opening a file sends it to the start). */
  #restartDue = false
  #destroyed = false
  #generation = 0
  #pendingHover = null
  #pendingBackground = null
  #running = false
  #waiters = new Map()

  constructor () {
    try {
      const dir = getThumbTmpDir()
      fs.promises.readdir(dir).then((files) => Promise.all(
        files.map((f) => fs.promises.unlink(path.join(dir, f)).catch(() => {}))
      )).catch(() => {})
    } catch {}
  }

  #ensureInit () {
    if (this.#destroyed) return false
    if (this.#initialized && this.#player) return true
    const libmpvPath = resolveBundledLibmpvPath()
    this.#player = new Mpv({
      libmpvPath,
      width: 260,
      height: 146,
      onEvent: (ev) => this.#onEvent(ev),
      onFrame: (frame) => {
        try { this.#player?.releaseFrame(frame.slotId, frame.generation) } catch {}
      }
    })
    const res = this.#player.initialize({ width: 260, height: 146, hdr: false, preferGpu: false })
    if (!res?.ok) {
      try { this.#player.destroy() } catch {}
      this.#player = null
      return false
    }
    this.#player.property('hwdec', 'no')
    this.#player.property('ao', 'null')
    this.#player.property('aid', 'no')
    this.#player.property('sid', 'no')
    this.#player.property('mute', true)
    this.#player.property('pause', true)
    this.#player.property('hr-seek', 'no')
    this.#player.property('screenshot-format', 'jpg')
    this.#player.property('screenshot-jpeg-quality', 78)
    this.#player.property('vf', 'scale=260:-2')
    this.#initialized = true
    return true
  }

  #onEvent (ev) {
    if (!ev) return
    if (ev.type === 'file-loaded') {
      this.#fileLoaded = true
      this.#resolveWaiter('file-loaded', true)
    } else if (ev.type === 'playback-restart') {
      if (!this.#fileLoaded) return // of the file before
      this.#restartDue = false
      this.#resolveWaiter('playback-restart', true)
    } else if (ev.type === 'end-file' && ev.reason === 'error') {
      this.#resolveWaiter('file-loaded', false)
      this.#resolveWaiter('playback-restart', false)
    }
  }

  #resolveWaiter (name, value) {
    const set = this.#waiters.get(name)
    if (!set) return
    this.#waiters.delete(name)
    for (const fn of set) fn(value)
  }

  #waitFor (name, timeoutMs = 4000) {
    return new Promise((resolve) => {
      let settled = false
      const done = (val) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const set = this.#waiters.get(name)
        if (set) {
          set.delete(done)
          if (!set.size) this.#waiters.delete(name)
        }
        resolve(val)
      }
      const timer = setTimeout(() => done(false), timeoutMs)
      timer.unref?.()
      let set = this.#waiters.get(name)
      if (!set) {
        set = new Set()
        this.#waiters.set(name, set)
      }
      set.add(done)
    })
  }

  async #resolveTarget ({ url = '', localPath = '' }) {
    if (localPath && typeof localPath === 'string') {
      const check = await libraryFs.isAllowedVideoPathReal(localPath)
      if (check.allowed && check.realPath) return libraryFs.exactPath(check.realPath)
    }
    const cleaned = String(url || '').trim()
    return /^https?:\/\//i.test(cleaned) ? cleaned : ''
  }

  getThumbnail ({ url = '', localPath = '', headers = null, timeSec = 0, priority = 'hover' } = {}) {
    if (this.#destroyed) return Promise.resolve(null)
    const gen = this.#generation
    const isBg = priority === 'background'
    return new Promise((resolve) => {
      // Keep hover and background pre-warm in separate slots so background pre-warm
      // never cancels an active hover request, while hover still coalesces latest-wins.
      if (isBg) {
        if (this.#pendingBackground) {
          const prev = this.#pendingBackground
          this.#pendingBackground = null
          prev.resolve(null)
        }
        this.#pendingBackground = { url, localPath, headers, timeSec, gen, resolve }
      } else {
        if (this.#pendingHover) {
          const prev = this.#pendingHover
          this.#pendingHover = null
          prev.resolve(null)
        }
        this.#pendingHover = { url, localPath, headers, timeSec, gen, resolve }
      }
      if (!this.#running) this.#drain()
    })
  }

  async #drain () {
    if (this.#running) return
    this.#running = true
    try {
      while (!this.#destroyed && (this.#pendingHover || this.#pendingBackground)) {
        const job = this.#pendingHover || this.#pendingBackground
        if (this.#pendingHover === job) this.#pendingHover = null
        else this.#pendingBackground = null
        let result = null
        if (job.gen === this.#generation) {
          try {
            result = await this.#runThumbnail(job)
          } catch {
            result = null
          }
        }
        job.resolve(result)
      }
    } finally {
      this.#running = false
      if ((this.#pendingHover || this.#pendingBackground) && !this.#destroyed) this.#drain()
    }
  }

  async #runThumbnail ({ url, localPath, headers, timeSec, gen }) {
    if (this.#destroyed || gen !== this.#generation) return null
    const target = await this.#resolveTarget({ url, localPath })
    if (!target || gen !== this.#generation || !this.#ensureInit()) return null

    if (this.#currentTarget !== target || !this.#fileLoaded) {
      const media = await inspectMedia(target, headers)
      if (media.isRefused || this.#destroyed || gen !== this.#generation) return null
      headers = media.headers
      this.#currentTarget = target
      this.#fileLoaded = false
      this.#restartDue = true
      const loaded = this.#waitFor('file-loaded', 6000)
      try { this.#player.command('change-list', 'http-header-fields', 'clr', '') } catch {}
      if (headers && typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers)) {
          const name = String(k || '').trim()
          const val = String(v ?? '').trim()
          if (name && val && /^[A-Za-z0-9-]+$/.test(name) && !/[\r\n\0]/.test(val)) {
            try { this.#player.command('change-list', 'http-header-fields', 'append', `${name}: ${val}`) } catch {}
          }
        }
      }
      this.#player.property('pause', true)
      this.#player.property('access-references', media.followsReferences ? 'yes' : 'no')
      this.#player.command('loadfile', media.target, 'replace')
      const ok = await loaded
      if (!ok || this.#destroyed || gen !== this.#generation) return null
    }

    // A late arrival at the place before would otherwise pass for this one, and its picture be kept under this time.
    if (this.#restartDue && !await this.#waitFor('playback-restart', 2500)) {
      if (gen === this.#generation) this.#fileLoaded = false // it may never come: the next picture opens the file again
      return null
    }
    if (this.#destroyed || gen !== this.#generation) return null
    const restarted = this.#waitFor('playback-restart', 2500)
    this.#restartDue = true
    this.#player.command('seek', String(Math.max(0, Number(timeSec) || 0)), 'absolute+keyframes')
    if (!await restarted) return null
    if (this.#destroyed || gen !== this.#generation) return null

    const thumbDir = getThumbTmpDir()
    await fs.promises.mkdir(thumbDir, { recursive: true, mode: 0o700 })
    const tmpPath = path.join(thumbDir, `${crypto.randomUUID()}.jpg`)
    try {
      const rc = this.#player.commandSync('screenshot-to-file', tmpPath, 'video')
      if (rc < 0 || !fs.existsSync(tmpPath) || gen !== this.#generation) return null
      const buf = await fs.promises.readFile(tmpPath)
      return { bytes: new Uint8Array(buf) }
    } finally {
      try { await fs.promises.unlink(tmpPath) } catch {}
    }
  }

  #clearPending () {
    if (this.#pendingHover) {
      const prev = this.#pendingHover
      this.#pendingHover = null
      prev.resolve(null)
    }
    if (this.#pendingBackground) {
      const prev = this.#pendingBackground
      this.#pendingBackground = null
      prev.resolve(null)
    }
  }

  stop () {
    this.#generation++
    this.#currentTarget = ''
    this.#fileLoaded = false
    this.#clearPending()
    this.#resolveWaiter('file-loaded', false)
    this.#resolveWaiter('playback-restart', false)
    if (this.#player && this.#initialized) {
      try { this.#player.command('stop') } catch {}
    }
  }

  async destroy () {
    if (this.#destroyed) return
    this.#destroyed = true
    this.#generation++
    this.#clearPending()
    this.#resolveWaiter('file-loaded', false)
    this.#resolveWaiter('playback-restart', false)
    if (this.#player) {
      try { this.#player.destroy() } catch {}
      this.#player = null
    }
    this.#initialized = false
  }
}
