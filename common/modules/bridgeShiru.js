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
  undeclineGrab: noopAsyncVoid,
  pruneByProgress: noopAsyncVoid,
  onQueueUpdated: () => noopVoid
}
const syncplayDefaults = {
  connect: async () => ({ ok: false, error: 'Syncplay is desktop-only' }),
  disconnect: async () => ({ ok: true }),
  getState: async () => ({ connected: false }),
  setPlaystate: noopVoid,
  setFile: noopVoid,
  onEvent: () => noopVoid
}

export const SEASONAL = window.seasonal || seasonalDefaults
export const SYNCPLAY = window.syncplay || syncplayDefaults
