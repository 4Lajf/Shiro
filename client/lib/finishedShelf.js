import Debug from 'debug'
import { wantedProgress } from '@/modules/torrentSelection.js'
import { removeTorrentFiles } from '@client/lib/torrentFiles.js'

const debug = Debug('torrent:finished')

/** Cache key of the summary of finished downloads: one small file, read once at start. */
export const FINISHED_KEY = 'finished.json'
/**
 * How many finished downloads are loaded into the engine per second, after the list is on screen. Measured with 300 downloads
 * and 9 trackers (.local/startup-measure, 2026-11-10): at 2, 4 and 8 a second all 300 were shared after 163 s, 89 s and 53 s,
 * the worker used 13%, 22% and 31% of one core meanwhile and sent 31, 60 and 100 announces a second; its longest stall was
 * 70-80 ms at every rate. 4 keeps it under a quarter of a core and has a large library shared within a minute or two.
 */
export const FINISHED_LOADS_PER_SECOND = 4
/** The first load waits this long after the list was sent, so the first screen is drawn before anything else is done. */
const FIRST_LOAD_DELAY_MS = 1_500
const SAVE_DELAY_MS = 500

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms).unref?.())

/** A row of the summary as saved, or null when it is not one. */
function savedRow (raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name || typeof raw.folder !== 'string') return null
  const size = Number(raw.size)
  const addedAt = Number(raw.addedAt)
  if (!Number.isFinite(size) || size < 0 || !Number.isFinite(addedAt)) return null
  const wantedSize = Number(raw.wantedSize)
  return {
    name: raw.name,
    size,
    wantedSize: Number.isFinite(wantedSize) && wantedSize >= 0 ? wantedSize : size,
    addedAt,
    folder: raw.folder,
    paused: raw.paused ? 1 : 0,
    streamOnly: raw.streamOnly ? 1 : 0
  }
}

/**
 * The finished downloads, loaded into the engine or not.
 *
 * A finished download costs nothing until it is shared: its row in the app's list comes from a one-line summary (name, size, when
 * it was added, folder), saved in one small file, so the list is on screen at start without reading any torrent's saved entry.
 * Loading into the engine happens afterwards, the newest first and a few a second, and only for the ones that share: with a
 * seeding limit of N the N most recently added. The others keep their row and their files, are never loaded and announce
 * nothing. Playing one, resuming it, removing it or queuing more of its pack loads it then.
 */
export default class FinishedShelf {
  /** @param {any} client the torrent worker */
  constructor (client) {
    this.client = client
    /** @type {Map<string, ReturnType<typeof savedRow>>} every finished download by info hash */
    this.rows = new Map()
    /** @type {string[]} hashes waiting to be loaded, the newest first */
    this.queue = []
    this.pumping = false
    this.holdUntil = 0
    this.loadsPerSecond = FINISHED_LOADS_PER_SECOND
    this.saveTimer = null
    this.rebalanceTimer = null
  }

  has (hash) { return this.rows.has(hash) }
  get (hash) { return this.rows.get(hash) }

  /** The torrents in the engine by info hash, without the ones on their way out. */
  loaded () {
    return new Map(this.client.torrents.filter(torrent => torrent.infoHash && !torrent.destroyed && !torrent._removal).map(torrent => [torrent.infoHash, torrent]))
  }

  /**
   * App start: the finished downloads the app names are listed from the summary at once, and loaded later.
   * @param {string[]} hashes
   */
  async restore (hashes) {
    const client = this.client
    const saved = (await client.torrentCache.getJSON(FINISHED_KEY)) || {}
    const loaded = this.loaded()
    const unknown = []
    for (const hash of Array.isArray(hashes) ? hashes : []) {
      if (loaded.has(hash)) continue
      const row = savedRow(saved[hash])
      if (row) this.rows.set(hash, row)
      else unknown.push(hash)
    }
    this.holdUntil = Date.now() + FIRST_LOAD_DELAY_MS
    // The list is on screen from here.
    client.reportActivity()
    // Not in the summary (the first start after an update, or the file was lost): read from the torrent's saved entry, once.
    for (const hash of unknown) {
      if (client.destroyed) return
      const cache = await client.torrentCache.get(hash)
      if (!cache?.infoHash || !(await client.torrentCache.exists(cache.name, client.folderOf(cache)))) {
        client.dispatch('untrack', hash)
        continue
      }
      const { done, wantedSize } = await client.savedStats(cache)
      // Not finished after all: it downloads the rest, as it always did.
      if (!done) client.addTorrent(cache, cache)
      else {
        this.rows.set(hash, savedRow({ name: cache.name, size: cache.length || 0, wantedSize, addedAt: Number(cache.cachedAt) || Date.now(), folder: client.folderOf(cache), paused: cache.paused, streamOnly: cache.streamOnly }))
        // Rows appear as they are read, a few at a time.
        client.reportSoon()
      }
    }
    // A download whose files are gone leaves the list, as it always did.
    const names = [...this.rows].filter(([hash]) => !unknown.includes(hash))
    for (let at = 0; at < names.length; at += 25) {
      await Promise.all(names.slice(at, at + 25).map(async ([hash, row]) => {
        if (await client.torrentCache.exists(row.name, row.folder)) return
        this.rows.delete(hash)
        client.dispatch('untrack', hash)
      }))
    }
    if (client.destroyed) return
    client.reportSoon()
    this.saveSoon()
    this.rebalance()
  }

  /**
   * Keep the rows true to the engine: a torrent that is seeding has a row, one that went back to downloading or into the player
   * has none. Called with every decision the worker makes about its torrents (`applySelectionAll`).
   */
  sync () {
    let changed = false
    for (const [hash, torrent] of this.loaded()) {
      const row = this.rows.get(hash)
      if (torrent.seeding) {
        const paused = torrent._userPaused ? 1 : 0
        const addedAt = Number(torrent._cachedAt) || Date.now()
        if (row && row.paused === paused && row.addedAt === addedAt) continue
        this.rows.set(hash, {
          name: torrent.name,
          size: torrent.length,
          wantedSize: row?.wantedSize ?? (torrent._wantedFileIndexes instanceof Set ? wantedProgress(torrent.files, torrent._wantedFileIndexes).size : torrent.length),
          addedAt,
          folder: String(torrent.path || ''),
          paused,
          streamOnly: torrent._streamOnly ? 1 : 0
        })
        changed = true
      } else if (row && !torrent._restoringFinished) {
        this.rows.delete(hash)
        changed = true
      }
    }
    if (changed) {
      this.saveSoon()
      this.rebalanceSoon()
    }
  }

  /**
   * Decide which finished downloads share. With a seeding limit of N, the N most recently added; without one, all of them.
   * One past the limit leaves the engine (its row and files stay); one within it is queued to load. A paused one is left as it is.
   */
  rebalance () {
    const client = this.client
    if (client.destroyed) return
    const limit = Number(client.settings.seedingLimit) > 0 ? Number(client.settings.seedingLimit) : Infinity
    const loaded = this.loaded()
    const ranked = [...this.rows].filter(([, row]) => !row.paused).sort((a, b) => b[1].addedAt - a[1].addedAt)
    const share = new Set(ranked.slice(0, limit).map(([hash]) => hash))
    for (const [hash, row] of ranked) {
      if (share.has(hash)) continue
      const torrent = loaded.get(hash)
      // "Persist Files" off and only ever played: past the limit it is deleted, as it always was. Anything else is kept.
      if (!client.keepsFiles({ _streamOnly: !!row.streamOnly })) {
        if (torrent) client.completeTorrent(torrent).catch(error => debug('Failed to discard a played release', error))
        else this.discard(hash).catch(error => debug('Failed to discard a played release', error))
      } else if (torrent?.seeding) this.shelve(torrent).catch(error => debug('Failed to unload a finished download', error))
    }
    this.queue = ranked.filter(([hash]) => share.has(hash) && !loaded.has(hash)).map(([hash]) => hash)
    this.pump()
  }

  rebalanceSoon () {
    if (this.rebalanceTimer) return
    this.rebalanceTimer = setTimeout(() => {
      this.rebalanceTimer = null
      this.rebalance()
    }, 50)
    this.rebalanceTimer.unref?.()
  }

  /** Load what is queued, one at a time and no faster than `loadsPerSecond`. */
  async pump () {
    if (this.pumping) return
    this.pumping = true
    let loadedAny = false
    try {
      while (!this.client.destroyed && this.queue.length) {
        const hold = this.holdUntil - Date.now()
        if (hold > 0) await sleep(hold)
        const hash = this.queue.shift()
        if (!hash) continue
        if (!this.rows.has(hash) || this.loaded().has(hash)) continue
        await this.load(hash).catch(error => debug('Failed to load a finished download', error))
        loadedAny = true
        // The pause comes after each load, so the rate holds however long a load takes.
        if (this.queue.length) await sleep(1_000 / this.loadsPerSecond)
      }
    } finally {
      this.pumping = false
      // The last of them is loaded: the app is told now, not with the next regular report.
      if (loadedAny) this.client.reportSoon()
    }
  }

  /** Load one finished download into the engine now. Resolves with its torrent once it is ready, or null. */
  async load (hash) {
    const client = this.client
    const cache = await client.torrentCache.get(hash)
    // A saved entry that cannot be read right now changes nothing: the download keeps its row and its files and is not shared
    // this time. Only the viewer takes a download off the list.
    if (!cache?.infoHash) {
      debug(`The saved entry of ${hash} could not be read; it stays listed and is not loaded`)
      return null
    }
    await client.addTorrent(cache, cache)
    return client.torrents.find(torrent => torrent.infoHash === hash && !torrent.destroyed) || null
  }

  /** Take a finished download out of the engine; its row and its files stay. */
  async shelve (torrent) {
    if (torrent._removal || torrent.destroyed) return
    await this.client.saveTorrent(torrent)
    await this.client.unloadTorrent(torrent)
    this.client.reportSoon()
  }

  /** Delete a release that was only played and is not loaded: its saved entry, its files, its row. */
  async discard (hash) {
    const client = this.client
    const row = this.rows.get(hash)
    const cache = await client.torrentCache.get(hash)
    this.remove(hash)
    await client.torrentCache.delete(hash)
    if (cache?.files) await removeTorrentFiles(row?.folder || client.folderOf(cache), cache.files)
    client.dispatch('untrack', hash)
  }

  /** The download is no longer a finished one in the list (removed, or stopped from seeding). */
  remove (hash) {
    if (!this.rows.delete(hash)) return
    this.queue = this.queue.filter(queued => queued !== hash)
    this.saveSoon()
    this.rebalanceSoon()
  }

  /** Pause or resume a finished download that is not loaded: remembered in its row, applied when it is loaded. */
  setPaused (hash, paused) {
    const row = this.rows.get(hash)
    if (!row || !!row.paused === !!paused) return
    row.paused = paused ? 1 : 0
    this.saveSoon()
    this.rebalanceSoon()
  }

  /**
   * The finished downloads as the app lists them, the newest first: a loaded one from the engine (`liveRow`), the others from
   * the summary, marked as not shared.
   * @param {(torrent: any) => object} liveRow
   */
  listRows (liveRow) {
    const seeding = new Map([...this.loaded()].filter(([, torrent]) => torrent.seeding))
    const rows = []
    // Seeding and not yet in the summary (it joins with the worker's next decision).
    for (const [hash, torrent] of seeding) if (!this.rows.has(hash)) rows.push(liveRow(torrent))
    for (const [hash, row] of [...this.rows].sort((a, b) => b[1].addedAt - a[1].addedAt)) {
      const torrent = seeding.get(hash)
      if (torrent) rows.push(liveRow(torrent))
      else {
        rows.push({
          infoHash: hash,
          name: row.name,
          size: row.size,
          seeding: true,
          progress: 1,
          numSeeders: 0,
          totalSeeders: 0,
          numLeechers: 0,
          totalLeechers: 0,
          numPeers: 0,
          downloadSpeed: 0,
          uploadSpeed: 0,
          magnetURI: `magnet:?xt=urn:btih:${hash}`,
          date: new Date(row.addedAt).toUTCString(),
          ratio: 0,
          eta: 0,
          paused: !!row.paused,
          stopped: true
        })
      }
    }
    return rows
  }

  saveSoon () {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.save()
    }, SAVE_DELAY_MS)
    this.saveTimer.unref?.()
  }

  save () {
    return this.client.torrentCache.set(FINISHED_KEY, Object.fromEntries(this.rows), false)
  }

  /** The worker is closing: nothing more is loaded, and the summary is written as it stands. */
  destroy () {
    this.queue = []
    clearTimeout(this.rebalanceTimer)
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      this.save()
    }
  }
}
