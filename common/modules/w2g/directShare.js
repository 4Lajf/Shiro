/**
 * Direct host-to-guest arbitrary video file streaming over WebRTC DataChannels
 * for Watch Together Online lobbies.
 *
 * - Signaling (SDP offers/answers/ICE) travels over the lobby's existing signed
 *   `rtc-signal` channel (`lobbyHost.js`), so only authenticated lobby members
 *   can connect to the verified host.
 * - ICE servers come from the watch relay (`ice_config`: public STUN + optional
 *   TURN fallback when configured).
 * - Host reads requested byte ranges from its already-authorized loopback
 *   `LocalFileServer` URL (`fetch` with `Range` header) and streams framed chunks
 *   over an ordered `RTCDataChannel` with `bufferedAmount` backpressure.
 * - Guest forwards `direct:read` / `direct:cancel` requests from its local
 *   loopback `VirtualDirectFile` server over the DataChannel and pipes received
 *   chunks back so `libmpv` streams and seeks natively with full MKV/ASS support.
 */
import { writable } from 'simple-store-svelte'

export const DIRECT_SHARE_NOTICE_TITLE = 'Direct file sharing is experimental'
export const DIRECT_SHARE_NOTICE_BODY = 'Streaming a local file directly from the host can be unstable, buffer, or fail entirely depending on your network. Watching via a download or Syncplay with local files works more reliably.'

export const DIRECT_SHARE_CHANNEL_LABEL = 'shiro-file'
export const MAX_DIRECT_SHARE_PEERS = 12
export const MAX_READ_BLOCK_BYTES = 2 * 1024 * 1024
export const DATA_CHANNEL_CHUNK_BYTES = 32 * 1024
const BUFFERED_HIGH_WATER = 1024 * 1024
const BUFFERED_LOW_WATER = 256 * 1024
const GUEST_CONNECT_TIMEOUT_MS = 20_000
/** A host that stops or changes the file closes the stream first; its word about it comes over the lobby, a moment later. */
const HOST_WORD_MS = 2_000

/**
 * Encode one binary chunk frame: `[4-byte big-endian uint32 reqId][payload]`.
 * @param {number} reqId
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
export function encodeChunkFrame (reqId, bytes) {
  const payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const out = new Uint8Array(4 + payload.byteLength)
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  view.setUint32(0, reqId >>> 0, false)
  out.set(payload, 4)
  return out
}

/**
 * Decode one binary chunk frame received over a DataChannel.
 * @param {ArrayBuffer | ArrayBufferView} raw
 * @returns {{ reqId: number, data: Uint8Array } | null}
 */
export function decodeChunkFrame (raw) {
  let bytes
  if (raw instanceof ArrayBuffer) {
    bytes = new Uint8Array(raw)
  } else if (ArrayBuffer.isView(raw)) {
    bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  } else {
    return null
  }
  if (bytes.byteLength < 4) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const reqId = view.getUint32(0, false)
  const data = bytes.slice(4)
  return { reqId, data }
}

/** Convert bytes to base64 (used when bridging across JSON-only transports such as Android nodejs-mobile). */
export function bytesToBase64 (bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < view.length; i += step) {
    binary += String.fromCharCode(...view.subarray(i, i + step))
  }
  return btoa(binary)
}

/** Generate a safe share id (16–32 hex chars). */
export function createShareId () {
  const bytes = new Uint8Array(12)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function detectIcePath (pc) {
  if (!pc || typeof pc.getStats !== 'function') return 'direct'
  try {
    const stats = await pc.getStats()
    if (!stats || typeof stats.forEach !== 'function') return 'direct'
    let selectedPair = null
    const candidates = new Map()
    stats.forEach((report) => {
      if (!report) return
      if (report.type === 'candidate-pair' && (report.selected || report.nominated) && report.state === 'succeeded') {
        selectedPair = report
      } else if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
        candidates.set(report.id, report)
      }
    })
    if (!selectedPair) return 'direct'
    const local = candidates.get(selectedPair.localCandidateId)
    const remote = candidates.get(selectedPair.remoteCandidateId)
    if (local?.candidateType === 'relay' || remote?.candidateType === 'relay') return 'relay'
    return 'direct'
  } catch {
    return 'direct'
  }
}

function waitForChannelDrain (dc) {
  if (!dc || dc.readyState !== 'open' || (dc.bufferedAmount || 0) <= BUFFERED_HIGH_WATER) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { dc.removeEventListener?.('bufferedamountlow', done) } catch {}
      try { dc.removeEventListener?.('close', done) } catch {}
      try { dc.removeEventListener?.('error', done) } catch {}
      resolve()
    }
    try { dc.bufferedAmountLowThreshold = BUFFERED_LOW_WATER } catch {}
    dc.addEventListener?.('bufferedamountlow', done)
    dc.addEventListener?.('close', done)
    dc.addEventListener?.('error', done)
    const timer = setTimeout(done, 250)
  })
}

/**
 * Create a controller bound to one Watch Together lobby lifecycle.
 *
 * @param {{
 *   RTCPeerConnectionImpl?: typeof RTCPeerConnection,
 *   fetchImpl?: typeof fetch,
 *   useBase64Chunks?: boolean,
 *   connectTimeoutMs?: number,
 *   hostWordMs?: number,
 *   onOpenVirtualStream?: (meta: { shareId: string, name: string, size: number, type: string }) => void,
 *   onCloseVirtualStream?: (shareId: string) => void,
 *   onSendChunk?: (msg: { shareId: string, reqId: number, data?: Uint8Array, base64?: string }, transfer?: Transferable[]) => void,
 *   onSendEnd?: (msg: { shareId: string, reqId: number }) => void,
 *   onSendError?: (msg: { shareId: string, reqId: number, message: string }) => void,
 *   shouldAutoConnect?: (fileInfo: { id: string, name: string, size: number, type: string, hostId: string, hostName?: string | null }) => boolean,
 *   onNotify?: (kind: 'info' | 'warn' | 'error', title: string, description?: string) => void,
 *   debug?: (...args: any[]) => void
 * }} [adapters]
 */
export function createDirectShareController (adapters = {}) {
  const RTCPC = adapters.RTCPeerConnectionImpl || globalThis.RTCPeerConnection
  const fetchFn = adapters.fetchImpl || globalThis.fetch
  const useBase64 = adapters.useBase64Chunks === true
  const connectTimeoutMs = Number.isFinite(adapters.connectTimeoutMs) && adapters.connectTimeoutMs > 0
    ? adapters.connectTimeoutMs
    : GUEST_CONNECT_TIMEOUT_MS
  const hostWordMs = Number.isFinite(adapters.hostWordMs) && adapters.hostWordMs > 0 ? adapters.hostWordMs : HOST_WORD_MS
  const debug = typeof adapters.debug === 'function' ? adapters.debug : () => {}

  /**
   * Live UI state:
   * - `role`: `'idle' | 'host' | 'guest'`
   * - `file`: `{ id, name, size, type, hostId?, hostName? } | null`
   * - `state`: `'idle' | 'sharing' | 'available' | 'connecting' | 'connected' | 'failed'`
   * - `path`: `'unknown' | 'direct' | 'relay'`
   * - `connectedPeers`: number (host view)
   * - `error`: string
   */
  const status = writable({
    role: 'idle',
    file: null,
    state: 'idle',
    path: 'unknown',
    connectedPeers: 0,
    error: ''
  })

  let client = null
  let clientUnsubFns = []

  // Host state
  /** @type {{ id: string, name: string, size: number, type: string, url: string } | null} */
  let hostedFile = null
  /** @type {Map<string, { pc: any, dc: any, state: string, path: string, aborts: Map<number, AbortController>, pendingIce: any[] }>} */
  const hostPeers = new Map()

  // Guest state
  /** @type {{ id: string, name: string, size: number, type: string, hostId: string, hostName?: string | null } | null} */
  let guestFile = null
  /** @type {{ pc: any, dc: any, hostId: string, shareId: string, opened: boolean, connectTimer: any, pendingIce: any[], pendingReads: Array<{ reqId: number, start: number, end: number }> } | null} */
  let guestConn = null
  /** Counts every end of a guest connection, also of one that still waits for its servers. */
  let guestEnds = 0

  function emitHostStatus () {
    if (!hostedFile) {
      status.set({ role: 'idle', file: null, state: 'idle', path: 'unknown', connectedPeers: 0, error: '' })
      return
    }
    let connected = 0
    let anyRelay = false
    for (const row of hostPeers.values()) {
      if (row.state === 'connected') {
        connected++
        if (row.path === 'relay') anyRelay = true
      }
    }
    status.set({
      role: 'host',
      file: { id: hostedFile.id, name: hostedFile.name, size: hostedFile.size, type: hostedFile.type },
      state: 'sharing',
      path: connected > 0 ? (anyRelay ? 'relay' : 'direct') : 'unknown',
      connectedPeers: connected,
      error: ''
    })
  }

  function closeHostPeer (memberId) {
    const row = hostPeers.get(memberId)
    if (!row) return
    hostPeers.delete(memberId)
    for (const ac of row.aborts.values()) {
      try { ac.abort() } catch {}
    }
    row.aborts.clear()
    try { row.dc?.close?.() } catch {}
    try { row.pc?.close?.() } catch {}
    emitHostStatus()
  }

  function closeAllHostPeers () {
    for (const memberId of [...hostPeers.keys()]) {
      closeHostPeer(memberId)
    }
  }

  function closeGuestConnection ({ closeVirtual = true } = {}) {
    const conn = guestConn
    guestConn = null
    guestEnds++
    const prevShareId = conn?.opened ? (conn.shareId || guestFile?.id || '') : ''
    if (conn) {
      if (conn.connectTimer) clearTimeout(conn.connectTimer)
      conn.pendingReads.length = 0
      try { conn.dc?.close?.() } catch {}
      try { conn.pc?.close?.() } catch {}
    }
    if (closeVirtual && prevShareId) {
      try { adapters.onCloseVirtualStream?.(prevShareId) } catch {}
    }
  }

  function failGuest (message) {
    if (!guestFile) return
    const file = guestFile
    closeGuestConnection({ closeVirtual: true })
    status.set({
      role: 'guest',
      file,
      state: 'failed',
      path: 'unknown',
      connectedPeers: 0,
      error: message
    })
    adapters.onNotify?.('warn', 'Direct file stream failed', `${message} Try watching via a download or Syncplay instead.`)
  }

  /** Host: stream one requested byte range from the host's loopback HTTP server over the DataChannel. */
  async function handleHostRead (memberId, row, msg) {
    if (!hostedFile || !row?.dc || row.dc.readyState !== 'open') return
    const reqId = Number(msg.reqId) >>> 0
    const start = Math.floor(Number(msg.start))
    const end = Math.floor(Number(msg.end))
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end >= hostedFile.size) {
      try { row.dc.send(JSON.stringify({ op: 'error', reqId, message: 'Invalid byte range' })) } catch {}
      return
    }
    const len = end - start + 1
    if (len > MAX_READ_BLOCK_BYTES) {
      try { row.dc.send(JSON.stringify({ op: 'error', reqId, message: 'Requested block too large' })) } catch {}
      return
    }

    const prevAc = row.aborts.get(reqId)
    if (prevAc) {
      try { prevAc.abort() } catch {}
    }
    const ac = new AbortController()
    row.aborts.set(reqId, ac)

    try {
      const resp = await fetchFn(hostedFile.url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal: ac.signal
      })
      if (!resp || (!resp.ok && resp.status !== 206)) {
        throw new Error(`Local file read failed (${resp?.status || 'network'})`)
      }

      const sendBytes = async (chunk) => {
        for (let offset = 0; offset < chunk.byteLength; offset += DATA_CHANNEL_CHUNK_BYTES) {
          if (ac.signal.aborted || row.dc.readyState !== 'open') return false
          if ((row.dc.bufferedAmount || 0) > BUFFERED_HIGH_WATER) {
            await waitForChannelDrain(row.dc)
            if (ac.signal.aborted || row.dc.readyState !== 'open') return false
          }
          const slice = chunk.subarray(offset, Math.min(chunk.byteLength, offset + DATA_CHANNEL_CHUNK_BYTES))
          const frame = encodeChunkFrame(reqId, slice)
          row.dc.send(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength))
        }
        return true
      }

      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value && value.byteLength > 0) {
              const ok = await sendBytes(value instanceof Uint8Array ? value : new Uint8Array(value))
              if (!ok) return
            }
          }
        } finally {
          try { reader.releaseLock() } catch {}
        }
      } else {
        const buf = new Uint8Array(await resp.arrayBuffer())
        const ok = await sendBytes(buf)
        if (!ok) return
      }

      if (!ac.signal.aborted && row.dc.readyState === 'open') {
        row.dc.send(JSON.stringify({ op: 'end', reqId }))
      }
    } catch (err) {
      if (ac.signal.aborted) return
      debug('host direct read failed (%s req=%d): %o', memberId, reqId, err)
      if (row.dc.readyState === 'open') {
        try {
          row.dc.send(JSON.stringify({ op: 'error', reqId, message: err?.message || 'Read error' }))
        } catch {}
      }
    } finally {
      if (row.aborts.get(reqId) === ac) row.aborts.delete(reqId)
    }
  }

  /** Host: accept a guest's request to connect and send an SDP offer. */
  async function handleHostRequest (memberId, shareId) {
    if (!client?.isHost || !hostedFile || hostedFile.id !== shareId) return
    if (typeof RTCPC !== 'function') {
      debug('RTCPeerConnection unavailable on host')
      return
    }
    if (hostPeers.has(memberId)) closeHostPeer(memberId)
    if (hostPeers.size >= MAX_DIRECT_SHARE_PEERS) {
      debug('host direct share peer cap reached (%d)', MAX_DIRECT_SHARE_PEERS)
      return
    }

    const iceServers = await client.getIceServers()
    if (!hostedFile || hostedFile.id !== shareId || !client?.isHost) return

    const pc = new RTCPC({ iceServers })
    const dc = pc.createDataChannel(DIRECT_SHARE_CHANNEL_LABEL, { ordered: true })
    dc.binaryType = 'arraybuffer'
    const row = { pc, dc, state: 'connecting', path: 'unknown', aborts: new Map(), pendingIce: [] }
    hostPeers.set(memberId, row)
    emitHostStatus()

    pc.onicecandidate = (evt) => {
      if (!evt?.candidate || hostPeers.get(memberId) !== row || !hostedFile || hostedFile.id !== shareId) return
      const cand = typeof evt.candidate.toJSON === 'function' ? evt.candidate.toJSON() : evt.candidate
      client?.sendRtcSignal(memberId, { shareId, kind: 'ice', candidate: cand })
    }

    pc.onconnectionstatechange = () => {
      if (hostPeers.get(memberId) !== row) return
      const st = pc.connectionState
      if (st === 'connected') {
        detectIcePath(pc).then((path) => {
          if (hostPeers.get(memberId) !== row) return
          row.path = path
          emitHostStatus()
        })
      } else if (st === 'failed' || st === 'closed') {
        closeHostPeer(memberId)
      }
    }

    dc.onopen = () => {
      if (hostPeers.get(memberId) !== row) return
      row.state = 'connected'
      detectIcePath(pc).then((path) => {
        if (hostPeers.get(memberId) !== row) return
        row.path = path
        emitHostStatus()
      })
      emitHostStatus()
    }

    dc.onclose = () => {
      if (hostPeers.get(memberId) === row) closeHostPeer(memberId)
    }

    dc.onerror = () => {
      if (hostPeers.get(memberId) === row) closeHostPeer(memberId)
    }

    dc.onmessage = (evt) => {
      if (hostPeers.get(memberId) !== row) return
      if (typeof evt?.data !== 'string') return
      let msg
      try { msg = JSON.parse(evt.data) } catch { return }
      if (!msg || typeof msg !== 'object') return
      if (msg.op === 'read') {
        handleHostRead(memberId, row, msg)
      } else if (msg.op === 'cancel') {
        const reqId = Number(msg.reqId) >>> 0
        const ac = row.aborts.get(reqId)
        if (ac) {
          row.aborts.delete(reqId)
          try { ac.abort() } catch {}
        }
      }
    }

    try {
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      if (hostPeers.get(memberId) !== row || !hostedFile || hostedFile.id !== shareId) return
      const sdp = pc.localDescription || offer
      client.sendRtcSignal(memberId, { shareId, kind: 'offer', sdp: { type: sdp.type, sdp: sdp.sdp } })
    } catch (err) {
      debug('host offer failed (%s): %o', memberId, err)
      closeHostPeer(memberId)
    }
  }

  /** Guest: start connecting to the host for an announced direct file. */
  async function startGuestForFile (info) {
    closeGuestConnection({ closeVirtual: true })
    const ends = guestEnds
    guestFile = info
    if (!info) {
      status.set({ role: 'idle', file: null, state: 'idle', path: 'unknown', connectedPeers: 0, error: '' })
      return
    }
    if (typeof RTCPC !== 'function') {
      failGuest('Direct file streaming is not supported on this device.')
      return
    }
    status.set({
      role: 'guest',
      file: info,
      state: 'connecting',
      path: 'unknown',
      connectedPeers: 0,
      error: ''
    })

    const iceServers = await client.getIceServers()
    if (ends !== guestEnds || !client || client.isHost) return

    const pc = new RTCPC({ iceServers })
    const conn = {
      pc,
      dc: null,
      hostId: info.hostId,
      shareId: info.id,
      opened: false,
      connectTimer: null,
      pendingIce: [],
      pendingReads: []
    }
    guestConn = conn

    conn.connectTimer = setTimeout(() => {
      if (guestConn !== conn || conn.opened) return
      failGuest('Could not connect to the host. Your network or theirs may be blocking it.')
    }, connectTimeoutMs)

    pc.onicecandidate = (evt) => {
      if (!evt?.candidate || guestConn !== conn) return
      const cand = typeof evt.candidate.toJSON === 'function' ? evt.candidate.toJSON() : evt.candidate
      client?.sendRtcSignal(conn.hostId, { shareId: conn.shareId, kind: 'ice', candidate: cand })
    }

    pc.onconnectionstatechange = () => {
      if (guestConn !== conn) return
      const st = pc.connectionState
      if (st === 'connected') {
        detectIcePath(pc).then((path) => {
          if (guestConn !== conn || !guestFile) return
          status.update((cur) => cur.role === 'guest' ? { ...cur, path } : cur)
        })
      } else if (st === 'failed') {
        failGuest('The connection to the host failed. Your network or theirs may be blocking it.')
      } else if (st === 'closed' && conn.opened) {
        failGuest('Host disconnected from direct file sharing.')
      }
    }

    pc.ondatachannel = (evt) => {
      if (guestConn !== conn) return
      const dc = evt?.channel
      if (!dc || dc.label !== DIRECT_SHARE_CHANNEL_LABEL) return
      dc.binaryType = 'arraybuffer'
      conn.dc = dc

      const onOpen = () => {
        if (guestConn !== conn || conn.opened) return
        conn.opened = true
        if (conn.connectTimer) {
          clearTimeout(conn.connectTimer)
          conn.connectTimer = null
        }
        status.set({
          role: 'guest',
          file: info,
          state: 'connected',
          path: 'direct',
          connectedPeers: 1,
          error: ''
        })
        detectIcePath(pc).then((path) => {
          if (guestConn !== conn) return
          status.update((cur) => cur.role === 'guest' ? { ...cur, path } : cur)
        })
        try {
          adapters.onOpenVirtualStream?.({
            shareId: info.id,
            name: info.name,
            size: info.size,
            type: info.type
          })
        } catch (err) {
          debug('onOpenVirtualStream failed: %o', err)
        }
        for (const pending of conn.pendingReads.splice(0)) {
          sendGuestRead(pending)
        }
      }

      if (dc.readyState === 'open') onOpen()
      else dc.onopen = onOpen

      // A failure only when the host says nothing of having stopped: its word ends this connection, and this timer with it.
      let lost = false
      const onLost = (message) => {
        if (lost || guestConn !== conn || guestFile?.id !== info.id) return
        lost = true
        clearTimeout(conn.connectTimer)
        conn.connectTimer = setTimeout(() => { if (guestConn === conn) failGuest(message) }, hostWordMs)
      }
      dc.onclose = () => onLost('Direct file stream closed unexpectedly.')
      dc.onerror = () => onLost('Could not keep the connection to the host.')

      dc.onmessage = (msgEvt) => {
        if (guestConn !== conn) return
        const payload = msgEvt?.data
        if (typeof payload === 'string') {
          let ctrl
          try { ctrl = JSON.parse(payload) } catch { return }
          if (!ctrl || typeof ctrl !== 'object') return
          const reqId = Number(ctrl.reqId) >>> 0
          if (ctrl.op === 'end') {
            adapters.onSendEnd?.({ shareId: conn.shareId, reqId })
          } else if (ctrl.op === 'error') {
            adapters.onSendError?.({ shareId: conn.shareId, reqId, message: String(ctrl.message || 'Host read error') })
          }
          return
        }
        const frame = decodeChunkFrame(payload)
        if (!frame) return
        if (useBase64) {
          adapters.onSendChunk?.({ shareId: conn.shareId, reqId: frame.reqId, base64: bytesToBase64(frame.data) })
        } else {
          adapters.onSendChunk?.({ shareId: conn.shareId, reqId: frame.reqId, data: frame.data }, [frame.data.buffer])
        }
      }
    }

    client.sendRtcSignal(info.hostId, { shareId: info.id, kind: 'request' })
  }

  function sendGuestRead (req) {
    if (!guestConn || guestConn.shareId !== req.shareId) return
    if (!guestConn.dc || guestConn.dc.readyState !== 'open') {
      guestConn.pendingReads.push(req)
      return
    }
    try {
      guestConn.dc.send(JSON.stringify({ op: 'read', reqId: req.reqId, start: req.start, end: req.end }))
    } catch (err) {
      adapters.onSendError?.({ shareId: req.shareId, reqId: req.reqId, message: err?.message || 'DataChannel send failed' })
    }
  }

  function sendGuestCancel (req) {
    if (!guestConn || guestConn.shareId !== req.shareId) return
    guestConn.pendingReads = guestConn.pendingReads.filter((p) => p.reqId !== req.reqId)
    if (guestConn.dc && guestConn.dc.readyState === 'open') {
      try {
        guestConn.dc.send(JSON.stringify({ op: 'cancel', reqId: req.reqId }))
      } catch {}
    }
  }

  async function onRtcSignal ({ detail }) {
    if (!detail || !client) return
    const { fromMemberId, signal } = detail
    if (!fromMemberId || !signal || typeof signal !== 'object') return
    const shareId = typeof signal.shareId === 'string' ? signal.shareId : ''
    if (!shareId) return

    if (client.isHost && hostedFile && hostedFile.id === shareId) {
      if (signal.kind === 'request') {
        await handleHostRequest(fromMemberId, shareId)
        return
      }
      const row = hostPeers.get(fromMemberId)
      if (!row) return
      if (signal.kind === 'answer' && signal.sdp) {
        try {
          await row.pc.setRemoteDescription(signal.sdp)
          for (const cand of row.pendingIce.splice(0)) {
            try { await row.pc.addIceCandidate(cand) } catch {}
          }
        } catch (err) {
          debug('host setRemoteDescription failed: %o', err)
          closeHostPeer(fromMemberId)
        }
      } else if (signal.kind === 'ice' && signal.candidate) {
        if (row.pc.remoteDescription) {
          try { await row.pc.addIceCandidate(signal.candidate) } catch {}
        } else {
          row.pendingIce.push(signal.candidate)
        }
      }
      return
    }

    if (!client.isHost && guestConn && guestConn.shareId === shareId && guestConn.hostId === fromMemberId) {
      const conn = guestConn
      if (signal.kind === 'offer' && signal.sdp) {
        try {
          await conn.pc.setRemoteDescription(signal.sdp)
          for (const cand of conn.pendingIce.splice(0)) {
            try { await conn.pc.addIceCandidate(cand) } catch {}
          }
          const answer = await conn.pc.createAnswer()
          await conn.pc.setLocalDescription(answer)
          if (guestConn !== conn) return
          const sdp = conn.pc.localDescription || answer
          client.sendRtcSignal(fromMemberId, { shareId, kind: 'answer', sdp: { type: sdp.type, sdp: sdp.sdp } })
        } catch (err) {
          debug('guest answer failed: %o', err)
          failGuest('Could not connect to the host.')
        }
      } else if (signal.kind === 'ice' && signal.candidate) {
        if (conn.pc.remoteDescription) {
          try { await conn.pc.addIceCandidate(signal.candidate) } catch {}
        } else {
          conn.pendingIce.push(signal.candidate)
        }
      }
    }
  }

  function onDirectFile ({ detail }) {
    if (!client) return
    if (client.isHost) {
      if (!detail && hostedFile) {
        hostedFile = null
        closeAllHostPeers()
        emitHostStatus()
      }
      return
    }
    if (!detail) {
      guestFile = null
      closeGuestConnection({ closeVirtual: true })
      status.set({ role: 'idle', file: null, state: 'idle', path: 'unknown', connectedPeers: 0, error: '' })
      return
    }
    if (guestFile?.id === detail.id && guestConn?.hostId === detail.hostId) return
    const autoConnect = client.useOwnCopy?.value !== true &&
      (typeof adapters.shouldAutoConnect !== 'function' || adapters.shouldAutoConnect(detail) !== false)
    if (!autoConnect) {
      closeGuestConnection({ closeVirtual: true })
      guestFile = detail
      status.set({
        role: 'guest',
        file: detail,
        state: 'available',
        path: 'unknown',
        connectedPeers: 0,
        error: ''
      })
      return
    }
    startGuestForFile(detail)
  }

  function onHostChange () {
    if (!client) return
    if (!client.isHost && hostedFile) {
      hostedFile = null
      closeAllHostPeers()
      emitHostStatus()
    }
    if (client.isHost && guestFile) {
      guestFile = null
      closeGuestConnection({ closeVirtual: true })
      emitHostStatus()
    }
  }

  function detachClient () {
    for (const unsub of clientUnsubFns.splice(0)) {
      try { unsub() } catch {}
    }
    hostedFile = null
    guestFile = null
    closeAllHostPeers()
    closeGuestConnection({ closeVirtual: true })
    client = null
    status.set({ role: 'idle', file: null, state: 'idle', path: 'unknown', connectedPeers: 0, error: '' })
  }

  /** Attach to the active `W2GCoreClient` (or `null` when leaving the lobby). */
  function bindClient (nextClient) {
    if (nextClient === client) return
    detachClient()
    if (!nextClient) return
    client = nextClient
    client.addEventListener('rtc-signal', onRtcSignal)
    client.addEventListener('direct-file', onDirectFile)
    client.addEventListener('host', onHostChange)
    clientUnsubFns.push(
      () => nextClient.removeEventListener('rtc-signal', onRtcSignal),
      () => nextClient.removeEventListener('direct-file', onDirectFile),
      () => nextClient.removeEventListener('host', onHostChange)
    )
    const existing = client.directFile?.value
    if (existing && !client.isHost) {
      onDirectFile({ detail: existing })
    }
  }

  /**
   * Host starts sharing an already-opened local video file exposed on loopback HTTP.
   * @param {{ name: string, size: number, type?: string, url: string, id?: string }} file
   */
  function startHostShare (file) {
    if (!client?.isHost || !file?.url || !file?.name || !(Number(file.size) > 0)) return null
    closeAllHostPeers()
    guestFile = null
    closeGuestConnection({ closeVirtual: false })
    const id = file.id || createShareId()
    const clean = {
      id,
      name: String(file.name),
      size: Math.floor(Number(file.size)),
      type: String(file.type || 'application/octet-stream'),
      url: String(file.url)
    }
    hostedFile = clean
    const announced = client.shareDirectFile({ id: clean.id, name: clean.name, size: clean.size, type: clean.type })
    if (!announced) {
      hostedFile = null
      emitHostStatus()
      return null
    }
    emitHostStatus()
    return announced
  }

  /** Host stops sharing the current local file. */
  function stopHostShare () {
    const had = !!hostedFile
    hostedFile = null
    closeAllHostPeers()
    if (had) client?.clearDirectFile({ notifyPeers: true })
    emitHostStatus()
  }

  /** Called by the worker bridge when `libmpv` requests bytes from the guest's virtual stream. */
  function onWorkerRead (req) {
    if (!req || typeof req !== 'object') return
    sendGuestRead({
      shareId: String(req.shareId || ''),
      reqId: Number(req.reqId) >>> 0,
      start: Math.floor(Number(req.start) || 0),
      end: Math.floor(Number(req.end) || 0)
    })
  }

  /** Called by the worker bridge when `libmpv` aborts/cancels an in-flight Range request. */
  function onWorkerCancel (req) {
    if (!req || typeof req !== 'object') return
    sendGuestCancel({
      shareId: String(req.shareId || ''),
      reqId: Number(req.reqId) >>> 0
    })
  }

  /** Guest disconnects from the host's direct stream so they can play their own local copy instead. */
  function useOwnCopy () {
    if (!client || client.isHost) return false
    const file = guestFile || client.directFile?.value || null
    closeGuestConnection({ closeVirtual: true })
    guestFile = file
    if (file) {
      status.set({
        role: 'guest',
        file,
        state: 'available',
        path: 'unknown',
        connectedPeers: 0,
        error: ''
      })
    } else {
      status.set({ role: 'idle', file: null, state: 'idle', path: 'unknown', connectedPeers: 0, error: '' })
    }
    return true
  }

  /** Retry or explicitly start connecting as a guest to the host's direct file stream. */
  function connectGuest () {
    const file = guestFile || client?.directFile?.value || null
    if (!client || client.isHost || !file) return false
    startGuestForFile(file)
    return true
  }

  /** Retry connecting as a guest after a transient network failure. */
  function retryGuest () {
    return connectGuest()
  }

  return {
    status,
    bindClient,
    startHostShare,
    stopHostShare,
    useOwnCopy,
    connectGuest,
    retryGuest,
    onWorkerRead,
    onWorkerCancel,
    destroy: detachClient
  }
}
