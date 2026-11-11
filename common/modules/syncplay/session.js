/**
 * Renderer-side Syncplay session state + player bridge.
 */
import { writable } from 'simple-store-svelte'
import { SYNCPLAY } from '@/modules/bridgeShiru.js'
import { settings } from '@/modules/settings.js'
import { loadedTorrent, completedTorrents, seedingTorrents } from '@/modules/torrent.js'
import Helper from '@/modules/providers/helper.js'
import Debug from 'debug'
import { registerLeave, claimWatchTogether } from '@/modules/watchTogetherKind.js'

const debug = Debug('ui:syncplay:session')

/** Shared with PlayerPage. */
export const syncplayEmitter = new EventTarget()

/** @type {import('simple-store-svelte').Writable<null | {
 *   connected: boolean,
 *   host: string,
 *   port: number,
 *   room: string,
 *   username: string,
 *   motd: string,
 *   lastError: string,
 *   users: Record<string, any>,
 *   playstate: { paused: boolean, position: number },
 *   file: { duration: number, name: string, size: number } | null
 * }>} */
export const syncplayState = writable(null)

let unsubEvent = null
let applyingRemote = false

/**
 * Current torrent is fully downloaded / seeding complete.
 */
export function isLoadedTorrentComplete () {
  const t = loadedTorrent.value
  if (!t?.infoHash) return false
  if (t.done === true || Number(t.progress) >= 1) return true
  const hash = t.infoHash
  if ((completedTorrents.value || []).some((x) => x.infoHash === hash)) return true
  const seeding = (seedingTorrents.value || []).find((x) => x.infoHash === hash)
  if (seeding && (seeding.done === true || Number(seeding.progress) >= 1)) return true
  return false
}

export function defaultUsername () {
  const user = Helper.getUser?.() || null
  return (
    settings.value.syncplayUsername ||
    user?.name ||
    user?.userPreferred ||
    'Shiru'
  )
}

export function buildInviteLink ({ host, port, room }) {
  const q = new URLSearchParams()
  q.set('host', `${host}:${port || 8999}`)
  if (room) q.set('room', room)
  return `shiru://syncplay/${q.toString()}`
}

/**
 * @param {string} query
 */
export function parseInviteQuery (query) {
  const raw = String(query || '').replace(/^\?/, '')
  const params = new URLSearchParams(raw)
  let host = params.get('host') || ''
  let port = Number(params.get('port')) || 8999
  const room = params.get('room') || ''
  const username = params.get('username') || ''
  if (host.includes(':') && !params.get('port')) {
    const [h, p] = host.split(':')
    host = h
    const n = Number(p)
    if (Number.isFinite(n) && n > 0) port = n
  }
  return { host, port, room, username }
}

function ensureListener () {
  if (unsubEvent || typeof SYNCPLAY.onEvent !== 'function') return
  unsubEvent = SYNCPLAY.onEvent((data) => {
    const event = data?.event
    const payload = data?.payload
    if (event === 'disconnected') {
      syncplayState.value = null
      return
    }
    if (event === 'remotePlaystate' && payload) {
      applyingRemote = true
      syncplayEmitter.dispatchEvent(new CustomEvent('playerupdate', {
        detail: { time: payload.position, paused: payload.paused, doSeek: !!payload.doSeek }
      }))
      setTimeout(() => { applyingRemote = false }, 80)
      return
    }
    if (payload && typeof payload === 'object' && 'connected' in payload) {
      syncplayState.value = payload
    } else if (syncplayState.value) {
    }
  })
}

/**
 * @param {{ host: string, port?: number, room: string, username?: string, password?: string }} opts
 */
export async function connectSyncplay (opts) {
  ensureListener()
  const res = await SYNCPLAY.connect({
    host: opts.host,
    port: opts.port || 8999,
    room: opts.room,
    username: opts.username || defaultUsername(),
    password: opts.password || ''
  })
  if (res?.ok) {
    // Connected: now leave the online lobby, if in one (only after success: a failed connect keeps the lobby).
    await claimWatchTogether('syncplay')
    const snap = await SYNCPLAY.getState()
    syncplayState.value = snap
    settings.update((s) => ({
      ...s,
      syncplayServer: `${opts.host}:${opts.port || 8999}`,
      syncplayRoom: opts.room,
      syncplayUsername: opts.username || defaultUsername()
    }))
  }
  return res
}

export async function disconnectSyncplay () {
  await SYNCPLAY.disconnect()
  syncplayState.value = null
}

registerLeave('syncplay', async () => {
  if (!syncplayState.value?.connected) return false
  await disconnectSyncplay()
  return true
})

/**
 * Local player → Syncplay (ignore while applying remote).
 * @param {{ time: number, paused: boolean, doSeek?: boolean }} detail
 */
export function reportLocalPlayer (detail) {
  if (applyingRemote) return
  if (!syncplayState.value?.connected) return
  SYNCPLAY.setPlaystate({
    paused: !!detail.paused,
    position: Number(detail.time) || 0,
    doSeek: !!detail.doSeek
  })
}

/**
 * Announce current file to the room when completed.
 * @param {{ name: string, duration: number, size: number }} file
 */
export function reportFile (file) {
  if (!syncplayState.value?.connected) return
  if (!isLoadedTorrentComplete()) {
    debug('skip setFile — torrent incomplete')
    return
  }
  SYNCPLAY.setFile(file)
}

