/**
 * Finding others with a release: trackers, their counts, and the DHT nodes kept for the next start.
 * A part of the engine (../webtorrent.js): `this` is the whole of it.
 */
import { hex2bin, arr2hex, text2arr } from 'uint8-util'
import { stringifyQuery, errorToString } from '@client/lib/util.js'
import { sleep, isValidNumber } from '@/modules/util.js'
import { TRACKER_ATTEMPT_MS, TRACKER_OUTAGE_COOLDOWN_MS, trackerHealth, trackerKey } from '@/modules/seasonal/grab/trackerHealth.js'
import Debug from 'debug'

const debug = Debug('torrent:worker')

/** Cache key holding the DHT routing table carried between sessions. */
const DHT_CACHE_KEY = 'dht-nodes.json'

/** Cap on persisted DHT nodes. The table refills itself, so this only needs to be enough to skip a cold bootstrap. */
const DHT_CACHE_LIMIT = 500

/** @template {new (...args: any[]) => any} T @param {T} Base */
export const withTrackers = (Base) => class extends Base {
  /** Say, a while after a play began, when nobody or hardly anybody has the release. @param {import('webtorrent').Torrent} torrent */
  watchAvailability (torrent) {
    clearTimeout(torrent._availabilityTimer)
    this.timeouts.delete(torrent._availabilityTimer)
    const timeout = torrent._availabilityTimer = setTimeout(() => {
      this.timeouts.delete(timeout)
      const seeders = torrent?.wires?.filter(wire => wire.isSeeder)?.length
      if (!this.destroyed && !torrent.destroyed && torrent.current && !torrent.progress && !torrent.ready && torrent.numPeers === 0 && this.networking !== 'offline') this.dispatchError('Nobody who has this file is online. Choose another one.')
      else if (!this.destroyed && !torrent.destroyed && torrent.current && !this.wantedDone(torrent) && torrent.progress < .95 && isValidNumber(seeders) && seeders < 5 && isValidNumber(torrent.numPeers) && torrent.numPeers < 25 && this.networking !== 'offline') this.dispatch('info', 'Availability Warning! This release is poorly seeded and likely will have playback issues such as buffering!')
    }, 30_000)
    this.timeouts.add(timeout)
    timeout.unref?.()
  }

  /**
   * A peer that connects to a torrent that takes none (paused by the viewer, held behind a priority, past the seeding limit)
   * is turned away without an error. WebTorrent turns it away by destroying it and then still finishes its encrypted handshake,
   * and that handshake reads the torrent the destroyed peer no longer has: an uncaught TypeError in the worker for every such
   * connection (webtorrent/lib/conn-pool.js `onCryptoInfoHash`, lib/peer.js `handshake`). Marked as having sent its handshake
   * before it is destroyed, the peer sends nothing more.
   * @param {import('webtorrent').Torrent} torrent
   */
  turnPeersAwayQuietly (torrent) {
    if (!torrent || torrent._turnsPeersAwayQuietly || typeof torrent._addIncomingPeer !== 'function') return
    torrent._turnsPeersAwayQuietly = true
    const addIncomingPeer = torrent._addIncomingPeer.bind(torrent)
    torrent._addIncomingPeer = (peer) => {
      if (peer && (torrent.destroyed || torrent.paused)) peer.sentHandshake = true
      return addIncomingPeer(peer)
    }
  }

  /**
   * Binds an HTTP tracker client to the given torrent to update seeder/leecher counts.
   * Overrides the torrent's `destroy` method to ensure the tracker client is cleaned up.
   *
   * @param {import('webtorrent').Torrent} torrent - Torrent to bind the tracker to.
   */
  bindTracker(torrent) {
    if (!torrent?.infoHash || torrent.destroyed || torrent._trackerBound) return
    torrent._trackerBound = true
    const onUpdate = (data) => {
      // Only update if it's a new/better tracker report, typically it will lean toward favoring a specific url and sticking with it.
      if (!torrent.trackerUrl || (torrent.trackerUrl === data.announce) || (torrent.seeders <= data.complete)) {
        torrent.seeders = data.complete
        torrent.leechers = data.incomplete
        torrent.trackerUrl = data.announce
        this.finished.noteSeeders(torrent)
        debug(`Updated seeders and leechers:`, JSON.stringify({ name: torrent.name, infoHash: torrent.infoHash, seeders: torrent.seeders, leechers: torrent.leechers, trackerUrl: torrent.trackerUrl, complete: data.complete, incomplete: data.incomplete }))
      }
    }
    // The torrent's own tracker client already announces it; the counts are read off its answers. A second client here sent
    // every announce twice. The torrent replaces its client when its port changes, so the listener follows it.
    const listen = () => {
      const client = torrent.discovery?.tracker
      if (!client || client === torrent.tracker) return
      torrent.tracker = client
      client.on('update', onUpdate)
    }
    listen()
    torrent.on('trackerAnnounce', listen)
    debug(`Successfully bound tracker:`, { name: torrent.name, infoHash: torrent.infoHash })
  }

  /**
   * Performs a tracker scrape request for one or more info hashes.
   * Used to retrieve current seeder/leecher counts from trackers.
   * TODO: Rework this, it works but is not very good and prone to hanging...
   *
   * @param {{id: string, infoHashes: string[]}} opts - Scrape request containing ID and info hashes.
   * @returns {Promise<{id: string, result: object[]}>} Scrape results keyed by info hash.
   */
  async _scrape({ id, infoHashes }) {
    // A tracker that keeps missing its deadline is skipped for a while (trackerHealth.js): said once, here and in the log.
    trackerHealth.onOutage ||= (host) => {
      const minutes = Math.round(TRACKER_OUTAGE_COOLDOWN_MS / 60_000)
      debug(`Tracker ${host} is not answering seeder checks; skipped for ${minutes} min`)
      this.dispatch('warn', `Tracker ${host} is not answering, so its seeder counts are unknown for the next ${minutes} minutes.`)
    }
    debug(`Scraping ${infoHashes.length} hashes, id: ${id}`)
    const MAX_ANNOUNCE_LENGTH = 1300 // it's likely 2048, but let's undercut it
    const RATE_LIMIT = 200 // ms
    const ANNOUNCE_LENGTH = this.tracker.scrapeUrl.length
    let batch = []
    let currentLength = ANNOUNCE_LENGTH // fuzz the size a little so we don't always request the same amt of hashes
    const results = []
    const scrape = async () => {
      if (results.length) await sleep(RATE_LIMIT)
      // Never a wait: an open breaker skips the tracker, and an unanswered batch ends at the attempt deadline (counts unknown).
      if (trackerHealth.skip(this.tracker.scrapeUrl)) { batch = []; currentLength = ANNOUNCE_LENGTH; return }
      const result = await new Promise(resolve => {
        let settled = false
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          debug(`Scrape of ${trackerKey(this.tracker.scrapeUrl)} missed its ${TRACKER_ATTEMPT_MS / 1000} s deadline`)
          trackerHealth.note(this.tracker.scrapeUrl, false)
          resolve([])
        }, TRACKER_ATTEMPT_MS)
        this.tracker._request(this.tracker.scrapeUrl, { info_hash: batch }, (err, data) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          trackerHealth.note(this.tracker.scrapeUrl, !err)
          if (err) {
            const error = errorToString(err)
            debug('Failed to scrape: ' + error)
            this.dispatch('warn', `Failed to update seeder counts: ${error}`)
            return resolve([])
          }
          const { files } = data
          const result = []
          debug(`Scraped ${Object.keys(files || {}).length} hashes, id: ${id}`)
          for (const [key, data] of Object.entries(files || {})) result.push({ hash: key.length !== 40 ? arr2hex(text2arr(key)) : key, ...data })
          resolve(result)
        })
      })
      results.push(...result)
      batch = []
      currentLength = ANNOUNCE_LENGTH
    }

    for (const infoHash of infoHashes.sort(() => 0.5 - Math.random()).map(infoHash => hex2bin(infoHash))) {
      const qsLength = stringifyQuery({ info_hash: infoHash }).length + 1 // qs length + 1 for the & or ? separator
      if (currentLength + qsLength > MAX_ANNOUNCE_LENGTH) await scrape()
      batch.push(infoHash)
      currentLength += qsLength
    }
    if (batch.length) await scrape()
    debug(`Scraped ${results.length} hashes, id: ${id}`)

    this.dispatch('scrape_done', { id, result: results })
    return { id, result: results }
  }

  /**
   * Restore the DHT routing table saved by a previous session.
   *
   * `bittorrent-dht` bootstraps from the public routers on every launch, so the first 30-60s of
   * a session has no usable routing table — exactly the window in which a torrent whose trackers
   * are dead or missing needs one. libtorrent (qBittorrent) sidesteps this by persisting its
   * table to disk and reloading it at startup, which is why it resolves an infohash seconds
   * after launch. Do the same.
   */
  async restoreDHT() {
    if (!this.dht) return
    try {
      const nodes = await this.torrentCache.getJSON(DHT_CACHE_KEY)
      if (!Array.isArray(nodes)) return
      // Entries are stored without node ids, so addNode pings each one and keeps only the
      // ones that answer — nodes that went offline since last run drop themselves.
      for (const node of nodes.slice(0, DHT_CACHE_LIMIT)) {
        if (typeof node?.host === 'string' && Number.isInteger(node?.port)) this.dht.addNode({ host: node.host, port: node.port })
      }
      debug(`Restored ${nodes.length} DHT nodes from cache`)
    } catch (error) {
      debug('Failed to restore DHT nodes:', error)
    }
  }

  /** Writes the current DHT routing table to the cache for the next session to reload. */
  async saveDHT() {
    if (!this.dht) return
    try {
      const nodes = (this.dht.toJSON?.()?.nodes || []).slice(0, DHT_CACHE_LIMIT)
      if (!nodes.length) return
      await this.torrentCache.set(DHT_CACHE_KEY, nodes, false)
      debug(`Saved ${nodes.length} DHT nodes to cache`)
    } catch (error) {
      debug('Failed to save DHT nodes:', error)
    }
  }
}
