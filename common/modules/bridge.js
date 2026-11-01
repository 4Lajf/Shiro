const noopVoid = () => {}
const noopAsyncVoid = async () => {}
const noopAsyncBool = async () => false
const noopAsyncString = async () => ''
const torrentDefaults = {
  reload: noopVoid,
  onCrash: noopVoid,
  onRequest: noopVoid,
  debug: noopVoid,
  rescan: noopAsyncVoid,
  scrape: noopAsyncVoid,
  inspectSeasonalCandidate: async () => ({ verification: { verdict: 'unavailable' }, reason: 'torrent_inspection_unavailable' }),
  stream: noopVoid,
  stage: noopVoid,
  complete: noopVoid,
  unload: noopVoid,
  untrack: noopVoid,
  pause: noopVoid,
  setPriority: noopVoid,
  dropEpisode: noopVoid,
  reannounce: noopVoid,
  onStats: noopVoid,
  onFiles: noopVoid,
  onSeasonalFileMappings: noopVoid,
  onMagnet: noopVoid,
  onTracks: noopVoid,
  offTracks: noopVoid,
  onSubtitles: noopVoid,
  offSubtitles: noopVoid,
  onChapters: noopVoid,
  onProgress: noopVoid,
  onCurrentStats: noopVoid,
  onExternalReady: noopVoid,
  onExternalWatched: noopVoid,
  onAndroidExternal: noopVoid,
  onLoaded: noopVoid,
  onUntrack: noopVoid,
  onStage: noopVoid,
  onSeed: noopVoid,
  onComplete: noopVoid,
  onCompletedStats: noopVoid,
  setPlayback: noopVoid,
  restoreSession: noopVoid,
  launchExternal: noopVoid,
  updateNetwork: noopVoid,
  updateSettings: noopVoid,
  onNotify: noopVoid,
  portRequest: noopAsyncVoid,
  isPortReady: () => false,
  whenPortReady: async () => false
}
const commonDefaults = {
  getAppVersion: noopAsyncString,
  getPlatformInfo: () => ({ platform: '', arch: '', flatpak: undefined, session: '', development: false, manualInstall: false }),
  getDeviceInfo: noopAsyncVoid,
  exportLog: noopAsyncVoid,
  resetLog: noopAsyncVoid,
  notify: noopVoid,
  windowReady: noopVoid,
  openURI: noopAsyncVoid,
  pickFile: noopAsyncString,
  pickFolder: noopAsyncString,
  listVideoFiles: async () => ({ files: [], errors: [] }),
  deleteFiles: async () => ({ deleted: [], failed: [] }),
  revealInFolder: noopAsyncVoid,
  pathExists: noopAsyncBool,
  linkAccount: noopAsyncVoid,
  handleProtocol: noopVoid,
  /** @param {'stable' | 'nightly'} channel */
  setUpdateChannel: (channel = 'stable') => {},
  /** @param {'stable' | 'nightly'} channel */
  checkForUpdates: (channel = 'stable') => {},
  quitAndInstall: noopVoid,
  onUpdateAvailable: noopVoid,
  onUpdateDownloaded: noopVoid,
  onUpdateProgress: noopVoid,
  onUpdateAborted: noopVoid,
  onLobbyInvite: noopVoid,
  onRequestPage: noopVoid,
  onRequestModal: noopVoid,
  onProviderToken: noopVoid,
  onRequestPlay: noopVoid
}
const androidDefaults = {
  minimize: noopVoid,
  toast: noopAsyncVoid,
  onBackButton: noopVoid,
  hideStatusBar: noopVoid,
  /** @param {'LIGHT' | 'DARK'} style */
  setSystemStyle: (style = 'LIGHT') => {},
  requestFileAccess: async () => ({ granted: true }),
  launchExternal: noopAsyncVoid
}
const electronDefaults = {
  exit: noopVoid,
  setDoH: noopVoid,
  getAngle: async () => 'default',
  setAngle: noopVoid,
  isMinimized: noopAsyncBool,
  isFullScreen: noopAsyncBool,
  onMinimize: noopVoid,
  onFullScreen: noopVoid,
  hideWindow: noopVoid,
  showAndFocus: noopVoid,
  onExitIntent: noopVoid,
  openTorrentDevTools: noopVoid,
  openDevTools: noopVoid,
  setUnreadCount: noopVoid,
  setDiscordRPC: noopVoid,
  setPresence: noopVoid,
  clearPresence: noopVoid,
  getYouTube: async () => 'https://www.youtube-nocookie.com'
}
const seasonalDefaults = {
  getStatus: async () => ({ running: false, lastPollAt: null, nextPollAt: null, quiet: false, queueSize: 0 }),
  getQueue: async () => [],
  getLedger: async () => ({ seenHashes: {}, seenGuids: {}, grabs: {} }),
  searchNyaa: async () => ({ ok: false, items: [], error: 'seasonal IPC unavailable' }),
  searchNyaaFirstHit: async () => ({ ok: false, items: [], query: '', error: 'seasonal IPC unavailable' }),
  fetchNyaaRss: async () => ({ ok: false, items: [], error: 'seasonal IPC unavailable' }),
  searchAnimetosho: async () => ({ ok: false, items: [], error: 'seasonal IPC unavailable' }),
  searchNewznab: async () => ({ ok: false, items: [], error: 'seasonal IPC unavailable' }),
  newznabCaps: async () => ({ ok: false, caps: null, error: 'seasonal IPC unavailable' }),
  enqueueNzb: async () => ({ ok: false, error: 'seasonal IPC unavailable' }),
  downloadNzbDirect: async () => ({ ok: false, reason: 'unavailable', detail: 'seasonal IPC unavailable' }),
  // No manifest: the NZB screen falls back to Anime Tosho's file list of the torrent the post mirrors.
  nzbManifest: async () => ({ ok: false, error: 'seasonal IPC unavailable' }),
  toshoMirrors: async () => ({ ok: false, mirrors: [] }),
  toshoByHash: async () => ({ ok: false, rows: [] }),
  // No answer from Anime Tosho: a torrent naming no nyaa listing is not delivered (fail closed).
  toshoHashRecord: async () => ({ status: null, error: 'seasonal IPC unavailable' }),
  toshoFind: async () => ({ ok: false, reason: 'unavailable' }),
  // No answer from nyaa: the deletion check fails closed and nothing nyaa-sourced is delivered.
  nyaaExists: async () => ({ ok: false, status: null, error: 'seasonal IPC unavailable' }),
  ledgerFlags: async () => ({ seenHash: false, claimedEpisode: false, declined: false, grabStatus: null, grabReason: null, deadRetries: 0 }),
  possiblyInaccurate: async () => [],
  markSeen: noopAsyncVoid,
  upsertGrab: noopAsyncVoid,
  dismissGrab: noopAsyncVoid,
  declineGrab: noopAsyncVoid,
  undeclineGrab: noopAsyncVoid,
  pruneByProgress: noopAsyncVoid,
  settingsUpdated: noopVoid,
  identify: async () => ({ verdict: 'error', error: 'seasonal IPC unavailable' }),
  onIdentityRequest: () => noopVoid,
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

export const TORRENT = window.torrent || torrentDefaults
export const COMMON = window.common || commonDefaults
export const ANDROID = window.android || androidDefaults
export const ELECTRON = window.electron || electronDefaults
export const SEASONAL = window.seasonal || seasonalDefaults
export const SYNCPLAY = window.syncplay || syncplayDefaults
