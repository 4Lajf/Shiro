// Shiru's own bridges to the main process, beside upstream's (bridge.js): AutoGrab's seasonal queue and Syncplay. Each is the
// preload's object when the app provides one (Electron), else a stand-in that does nothing (web, Android, tests).
const noopVoid = () => {}
const noopAsyncVoid = async () => {}

const seasonalDefaults = {
  getQueue: async () => [],
  enqueueNzb: async () => ({ ok: false, error: 'seasonal IPC unavailable' }),
  downloadNzbDirect: async () => ({ ok: false, reason: 'unavailable', detail: 'seasonal IPC unavailable' }),
  cancelNzbDirect: async () => false,
  onNzbProgress: () => noopVoid,
  ledgerFlags: async () => ({ seenHash: false, claimedEpisode: false, declined: false, grabStatus: null, grabReason: null, grabHash: null, deadRetries: 0, grabNzbJob: null, nzbFailed: [] }),
  nzbJobOutcome: async () => null,
  markSeen: noopAsyncVoid,
  upsertGrab: noopAsyncVoid,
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
  requestList: noopVoid,
  onEvent: () => noopVoid
}

export const SEASONAL = window.seasonal || seasonalDefaults
/**
 * Whether this system keeps the record of automatic downloads (the desktop's main process does: `window.seasonal`). Android
 * and the web page have only the stand-in above: a download started there would be remembered nowhere, so automatic
 * downloads are neither started nor offered there (half-built audit 2026-11-12, HB09; seasonal/index.js, seasonal/settings.js).
 */
export const KEEPS_DOWNLOAD_RECORDS = !!window.seasonal
export const SYNCPLAY = window.syncplay || syncplayDefaults
