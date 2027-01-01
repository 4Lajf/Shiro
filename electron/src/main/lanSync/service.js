/**
 * Zero-config LAN Library Sync service (Electron main process & Node).
 *
 * Automatically discovers Shiro devices on the same local network via UDP multicast + subnet broadcast
 * (port 41236) and syncs ONLY library data (offline library entries, episode progress in episodes and
 * minutes/seconds, notes, deletions, clears, progress resets) over UDP deltas and ephemeral-port
 * private-LAN HTTP snapshots.
 *
 * App settings, themes, folders, and OAuth tokens are NEVER broadcast or accepted.
 */
import dgram from 'node:dgram'
import http from 'node:http'
import os from 'node:os'
import crypto from 'node:crypto'
import { readJsonBody as readJsonBodyShared } from '../lib/httpServer.js'
import {
  LAN_SYNC_PORT,
  LAN_SYNC_MULTICAST,
  LAN_SYNC_MAGIC,
  MAX_UDP_PACKET_BYTES,
  MAX_SNAPSHOT_BYTES,
  isPrivateLanOrLoopback,
  normalizePeerIp,
  sanitizeLibrarySyncPayload,
  emptyLibrarySyncSnapshot,
  mergeLibrarySyncPayloads,
  parseLanSyncPacket
} from '../../../../common/modules/lanSync/protocol.js'

const PEER_TTL_MS = 95_000
const HEARTBEAT_MS = 30_000
const SEEN_PACKETS_MAX = 256

function computeBroadcastAddresses () {
  const targets = new Set(['255.255.255.255'])
  try {
    const ifaces = os.networkInterfaces()
    for (const list of Object.values(ifaces)) {
      for (const info of list || []) {
        if (!info || info.internal || info.family !== 'IPv4' || !info.address || !info.netmask) continue
        const ipParts = info.address.split('.').map(Number)
        const maskParts = info.netmask.split('.').map(Number)
        if (ipParts.length !== 4 || maskParts.length !== 4) continue
        const bcast = ipParts.map((p, i) => (p & maskParts[i]) | (~maskParts[i] & 0xFF)).join('.')
        targets.add(bcast)
      }
    }
  } catch {}
  return [...targets]
}

function listLocalIpv4Addresses () {
  const addrs = []
  try {
    const ifaces = os.networkInterfaces()
    for (const list of Object.values(ifaces)) {
      for (const info of list || []) {
        if (!info || info.family !== 'IPv4' || !info.address) continue
        addrs.push(info.address)
      }
    }
  } catch {}
  return addrs
}

/**
 * Create a LAN Library Sync peer service.
 * @param {{
 *   port?: number,
 *   multicastAddress?: string,
 *   deviceId?: string,
 *   deviceName?: string,
 *   deviceKind?: 'desktop' | 'mobile' | 'tv',
 *   onRemoteUpdate?: (payload: any, peer?: any) => void,
 *   onPeersChange?: (peers: any[]) => void,
 *   log?: (...args: any[]) => void
 * }} [opts]
 */
export function createLanSyncService (opts = {}) {
  const udpPort = Number(opts.port) || LAN_SYNC_PORT
  const multicastAddress = typeof opts.multicastAddress === 'string' && opts.multicastAddress.trim()
    ? opts.multicastAddress.trim()
    : LAN_SYNC_MULTICAST
  const log = opts.log || (() => {})

  let deviceId = String(opts.deviceId || `dev-${crypto.randomBytes(6).toString('hex')}`).trim().slice(0, 80)
  let deviceName = String(opts.deviceName || os.hostname() || 'Shiro PC').trim().slice(0, 80)
  let deviceKind = ['desktop', 'mobile', 'tv'].includes(opts.deviceKind) ? opts.deviceKind : 'desktop'

  let running = false
  let syncPort = 0
  let revision = 0
  let lastBroadcastRevision = 0
  let snapshot = emptyLibrarySyncSnapshot()
  /** @type {http.Server | null} */
  let httpServer = null
  /** @type {dgram.Socket | null} */
  let udpSocket = null
  let heartbeatTimer = null

  /** @type {Map<string, { deviceId: string, deviceName: string, deviceKind: string, ip: string, syncPort: number, revision: number, lastSeenAt: number, lastSyncedRevision: number }>} */
  const peers = new Map()
  const inFlightPulls = new Set()
  const seenPacketIds = new Set()
  const seenPacketQueue = []

  function markPacketSeen (packetId) {
    if (!packetId) return false
    if (seenPacketIds.has(packetId)) return true
    seenPacketIds.add(packetId)
    seenPacketQueue.push(packetId)
    if (seenPacketQueue.length > SEEN_PACKETS_MAX) {
      const oldest = seenPacketQueue.shift()
      if (oldest) seenPacketIds.delete(oldest)
    }
    return false
  }

  function listPeers () {
    const now = Date.now()
    let pruned = false
    for (const [id, p] of peers.entries()) {
      if (now - p.lastSeenAt > PEER_TTL_MS) {
        peers.delete(id)
        pruned = true
      }
    }
    const list = [...peers.values()].map((p) => ({
      deviceId: p.deviceId,
      deviceName: p.deviceName,
      deviceKind: p.deviceKind,
      ip: p.ip,
      syncPort: p.syncPort,
      lastSeenAt: p.lastSeenAt
    }))
    if (pruned) {
      try { opts.onPeersChange?.(list) } catch {}
    }
    return list
  }

  function emitPeers () {
    try { opts.onPeersChange?.(listPeers()) } catch {}
  }

  const readJsonBody = (req, maxBytes = MAX_SNAPSHOT_BYTES) => readJsonBodyShared(req, maxBytes, 'Invalid JSON')

  function sendJson (res, statusCode, body) {
    const json = JSON.stringify(body)
    res.writeHead(statusCode, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(json),
      'cache-control': 'no-store'
    })
    res.end(json)
  }

  async function handleHttpRequest (req, res) {
    try {
      const remoteIp = normalizePeerIp(req.socket?.remoteAddress || '')
      if (!isPrivateLanOrLoopback(remoteIp)) {
        return sendJson(res, 403, { ok: false, error: 'LAN access only' })
      }
      // Reject browser-originated cross-site requests (CSRF defense): native Shiro peers never send Origin/Sec-Fetch-Site.
      if (req.headers?.origin || req.headers?.['sec-fetch-site']) {
        return sendJson(res, 403, { ok: false, error: 'Browser requests are not allowed' })
      }
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method === 'GET' && urlObj.pathname === '/lansync/v1/snapshot') {
        lastBroadcastRevision = Math.max(lastBroadcastRevision, revision)
        return sendJson(res, 200, {
          ok: true,
          magic: LAN_SYNC_MAGIC,
          deviceId,
          deviceName,
          deviceKind,
          revision,
          snapshot
        })
      }
      if (req.method === 'POST' && urlObj.pathname === '/lansync/v1/merge') {
        const ct = String(req.headers?.['content-type'] || '').toLowerCase()
        if (!ct.includes('application/json')) {
          return sendJson(res, 415, { ok: false, error: 'JSON content-type required' })
        }
        const body = await readJsonBody(req, MAX_SNAPSHOT_BYTES)
        const senderId = typeof body?.deviceId === 'string' ? body.deviceId.trim().slice(0, 80) : ''
        if (senderId && senderId === deviceId) {
          return sendJson(res, 200, { ok: true, revision, snapshot })
        }
        const incoming = sanitizeLibrarySyncPayload(body?.snapshot)
        if (incoming) {
          const merged = mergeLibrarySyncPayloads(snapshot, incoming)
          if (merged.changed) {
            snapshot = merged.snapshot
            revision = Math.max(Date.now(), revision + 1)
            try { opts.onRemoteUpdate?.(merged.guardedIncoming || merged.snapshot, { deviceId: senderId, ip: remoteIp }) } catch {}
          }
        }
        lastBroadcastRevision = Math.max(lastBroadcastRevision, revision)
        return sendJson(res, 200, {
          ok: true,
          magic: LAN_SYNC_MAGIC,
          deviceId,
          deviceName,
          deviceKind,
          revision,
          snapshot
        })
      }
      return sendJson(res, 404, { ok: false, error: 'not found' })
    } catch (err) {
      return sendJson(res, Number(err?.status) || 500, { ok: false, error: String(err?.message || err) })
    }
  }

  function sendUdpBuffer (buf, unicastTarget = null) {
    if (!udpSocket || !running) return
    if (unicastTarget) {
      try { udpSocket.send(buf, udpPort, unicastTarget, () => {}) } catch {}
      return
    }
    try { udpSocket.send(buf, udpPort, multicastAddress, () => {}) } catch {}
    for (const addr of computeBroadcastAddresses()) {
      try { udpSocket.send(buf, udpPort, addr, () => {}) } catch {}
    }
  }

  function makePacket (type, extra = {}) {
    const packetId = crypto.randomBytes(6).toString('hex')
    markPacketSeen(packetId)
    return {
      magic: LAN_SYNC_MAGIC,
      type,
      packetId,
      deviceId,
      deviceName,
      deviceKind,
      syncPort,
      revision,
      ...extra
    }
  }

  function broadcastAnnounce (type = 'announce', unicastIp = null) {
    if (!running || !udpSocket) return
    lastBroadcastRevision = Math.max(lastBroadcastRevision, revision)
    const pkt = makePacket(type)
    const buf = Buffer.from(JSON.stringify(pkt), 'utf8')
    sendUdpBuffer(buf, unicastIp)
  }

  async function pullSnapshotFromPeer (peer) {
    if (!running || !peer?.ip || !peer?.syncPort || !isPrivateLanOrLoopback(peer.ip)) return
    const pullKey = `${peer.deviceId}`
    if (inFlightPulls.has(pullKey)) return
    inFlightPulls.add(pullKey)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6_000)
    timer.unref?.()
    try {
      const hostForUrl = peer.ip.includes(':') && !peer.ip.startsWith('[') ? `[${peer.ip.split('%')[0]}]` : peer.ip
      const targetUrl = `http://${hostForUrl}:${peer.syncPort}/lansync/v1/merge`
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          magic: LAN_SYNC_MAGIC,
          deviceId,
          deviceName,
          deviceKind,
          revision,
          snapshot
        }),
        redirect: 'error',
        signal: controller.signal
      })
      if (!res.ok) return
      const data = await res.json().catch(() => null)
      if (!data?.ok) return
      const peerRev = Math.max(0, Math.floor(Number(data.revision) || 0))
      const livePeer = peers.get(peer.deviceId)
      if (livePeer) {
        livePeer.lastSeenAt = Date.now()
        livePeer.revision = Math.max(livePeer.revision, peerRev)
        livePeer.lastSyncedRevision = Math.max(livePeer.lastSyncedRevision, peerRev)
      }
      const incoming = sanitizeLibrarySyncPayload(data.snapshot)
      if (incoming) {
        const merged = mergeLibrarySyncPayloads(snapshot, incoming)
        if (merged.changed) {
          snapshot = merged.snapshot
          revision = Math.max(Date.now(), revision + 1)
          try { opts.onRemoteUpdate?.(merged.guardedIncoming || merged.snapshot, livePeer || peer) } catch {}
        }
      }
    } catch (err) {
      log(`LAN sync pull from ${peer.ip}:${peer.syncPort} skipped:`, err?.message || err)
    } finally {
      clearTimeout(timer)
      inFlightPulls.delete(pullKey)
    }
  }

  function handleUdpMessage (msg, rinfo) {
    if (!running || !rinfo?.address) return
    const ip = normalizePeerIp(rinfo.address)
    if (!isPrivateLanOrLoopback(ip)) return
    const pkt = parseLanSyncPacket(msg)
    if (!pkt) return
    if (pkt.deviceId === deviceId) return
    if (pkt.packetId && markPacketSeen(pkt.packetId)) return

    const prev = peers.get(pkt.deviceId)
    const isNewPeer = !prev
    const peer = {
      deviceId: pkt.deviceId,
      deviceName: pkt.deviceName,
      deviceKind: pkt.deviceKind,
      ip,
      syncPort: pkt.syncPort || prev?.syncPort || 0,
      revision: Math.max(pkt.revision, prev?.revision || 0),
      lastSeenAt: Date.now(),
      lastSyncedRevision: prev ? prev.lastSyncedRevision : -1
    }
    peers.set(pkt.deviceId, peer)
    if (isNewPeer || prev.deviceName !== peer.deviceName || prev.ip !== peer.ip) {
      emitPeers()
    }

    if (pkt.type === 'hello') {
      broadcastAnnounce('announce', ip)
      if (peer.syncPort > 0 && (isNewPeer || pkt.revision > peer.lastSyncedRevision)) {
        pullSnapshotFromPeer(peer).catch(() => {})
      }
      return
    }

    if (pkt.type === 'announce' || pkt.type === 'changed') {
      if (peer.syncPort > 0 && (isNewPeer || pkt.type === 'changed' || pkt.revision > peer.lastSyncedRevision)) {
        pullSnapshotFromPeer(peer).catch(() => {})
      }
      return
    }

    if (pkt.type === 'delta' && pkt.delta) {
      const merged = mergeLibrarySyncPayloads(snapshot, pkt.delta)
      const missedEarlier = Boolean(
        peer.syncPort > 0 &&
        (isNewPeer || (pkt.prevRevision > 0 && pkt.prevRevision > peer.lastSyncedRevision))
      )
      if (!missedEarlier) {
        peer.lastSyncedRevision = Math.max(peer.lastSyncedRevision, pkt.revision)
      }
      if (merged.changed) {
        snapshot = merged.snapshot
        revision = Math.max(Date.now(), revision + 1)
        try { opts.onRemoteUpdate?.(merged.guardedIncoming || merged.snapshot, peer) } catch {}
      }
      if (missedEarlier) {
        pullSnapshotFromPeer(peer).catch(() => {})
      }
    }
  }

  async function start (overrides = {}) {
    if (typeof overrides.deviceId === 'string' && overrides.deviceId.trim()) deviceId = overrides.deviceId.trim().slice(0, 80)
    if (typeof overrides.deviceName === 'string' && overrides.deviceName.trim()) deviceName = overrides.deviceName.trim().slice(0, 80)
    if (['desktop', 'mobile', 'tv'].includes(overrides.deviceKind)) deviceKind = overrides.deviceKind
    if (running) return getStatus()

    // 1. Start ephemeral-port LAN HTTP server for full snapshot exchange
    const srv = http.createServer(handleHttpRequest)
    await new Promise((resolve, reject) => {
      srv.once('error', reject)
      srv.listen(0, '0.0.0.0', () => {
        srv.removeListener('error', reject)
        const addr = srv.address()
        syncPort = typeof addr === 'object' && addr ? addr.port : 0
        resolve()
      })
    })
    httpServer = srv

    // 2. Start UDP broadcast + multicast listener on LAN_SYNC_PORT
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    sock.on('error', (err) => {
      log('LAN sync UDP error:', err?.message || err)
    })
    sock.on('message', handleUdpMessage)
    await new Promise((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        resolve()
      }
      sock.once('error', () => {
        // If binding fixed port fails (rare), fall back to an ephemeral send socket so outgoing broadcasts still work.
        try {
          sock.bind(0, () => {
            try { sock.setBroadcast(true) } catch {}
            try { sock.setMulticastTTL(1) } catch {}
            finish()
          })
        } catch {
          finish()
        }
      })
      sock.bind(udpPort, '0.0.0.0', () => {
        try { sock.setBroadcast(true) } catch {}
        try { sock.setMulticastTTL(1) } catch {}
        try { sock.setMulticastLoopback(true) } catch {}
        try { sock.addMembership(multicastAddress) } catch {}
        for (const localIp of listLocalIpv4Addresses()) {
          try { sock.addMembership(multicastAddress, localIp) } catch {}
        }
        finish()
      })
    })
    udpSocket = sock
    running = true

    // Announce presence immediately and periodically so all devices on the network converge automatically.
    broadcastAnnounce('hello')
    heartbeatTimer = setInterval(() => {
      listPeers()
      broadcastAnnounce('announce')
    }, HEARTBEAT_MS)
    heartbeatTimer.unref?.()

    log(`LAN library sync active on UDP :${udpPort} (HTTP :${syncPort})`)
    return getStatus()
  }

  async function stop () {
    running = false
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    const sock = udpSocket
    udpSocket = null
    if (sock) {
      await new Promise((resolve) => {
        try { sock.close(() => resolve()) } catch { resolve() }
      })
    }
    const srv = httpServer
    httpServer = null
    syncPort = 0
    if (srv) {
      await new Promise((resolve) => {
        try {
          srv.close(() => resolve())
          srv.closeAllConnections?.()
        } catch {
          resolve()
        }
      })
    }
    if (peers.size > 0) {
      peers.clear()
      emitPeers()
    }
  }

  function updateSnapshot (rawSnapshot) {
    const clean = sanitizeLibrarySyncPayload(rawSnapshot)
    if (!clean) return false
    // The local renderer sends its full authoritative state; replace directly rather than
    // peer-merging so intentional local clears and bulk deletes are never resurrected.
    const changed = JSON.stringify(clean) !== JSON.stringify(snapshot)
    if (changed) {
      snapshot = clean
      revision = Math.max(Date.now(), revision + 1)
    }
    return changed
  }

  function broadcastDelta (rawDelta) {
    const clean = sanitizeLibrarySyncPayload(rawDelta)
    if (!clean) return false
    const merged = mergeLibrarySyncPayloads(snapshot, clean)
    if (merged.changed) {
      snapshot = merged.snapshot
    }
    const prevRevision = lastBroadcastRevision
    revision = Math.max(Date.now(), revision + 1)
    lastBroadcastRevision = revision
    if (!running || !udpSocket) return true

    const pkt = makePacket('delta', { delta: clean, ...(prevRevision > 0 ? { prevRevision } : {}) })
    const rawJson = JSON.stringify(pkt)
    if (Buffer.byteLength(rawJson, 'utf8') <= MAX_UDP_PACKET_BYTES) {
      const buf = Buffer.from(rawJson, 'utf8')
      sendUdpBuffer(buf)
      for (const peer of peers.values()) {
        if (peer?.ip) sendUdpBuffer(buf, peer.ip)
      }
    } else {
      // Large batch update (e.g. list import): broadcast compact `changed` signal and push over HTTP to active peers.
      broadcastAnnounce('changed')
      for (const peer of peers.values()) {
        if (peer.syncPort > 0) pullSnapshotFromPeer(peer).catch(() => {})
      }
    }
    return true
  }

  function triggerDiscovery () {
    if (!running) return false
    broadcastAnnounce('hello')
    for (const peer of peers.values()) {
      if (peer.syncPort > 0) pullSnapshotFromPeer(peer).catch(() => {})
    }
    return true
  }

  function getStatus () {
    return {
      running,
      udpPort,
      syncPort,
      deviceId,
      deviceName,
      deviceKind,
      revision,
      peers: listPeers()
    }
  }

  return {
    start,
    stop,
    destroy: stop,
    updateSnapshot,
    broadcastDelta,
    triggerDiscovery,
    getStatus,
    getSnapshot: () => snapshot
  }
}
