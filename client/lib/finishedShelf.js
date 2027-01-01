import Debug from 'debug'
import { wantedProgress } from '@/modules/torrentSelection.js'
import { placeState, readSavedEntry } from '@client/lib/placeState.js'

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
/**
 * With a seeding limit, which finished downloads keep sharing (owner 2026-11-10: the rarest, "this could work"; before, the
 * newest): the ones the fewest others share, the newest first among equals. Against flipping downloads in and out:
 * - a download that is sharing gives its place only to one with at least SWAP_MARGIN fewer others sharing it. A tracker's count
 *   moves by one or two between two answers with nothing really changing, and each swap costs a load and a round of announces;
 * - a changed count alone re-makes the choice at most once in RERANK_MIN_MS. Anything the viewer does (a download finishing,
 *   pausing, removing, a changed limit) re-makes it at once, as before, under the same margin.
 */
export const SWAP_MARGIN = 2
export const RERANK_MIN_MS = 10 * 60_000
/** A download nobody has counted counts as rare: it goes after the ones known to have fewer than this many others, before the rest. */
export const UNKNOWN_COUNTS_AS = 5
/** A count this old says nothing any more (a download that is not loaded is not counted again): it is unknown. */
const COUNT_STALE_MS = 7 * 24 * 60 * 60_000

/**
 * How many others share a download, as far as the engine can tell: what a tracker counted as complete, less this app (a tracker
 * counts it too once the download is whole), or the complete ones connected right now if that is more. Null when neither says.
 */
function othersSharing (torrent) {
  const tracked = torrent.trackerUrl && Number.isFinite(torrent.seeders) ? Math.max(0, torrent.seeders - (torrent.done ? 1 : 0)) : null
  const connected = torrent.wires?.filter(wire => wire.isSeeder).length || 0
  return tracked == null && !connected ? null : Math.max(tracked ?? 0, connected)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms).unref?.())

/** A finished row whose files' folder cannot be reached at this start: marked for this run only (never saved as such). */
const awayRow = (away, row) => (row && away ? { ...row, away: true } : row)

/** A row of the summary as saved, or null when it is not one. */
function savedRow (raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name || typeof raw.folder !== 'string') return null
  const size = Number(raw.size)
  const addedAt = Number(raw.addedAt)
  if (!Number.isFinite(size) || size < 0 || !Number.isFinite(addedAt)) return null
  const wantedSize = Number(raw.wantedSize)
  const seeders = Number(raw.seeders)
  return {
    // How many others shared it when it was last counted, and when; null while nobody has counted.
    seeders: raw.seeders != null && Number.isInteger(seeders) && seeders >= 0 ? seeders : null,
    seedersAt: Number(raw.seedersAt) || 0,
    name: raw.name,
    size,
    wantedSize: Number.isFinite(wantedSize) && wantedSize >= 0 ? wantedSize : size,
    addedAt,
    folder: raw.folder,
    paused: raw.paused ? 1 : 0,
    streamOnly: raw.streamOnly ? 1 : 0,
    ...(raw.private ? { private: 1 } : {})
  }
}

/**
 * The finished downloads, loaded into the engine or not.
 *
 * A finished download costs nothing until it is shared: its row in the app's list comes from a one-line summary (name, size, when
 * it was added, folder), saved in one small file, so the list is on screen at start without reading any torrent's saved entry.
 * Loading into the engine happens afterwards, a few a second, and only for the ones that share: with a seeding limit of N the N
 * that the fewest others share (`rebalance`). The others keep their row and their files, are never loaded and announce
 * nothing. Playing one, resuming it, removing it or queuing more of its pack loads it then.
 */
export default class FinishedShelf {
  /** @param {any} client the torrent worker */
  constructor (client) {
    this.client = client
    /** @type {Map<string, ReturnType<typeof savedRow>>} every finished download by info hash */
    this.rows = new Map()
    /** What the summary says of downloads the present account does not name: it is one file for all accounts. @type {Map<string, ReturnType<typeof savedRow>>} */
    this.ofOthers = new Map()
    this.isRead = false
    this.readTries = 0
    /** @type {string[]} hashes waiting to be loaded, the newest first */
    this.queue = []
    this.pumping = false
    this.holdUntil = 0
    this.loadsPerSecond = FINISHED_LOADS_PER_SECOND
    this.saveTimer = null
    this.rebalanceTimer = null
    /** @type {Set<string>} the downloads chosen to share at the last choice (loaded or still queued to load) */
    this.shared = new Set()
    /** @type {Set<string>} hashes the viewer explicitly resumed in this session (kept sharing under a seeding limit) */
    this.pinned = new Set()
    this.lastCountRerank = -Infinity
    /** The clock of the two time rules above (a test gives its own). */
    this.now = () => Date.now()
  }

  /** Keep a manually resumed finished download inside the active sharing set for this session. */
  pin (hash) {
    if (hash) this.pinned.add(hash)
  }

  /** Unpin a download (when paused or removed). */
  unpin (hash) {
    if (hash) this.pinned.delete(hash)
  }

  /** How many others share this row's download, for the choice: its last count, or UNKNOWN_COUNTS_AS when none or an old one. */
  othersOf (row) {
    return row.seeders == null || this.now() - row.seedersAt > COUNT_STALE_MS ? UNKNOWN_COUNTS_AS : row.seeders
  }

  /**
   * A tracker answered about a torrent, or its connections say something new: a finished download's count is kept in its row.
   * With a limit set, a changed count re-makes the choice of what shares, at most once in RERANK_MIN_MS.
   */
  noteSeeders (torrent) {
    const row = this.rows.get(torrent?.infoHash)
    const others = row && torrent.seeding ? othersSharing(torrent) : null
    if (others == null) return
    const changed = row.seeders !== others
    row.seeders = others
    row.seedersAt = this.now()
    if (!changed) return
    this.saveSoon()
    if (!(Number(this.client.settings.seedingLimit) > 0) || this.now() - this.lastCountRerank < RERANK_MIN_MS) return
    this.lastCountRerank = this.now()
    this.rebalanceSoon()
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
    await this.readSaved()
    const loaded = this.loaded()
    const unknown = []
    for (const hash of Array.isArray(hashes) ? hashes : []) {
      if (loaded.has(hash)) continue
      const row = this.ofOthers.get(hash)
      if (row) {
        this.ofOthers.delete(hash)
        this.rows.set(hash, row)
      } else if (!this.rows.has(hash)) unknown.push(hash)
    }
    this.holdUntil = Date.now() + FIRST_LOAD_DELAY_MS
    // The list is on screen from here.
    client.reportActivity()
    // Not in the summary (the first start after an update, or the file was lost): read from the torrent's saved entry, once.
    for (const hash of unknown) {
      if (client.destroyed) return
      const { entry: cache, state } = await (client.savedEntry?.(hash) ?? readSavedEntry(client.torrentCache, hash))
      if (!cache) {
        // No saved entry because its folder cannot be reached (placeState.js): kept, asked again at the next start.
        const kept = await client.torboxRow?.(hash)
        if (kept) client.listCompleted(kept)
        else if ((client.orHeld?.(state) ?? state) !== 'gone') client.noteAway?.(hash, client.orHeld?.(state) ?? state)
        else client.dispatch('untrack', hash)
        continue
      }
      const files = await placeState(client.folderOf(cache), cache.name, { roots: client.downloadRoots?.() })
      if (files === 'gone') {
        client.dispatch('untrack', hash)
        continue
      }
      const { stats, done, verified, wantedSize } = await client.savedStats(cache)
      // Not finished after all: download the rest unless Download Server is active in server-only mode.
      if (!done && files === 'there') {
        if (client._relayDisallowsDirectP2p?.()) {
          // Keep it listed as paused & incomplete instead of recording a 100%-complete shelf row.
          if (stats) client.listCompleted?.({ ...stats, paused: true, missing_pieces: !verified, incomplete: true })
          client.reportSoon()
        } else {
          client.addTorrent(cache, cache)
        }
      } else if (!done) client.noteAway?.(hash)
      else {
        this.rows.set(hash, awayRow(files === 'away', savedRow({ name: cache.name, size: cache.length || 0, wantedSize, addedAt: Number(cache.cachedAt) || Date.now(), folder: client.folderOf(cache), paused: cache.paused, streamOnly: cache.streamOnly, private: cache.private })))
        // Rows appear as they are read, a few at a time.
        client.reportSoon()
      }
    }
    // A download whose files are gone leaves the list, as it always did. One whose folder cannot be reached keeps its row.
    const names = [...this.rows].filter(([hash]) => !unknown.includes(hash))
    for (let at = 0; at < names.length; at += 25) {
      await Promise.all(names.slice(at, at + 25).map(async ([hash, row]) => {
        const files = await placeState(row.folder, row.name, { roots: client.downloadRoots?.() })
        if (files === 'there') {
          // If Smart Storage Cleanup or Remote Delete removed every video file inside a batch folder
          // leaving an empty directory behind, untrack the dead shelf row instead of keeping it forever.
          const cache = await client.torrentCache?.get?.(hash).catch(() => null)
          if (cache?.infoHash) {
            const saved = await client.savedStats?.(cache).catch(() => null)
            if (saved && !saved.verified && !saved.done) {
              const allFiles = Array.isArray(cache.files) ? cache.files : []
              const anyPresent = (await Promise.all(allFiles.map((f) => placeState(row.folder, f?.path || f?.name || '', { roots: client.downloadRoots?.() })))).some((st) => st === 'there' || st === 'away')
              if (allFiles.length && !anyPresent) {
                this.rows.delete(hash)
                client.dispatch('untrack', hash)
              }
            }
          }
          return
        }
        if (files === 'away') {
          row.away = true
          return
        }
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
      this.ofOthers.delete(hash) // what the engine has of it is newer
      if (torrent.seeding) {
        const paused = torrent._userPaused ? 1 : 0
        const addedAt = Number(torrent._cachedAt) || Date.now()
        const wantedSize = torrent._wantedFileIndexes instanceof Set
          ? wantedProgress(torrent.files, torrent._wantedFileIndexes, { broughtIn: torrent._broughtInFileIndexes }).size
          : torrent.length
        const folder = String(torrent.path || '')
        const streamOnly = torrent._streamOnly ? 1 : 0
        if (row && row.paused === paused && row.addedAt === addedAt && row.wantedSize === wantedSize && row.folder === folder && row.streamOnly === streamOnly && !!row.private === !!torrent.private) continue
        const others = othersSharing(torrent)
        this.rows.set(hash, {
          seeders: others ?? row?.seeders ?? null,
          seedersAt: others != null ? this.now() : (row?.seedersAt || 0),
          name: torrent.name,
          size: torrent.length,
          wantedSize,
          addedAt,
          folder,
          paused,
          streamOnly,
          ...(torrent.private ? { private: 1 } : {})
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
   * Decide which finished downloads share. Without a seeding limit, all of them. With a limit of N, the N that the fewest
   * others share, the newest first among equals; the ones sharing now keep their place unless another is rarer by SWAP_MARGIN.
   * One past the limit leaves the engine (its row and files stay); one within it is queued to load. A paused one is left as it is.
   */
  rebalance () {
    const client = this.client
    if (client.destroyed) return
    if (client._relayDisallowsDirectP2p?.()) {
      this.shared = new Set()
      this.queue = []
      const loaded = this.loaded()
      for (const [, torrent] of loaded) {
        if (torrent?.seeding) this.shelve(torrent).catch(error => debug('Failed to unload a finished download', error))
      }
      return
    }
    const limit = Number(client.settings.seedingLimit) > 0 ? Number(client.settings.seedingLimit) : Infinity
    const loaded = this.loaded()
    // A download whose folder cannot be reached is not loaded: there is nothing of it to share until it can.
    const ranked = [...this.rows].filter(([, row]) => !row.paused && !row.away).sort((a, b) => b[1].addedAt - a[1].addedAt)
    const share = new Set(limit === Infinity ? ranked.map(([hash]) => hash) : this.rarest(ranked, limit, loaded))
    this.shared = share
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

  /**
   * The N downloads to share under a limit. @param {Array<[string, any]>} ranked the unpaused rows, the newest first
   * @param {number} limit @param {Map<string, any>} loaded @returns {string[]} their hashes
   */
  rarest (ranked, limit, loaded) {
    const isPinned = ([hash]) => this.pinned.has(hash)
    const others = ([, row]) => this.othersOf(row)
    // Manually resumed torrents stay pinned ahead of automated rarest picks; among the rest, fewest others first.
    const rarestFirst = (a, b) => (isPinned(b) ? 1 : 0) - (isPinned(a) ? 1 : 0) || others(a) - others(b)
    // Sharing now: chosen at the last choice, or in the engine sharing (one that just finished joins here), or manually resumed.
    const inside = ranked.filter(([hash]) => this.pinned.has(hash) || this.shared.has(hash) || loaded.get(hash)?.seeding).sort(rarestFirst)
    let outside = ranked.filter(entry => !inside.includes(entry)).sort(rarestFirst)
    // Too many (a download finished, the limit came down): the ones the most others share leave (pinned stay).
    while (inside.length > limit) outside.push(inside.pop())
    outside = outside.sort((a, b) => b[1].addedAt - a[1].addedAt).sort(rarestFirst)
    // Room: the rarest of the rest join.
    while (inside.length < limit && outside.length) inside.push(outside.shift())
    inside.sort((a, b) => b[1].addedAt - a[1].addedAt).sort(rarestFirst)
    // A place changes hands only for a clear difference (never evict a manually resumed pin).
    while (outside.length && inside.length && !isPinned(inside[inside.length - 1]) && (isPinned(outside[0]) || others(outside[0]) + SWAP_MARGIN <= others(inside[inside.length - 1]))) {
      outside.push(inside.pop())
      inside.push(outside.shift())
      inside.sort((a, b) => b[1].addedAt - a[1].addedAt).sort(rarestFirst)
      outside.sort((a, b) => b[1].addedAt - a[1].addedAt).sort(rarestFirst)
    }
    return inside.map(([hash]) => hash)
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
        await Promise.race([
          this.load(hash),
          new Promise((resolve) => {
            const t = setTimeout(resolve, 60_000)
            t.unref?.()
          })
        ]).catch(error => debug('Failed to load a finished download', error))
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

  /** Another program holds its files, so nothing can be read of it: it leaves the engine, and its row and its saved entry stay as they are until the next start. */
  async setAway (torrent) {
    const row = this.rows.get(torrent.infoHash)
    if (row) row.away = 'held'
    await this.client.unloadTorrent(torrent)
    this.client.reportSoon()
  }

  /** Take a finished download out of the engine; its row and its files stay. */
  async shelve (torrent) {
    if (torrent._removal || torrent.destroyed) return
    await this.client.saveTorrent(torrent)
    if (torrent._removal || torrent.destroyed || !torrent.seeding || torrent.current || torrent.staging) return
    await this.client.unloadTorrent(torrent)
    this.client.reportSoon()
  }

  /** Delete a release that was only played and is not loaded: its saved entry, the files it wrote itself, its row. */
  async discard (hash) {
    const client = this.client
    const row = this.rows.get(hash)
    if (!row) return
    this.remove(hash)
    const cache = await client.torrentCache.get(hash)
    if (this.loaded().has(hash)) return
    if (await client.leavesUnfinished?.(hash)) return void await client.keepStopped(hash)
    await client.torrentCache.delete(hash)
    const isKept = cache?.files && await client.discardFiles(hash, row.folder || client.folderOf(cache), cache.files, cache.madeFileIndexes)
    if (!isKept) client.dispatch('untrack', hash)
  }

  /** The download is no longer a finished one in the list (removed, or stopped from seeding). */
  remove (hash) {
    const isSaved = this.ofOthers.delete(hash)
    if (!this.rows.delete(hash) && !isSaved) return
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
          folder: row.folder,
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
          addedAt: row.addedAt,
          date: new Date(row.addedAt).toUTCString(),
          ratio: 0,
          eta: 0,
          paused: !!row.paused,
          stopped: true,
          // Not shared because the limit's places went to rarer downloads (the card says so); a paused one or server-only mode is not.
          stoppedByLimit: !this.client._relayDisallowsDirectP2p?.() && !row.paused && !row.away && !this.shared.has(hash) && Number(this.client.settings.seedingLimit) > 0,
          ...(row.away ? { away: row.away } : {})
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

  /** The summary as it was left, once. @returns {Promise<boolean>} whether it is known: false while another program has the file */
  async readSaved () {
    if (this.isRead) return true
    const { torrentCache } = this.client
    const saved = await torrentCache.getJSON(FINISHED_KEY)
    if (this.isRead) return true
    // One that stays unreadable is no summary any more.
    if (!saved && ++this.readTries < 5 && await torrentCache.exists?.(FINISHED_KEY)) return false
    this.isRead = true
    for (const [hash, raw] of Object.entries(saved || {})) {
      const row = savedRow(raw)
      if (row && !this.rows.has(hash)) this.ofOthers.set(hash, row)
    }
    return true
  }

  async save () {
    if (!await this.readSaved()) return void (this.client.destroyed || this.client._destroying || this.saveSoon())
    return this.client.torrentCache.set(FINISHED_KEY, Object.fromEntries([...this.ofOthers, ...this.rows]), false)
  }

  /** The worker is closing: nothing more is loaded, and the summary is written as it stands. */
  destroy () {
    this.queue = []
    clearTimeout(this.rebalanceTimer)
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      return this.save()
    }
    return Promise.resolve()
  }
}
