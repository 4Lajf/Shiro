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
  stream: noopVoid,
  stage: noopVoid,
  complete: noopVoid,
  unload: noopVoid,
  untrack: noopVoid,
  pause: noopVoid,
  resume: noopVoid,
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
  /** MyAnimeList's trailers for an anime (`showVideos.js` `parseMalTrailers`, read by the main process); none without one. */
  malTrailers: async () => [],
  /** MyAnimeList's own episode page in Jikan's shape (`malEpisodePage.js`, read by the main process); none without one. */
  malEpisodes: async () => null,
  /** Syoboi Calendar's programmes for some titles (`syoboiPrograms.js`, read by the main process); none without one. */
  syoboiPrograms: async () => null,
  pickFile: noopAsyncString,
  pickFolder: noopAsyncString,
  listVideoFiles: async () => ({ files: [], errors: [] }),
  deleteFiles: async () => ({ deleted: [], failed: [] }),
  /** Free/total space per drive holding a picked folder; none where the platform cannot tell (the storage line hides). */
  diskSpace: async () => [],
  defaultDownloadFolder: async () => null,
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
  getQueue: async () => [],
  enqueueNzb: async () => ({ ok: false, error: 'seasonal IPC unavailable' }),
  downloadNzbDirect: async () => ({ ok: false, reason: 'unavailable', detail: 'seasonal IPC unavailable' }),
  cancelNzbDirect: async () => false,
  onNzbProgress: () => noopVoid,
  ledgerFlags: async () => ({ seenHash: false, claimedEpisode: false, declined: false, grabStatus: null, grabReason: null, grabHash: null, deadRetries: 0 }),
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

export const TORRENT = window.torrent || torrentDefaults
export const COMMON = window.common || commonDefaults
export const ANDROID = window.android || androidDefaults
export const ELECTRON = window.electron || electronDefaults
export const SEASONAL = window.seasonal || seasonalDefaults
export const SYNCPLAY = window.syncplay || syncplayDefaults
