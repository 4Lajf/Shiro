// Shiru's own bridges to the main process, beside upstream's (bridge.js): AutoGrab's seasonal queue and Syncplay. Each is the
// preload's object when the app provides one (Electron), else a stand-in that does nothing (web, Android, tests).
import { SUPPORTS } from '@/modules/support.js'

const noopVoid = () => {}
const noopAsyncVoid = async () => {}

// Lightweight in-memory reason map for Android Phone manual grabs (where Electron's persistent seasonal ledger is absent).
const ephemeralLedger = new Map()
const ledgerKey = (id, ep) => `${Number(id) || 0}:${Number(ep) || 0}`

const seasonalDefaults = {
  getQueue: async () => [],
  enqueueNzb: async () => ({ ok: false, error: 'seasonal IPC unavailable' }),
  downloadNzbDirect: async () => ({ ok: false, reason: 'unavailable', detail: 'seasonal IPC unavailable' }),
  cancelNzbDirect: async () => false,
  onNzbProgress: () => noopVoid,
  ledgerFlags: async (opts) => {
    const hit = opts ? ephemeralLedger.get(ledgerKey(opts.anilistId, opts.episode)) : null
    return {
      seenHash: false,
      claimedEpisode: false,
      declined: false,
      grabStatus: hit?.grabStatus || null,
      grabReason: hit?.grabReason || null,
      grabHash: hit?.grabHash || null,
      deadRetries: 0,
      grabNzbJob: null,
      nzbFailed: []
    }
  },
  nzbJobOutcome: async () => null,
  markSeen: noopAsyncVoid,
  upsertGrab: async (ev) => {
    if (ev && ev.anilistId != null && ev.episode != null) {
      const k = ledgerKey(ev.anilistId, ev.episode)
      ephemeralLedger.set(k, {
        grabStatus: ev.status ?? null,
        grabReason: ev.reason ?? null,
        grabHash: ev.infoHash ?? null
      })
      if (ephemeralLedger.size > 200) ephemeralLedger.delete(ephemeralLedger.keys().next().value)
    }
  },
  dismissGrab: noopAsyncVoid,
  declineGrab: noopAsyncVoid,
  declineGrabs: noopAsyncVoid,
  undeclineGrab: noopAsyncVoid,
  pruneByProgress: noopAsyncVoid,
  onQueueUpdated: () => noopVoid
}
const syncplayDefaults = {
  connect: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  disconnect: async () => ({ ok: true }),
  getState: async () => ({ connected: false }),
  setPlaystate: noopVoid,
  updatePosition: noopVoid,
  setFile: noopVoid,
  sendChat: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  setReady: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  changeRoom: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  authenticateController: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  setPlaylist: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  setPlaylistIndex: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  onEvent: () => noopVoid
}

export const SEASONAL = (typeof window !== 'undefined' && window.seasonal) || seasonalDefaults
/**
 * Whether this system keeps the record of automatic downloads (the desktop's main process does: `window.seasonal`). Android,
 * mobile emulation, and the web page do not run unreliable background auto-downloads, so automatic downloads are neither
 * started nor offered there (half-built audit 2026-11-12, HB09; seasonal/index.js, seasonal/settings.js).
 */
export const KEEPS_DOWNLOAD_RECORDS = typeof window !== 'undefined' && !!window.seasonal && !SUPPORTS.isAndroid && !SUPPORTS.isPhone
export const SYNCPLAY = (typeof window !== 'undefined' && window.syncplay) || syncplayDefaults
