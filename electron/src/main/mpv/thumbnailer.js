import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import Mpv from 'electron-libmpv'
import * as libraryFs from '../libraryFs.js'
import { resolveBundledLibmpvPath } from './controller.js'

const THUMB_TMP_DIR = path.join(os.tmpdir(), 'shiru-mpv-thumbs')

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
  #destroyed = false
  #queue = Promise.resolve()
  #waiters = new Map()

  #ensureInit () {
    if (this.#destroyed) return false
    if (this.#initialized && this.#player) return true
    const libmpvPath = resolveBundledLibmpvPath()
    this.#player = new Mpv({
      libmpvPath,
      width: 200,
      height: 112,
      onEvent: (ev) => this.#onEvent(ev),
      onFrame: (frame) => {
        try { this.#player?.releaseFrame(frame.slotId, frame.generation) } catch {}
      }
    })
    const res = this.#player.initialize({ width: 200, height: 112, hdr: false, preferGpu: false })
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
    this.#player.property('screenshot-jpeg-quality', 72)
    this.#player.property('vf', 'scale=200:-2')
    this.#initialized = true
    return true
  }

  #onEvent (ev) {
    if (!ev) return
    if (ev.type === 'file-loaded') {
      this.#fileLoaded = true
      this.#resolveWaiter('file-loaded', true)
    } else if (ev.type === 'playback-restart') {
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
      if (check.allowed && check.realPath) return check.realPath
    }
    const cleaned = String(url || '').trim()
    return /^https?:\/\//i.test(cleaned) ? cleaned : ''
  }

  getThumbnail ({ url = '', localPath = '', timeSec = 0 } = {}) {
    if (this.#destroyed) return Promise.resolve(null)
    const task = this.#queue.then(() => this.#runThumbnail({ url, localPath, timeSec })).catch(() => null)
    this.#queue = task.then(() => undefined, () => undefined)
    return task
  }

  async #runThumbnail ({ url, localPath, timeSec }) {
    if (this.#destroyed) return null
    const target = await this.#resolveTarget({ url, localPath })
    if (!target || !this.#ensureInit()) return null

    if (this.#currentTarget !== target || !this.#fileLoaded) {
      this.#currentTarget = target
      this.#fileLoaded = false
      const loaded = this.#waitFor('file-loaded', 6000)
      this.#player.property('pause', true)
      this.#player.command('loadfile', target, 'replace')
      const ok = await loaded
      if (!ok || this.#destroyed) return null
    }

    const restarted = this.#waitFor('playback-restart', 2500)
    this.#player.command('seek', String(Math.max(0, Number(timeSec) || 0)), 'absolute+keyframes')
    await restarted
    if (this.#destroyed) return null

    await fs.promises.mkdir(THUMB_TMP_DIR, { recursive: true })
    const tmpPath = path.join(THUMB_TMP_DIR, `${crypto.randomUUID()}.jpg`)
    try {
      const rc = this.#player.commandSync('screenshot-to-file', tmpPath, 'video')
      if (rc < 0 || !fs.existsSync(tmpPath)) return null
      const buf = await fs.promises.readFile(tmpPath)
      return { bytes: new Uint8Array(buf) }
    } finally {
      try { await fs.promises.unlink(tmpPath) } catch {}
    }
  }

  stop () {
    this.#currentTarget = ''
    this.#fileLoaded = false
    if (this.#player && this.#initialized) {
      try { this.#player.command('stop') } catch {}
    }
  }

  async destroy () {
    if (this.#destroyed) return
    this.#destroyed = true
    this.#resolveWaiter('file-loaded', false)
    this.#resolveWaiter('playback-restart', false)
    if (this.#player) {
      try { this.#player.destroy() } catch {}
      this.#player = null
    }
    this.#initialized = false
  }
}
