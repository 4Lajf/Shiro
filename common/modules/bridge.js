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
  untrackMany: noopVoid,
  pause: noopVoid,
  resume: noopVoid,
  setPriority: noopVoid,
  dropEpisode: noopVoid,
  bringFile: noopVoid,
  leaveFile: noopVoid,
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
  onUntrackMany: noopVoid,
  onAway: noopVoid,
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
  /** AnimeThemes openings & endings for an anime (`animeThemes.js`, read by the main process); none without one. */
  animeThemes: async () => [],
  /** MyAnimeList's own episode page in Jikan's shape (`malEpisodePage.js`, read by the main process); none without one. */
  malEpisodes: async () => null,
  /** Syoboi Calendar's programmes for some titles (`syoboiPrograms.js`, read by the main process); none without one. */
  syoboiPrograms: async () => null,
  /** Desktop Electron main-process CORS-free fetch proxy for extension workers (null on Android/web). */
  extensionFetch: null,
  pickFile: noopAsyncString,
  pickVideoFile: async () => ({ cancelled: true }),
  openLocalVideo: async () => ({ ok: false, error: 'Desktop only' }),
  openDroppedVideo: async () => ({ ok: false, error: 'Desktop only' }),
  pickFolder: noopAsyncString,
  listVideoFiles: async () => ({ files: [], errors: [] }),
  watchLibraryFolders: async () => 0,
  onLibraryFoldersChanged: noopVoid,
  datePatterns: () => null,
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
  onUpdateRefused: noopVoid,
  onLobbyInvite: noopVoid,
  onRequestPage: noopVoid,
  onRequestModal: noopVoid,
  onProviderToken: noopVoid,
  onRequestPlay: noopVoid
}
const androidDefaults = {
  minimize: noopVoid,
  exit: noopVoid,
  showSplash: noopVoid,
  toast: noopAsyncVoid,
  onBackButton: noopVoid,
  onAppStateChange: noopVoid,
  onPictureInPictureModeChanged: noopVoid,
  onMediaAction: noopVoid,
  setMediaSession: noopVoid,
  exitPiP: noopVoid,
  hideStatusBar: noopVoid,
  /** @param {'LIGHT' | 'DARK'} style */
  setSystemStyle: (style = 'LIGHT') => {},
  requestFileAccess: async () => ({ granted: true }),
  launchExternal: noopAsyncVoid,
  discoverRemoteServers: async () => [],
  wakeOnLan: async () => ({ ok: false, error: 'Wake-on-LAN unavailable' }),
  startWolRelay: async () => ({ ok: false, running: false }),
  stopWolRelay: async () => ({ ok: false, running: false }),
  getWolRelayStatus: async () => ({ ok: false, running: false, relayUrl: '' }),
  getDeviceSetupStatus: async () => ({ ok: false, tailscaleInstalled: false, tailscaleConnected: false, batteryUnrestricted: false }),
  openTailscaleSetup: async () => ({ ok: false }),
  openBatterySettings: async () => ({ ok: false }),
  openPowerSettings: async () => ({ ok: false }),
  scanQrCode: async () => ({ cancelled: true }),
  syncTvWatchNext: async () => ({ ok: false }),
  syncTvPreviewChannel: async () => ({ ok: false })
}
const electronDefaults = {
  exit: noopVoid,
  cacheFlushed: noopVoid,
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
  onFlushCache: noopVoid,
  onClosing: noopVoid,
  closingDone: noopVoid,
  openTorrentDevTools: noopVoid,
  openDevTools: noopVoid,
  setUnreadCount: noopVoid,
  setDiscordRPC: noopVoid,
  setPresence: noopVoid,
  clearPresence: noopVoid,
  showTextContextMenu: noopVoid,
  onSelectContextText: noopVoid,
  getYouTube: async () => 'https://www.youtube-nocookie.com'
}
const localIndexDefaults = {
  supported: false,
  getStatus: async () => ({ supported: false, running: false, seedReady: false, seedEpisodes: 0, config: { enabled: false } }),
  detectNetwork: async () => ({ tailscaleIp: null, tailscaleInterface: null, lanIp: null, lanInterface: null }),
  syncExtension: async () => false,
  configure: async () => ({ supported: false, running: false, error: 'Desktop only' }),
  start: async () => ({ supported: false, running: false, error: 'Desktop only' }),
  stop: async () => ({ supported: false, running: false }),
  refreshSeed: async () => ({ supported: false, running: false }),
  cancelImport: async () => false,
  sendBuildUpdate: noopVoid,
  sendBuildResult: noopVoid,
  onStatus: () => noopVoid,
  onProgress: () => noopVoid,
  onBuildRequest: () => noopVoid
}
const remoteHostDefaults = {
  supported: false,
  getStatus: async () => ({ supported: false, running: false, config: { enabled: false } }),
  configure: async () => ({ supported: false, running: false, error: 'Desktop only' }),
  regenerateToken: async () => ({ supported: false, running: false }),
  createPairingCode: async () => ({ supported: false, running: false }),
  syncLibrary: async () => false,
  syncProgress: async () => false,
  syncProfile: async () => null,
  sendCast: async () => ({ ok: false, error: 'Desktop only' }),
  runStorageCleanup: async () => ({ ok: false, deleted: [], freedBytes: 0 }),
  discoverLan: async () => [],
  getWolStatus: async () => ({ ok: false, mac: '', osReady: false, steps: [] }),
  autoConfigureWol: async () => ({ ok: false, error: 'Desktop only' }),
  sendWol: async () => ({ ok: false, error: 'Desktop only' }),
  openSystemHelper: async () => ({ ok: false }),
  sendDownloadResult: noopVoid,
  onStatus: () => noopVoid,
  onDownloadRequest: () => noopVoid,
  onProgressUpdate: () => noopVoid,
  onProfileUpdate: () => noopVoid,
  onEpisodeDeleted: () => noopVoid
}
const mpvDefaults = {
  supported: false,
  attachCanvas: noopVoid,
  detachCanvas: noopVoid,
  init: async () => ({ ok: false, error: 'libmpv bridge unavailable' }),
  resize: noopVoid,
  setViewport: noopVoid,
  load: async () => ({ ok: false, error: 'libmpv bridge unavailable' }),
  stop: noopAsyncVoid,
  command: noopAsyncVoid,
  setProperty: noopAsyncVoid,
  getProperty: async () => null,
  addSubtitleContent: async () => ({ ok: false }),
  getStats: async () => ({}),
  screenshot: async () => null,
  getThumbnail: async () => null,
  listShaders: async () => ({ ok: false, supported: false, anime4kInstalled: false, anime4kCount: 0, customShaders: [] }),
  installAnime4K: async () => ({ ok: false, error: 'Shader installation is not available on this platform' }),
  removeAnime4K: async () => ({ ok: false }),
  importShaders: async () => ({ ok: false, cancelled: true, imported: [], rejected: [] }),
  importShaderContent: async () => ({ ok: false, error: 'Not supported on this platform' }),
  deleteCustomShader: async () => ({ ok: false }),
  openShadersFolder: async () => false,
  enterPiP: async () => ({ entered: false }),
  onEvent: () => noopVoid,
  onFrameRendered: () => noopVoid
}
/**
 * A system's bridge with every member the app calls: what the system does not expose is the stand-in from above (it does
 * nothing). The bridges were taken whole, so one member missing on one system was a call of `undefined`: on Android the
 * page's set-up of the download engine threw at `onSeasonalFileMappings`, the error was swallowed, and no listener after it
 * was registered (half-built audit 2026-11-12, HB09).
 * @template T @param {any} exposed @param {T} standIns @returns {T}
 */
const filled = (exposed, standIns) => (exposed && typeof exposed === 'object' ? Object.assign({}, standIns, exposed) : standIns)
export const TORRENT = filled(window.torrent, torrentDefaults)
export const COMMON = filled(window.common, commonDefaults)
export const ANDROID = filled(window.android, androidDefaults)
export const ELECTRON = filled(window.electron, electronDefaults)
export const LOCAL_INDEX = filled(window.localIndex, localIndexDefaults)
export const REMOTE_HOST = filled(window.remoteHost, remoteHostDefaults)
export const MPV = filled(window.mpv, mpvDefaults)