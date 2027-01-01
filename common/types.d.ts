import type { SvelteComponentTyped } from 'svelte'

export {}

declare global {
  interface Window {
    torrent: {
      reload: () => void
      onCrash: (callback: () => void) => void
      onRequest: (callback: (updateVersion: any) => void) => void
      debug: (debug: any) => void
      rescan: () => Promise<void>
      scrape: (id: any, infoHashes: any) => Promise<any>
      stream: (id: any, hash: any, magnet: any, base64: any) => void
      stage: (id: any, hash: any) => void
      complete: (hash: any) => void
      unload: (data: any) => void
      untrack: (hash: any, opts?: any) => void
      untrackMany: (hashes: any[], opts?: any) => void
      pause: (hash: any) => void
      resume: (hash: any) => void
      setPriority: (hash: any, priority: any) => void
      dropEpisode: (hash: any, file: any) => void
      bringFile: (hash: any, file: any) => void
      leaveFile: (hash: any, file: any) => void
      reannounce: (hash: any) => void
      onStats: (callback: (data: any) => void) => void
      onFiles: (callback: (data: any) => void) => void
      onSeasonalFileMappings: (callback: (data: any) => void) => void
      onSubtitles: (cbFiles: (data: any) => void) => void
      offSubtitles: () => void
      onProgress: (callback: (data: any) => void) => void
      onCurrentStats: (callback: (data: any) => void) => void
      onExternalReady: (callback: (data: any) => void) => void
      onExternalWatched: (callback: (data: any) => void) => void
      onAndroidExternal: (callback: (data: any) => void) => void
      onLoaded: (callback: (data: any) => void) => void
      onUntrack: (callback: (data: any) => void) => void
      onUntrackMany: (callback: (data: any) => void) => void
      onAway: (callback: (data: any) => void) => void
      onRefused: (callback: (data: any) => void) => void
      onStage: (callback: (data: any) => void) => void
      onSeed: (callback: (data: any) => void) => void
      onComplete: (callback: (data: any) => void) => void
      onCompletedStats: (callback: (data: any) => void) => void
      setPlayback: (current: any, external: any) => void
      openDirectStream: (opts: any) => void
      closeDirectStream: (id: any) => void
      sendDirectChunk: (id: any, chunk: any) => void
      sendDirectEnd: (id: any) => void
      sendDirectError: (id: any, err: any) => void
      onDirectRead: (callback: (data: any) => void) => void
      onDirectCancel: (callback: (data: any) => void) => void
      restoreSession: (staging: any, seeding: any, completed: any, current: any) => void
      launchExternal: (current: any) => void
      updateNetwork: (status: any) => void
      updateSettings: (settings: any) => void
      onNotify: (callback: (type: string, detail: any) => void) => void
      portRequest: (settings: any) => Promise<void>
      isPortReady: () => boolean
      whenPortReady: (timeoutMs?: number) => Promise<boolean>
    }
    common: {
      getAppVersion: () => Promise<string>
      getPlatformInfo: () => { platform: string; arch: string; flatpak: string | undefined; session: string; development: boolean; manualInstall: boolean }
      getDeviceInfo: () => Promise<any>
      exportLog: () => Promise<any>
      resetLog: () => Promise<any>
      notify: (opts: any) => void
      windowReady: () => void
      openURI: (uri: string) => Promise<any>
      malTrailers: (id: number) => Promise<any[]>
      animeThemes: (id: number) => Promise<any[]>
      malEpisodes: (id: number) => Promise<any>
      extensionFetch: ((url: string, init?: any) => Promise<any>) | null
      pickFile: (title: string) => Promise<string>
      pickVideoFile: () => Promise<any>
      openLocalVideo: (filePath: string) => Promise<any>
      openDroppedVideo: (file: any) => Promise<any>
      pickFolder: (title?: string) => Promise<string>
      listVideoFiles: (roots: string[]) => Promise<{ files: any[]; errors: any[] }>
      watchLibraryFolders: (roots: string[]) => Promise<number>
      onLibraryFoldersChanged: (callback: (data: any) => void) => void
      datePatterns: () => any
      deleteFiles: (paths: string[]) => Promise<{ deleted: string[]; failed: any[] }>
      diskSpace: () => Promise<any[]>
      defaultDownloadFolder: () => Promise<string | null>
      revealInFolder: (filePath: string) => Promise<any>
      pathExists: (filePath: string) => Promise<boolean>
      linkAccount: (uri: string) => Promise<any>
      handleProtocol: (data: any) => void
      setUpdateChannel: (channel: 'stable' | 'nightly') => void
      checkForUpdates: (channel: 'stable' | 'nightly') => void
      onUpdateAvailable: (callback: (updateVersion: any) => void) => void
      onUpdateDownloaded: (callback: (updateVersion: any) => void) => void
      onUpdateProgress: (callback: (progress: number) => void) => void
      onUpdateAborted: (callback: (aborted: boolean) => void) => void
      onUpdateRefused?: (callback: (sentence: string) => void) => void
      quitAndInstall: () => void
      onLobbyInvite: (callback: (link: string, fromApp?: boolean) => void) => void
      onRequestPage: (callback: (page: any) => void) => void
      onRequestModal: (callback: (modal: any, opts: any) => void) => void
      onProviderToken: (callback: (provider: any, opts: any) => void) => void
      onRequestPlay: (callback: (opts: any) => void) => void
    }
    android?: {
      minimize: () => void
      mediaServerFetch?: ((opts: any) => Promise<any>) | null
      startRemoteEvents?: ((opts: any) => Promise<any>) | null
      stopRemoteEvents?: (() => Promise<any>) | null
      onRemoteSseEvent?: ((cb: (ev: any) => void) => () => void) | null
      onRemoteSseState?: ((cb: (ev: any) => void) => () => void) | null
      exit: () => void
      toast: (text: string, duration?: 'short' | 'long') => Promise<void>
      onBackButton: (callback: (event: any) => void) => void
      onAppStateChange: (callback: (state: any) => void) => void
      onPictureInPictureModeChanged: (callback: (inPiP: boolean) => void) => void
      onMediaAction: (callback: (action: string, position?: number) => void) => void
      setMediaSession: (state: any) => void
      exitPiP: () => void
      hideStatusBar: () => void
      showStatusBar: () => void
      setSystemStyle: (style: 'LIGHT' | 'DARK') => void
      setThemeBackground: (preset: 'default-dark' | 'default-amoled', backgroundColor?: string) => void
      requestFileAccess: () => Promise<{ granted: boolean; error?: string | null }>
      launchExternal: (url: string) => Promise<void>
      discoverRemoteServers: (timeoutMs?: number) => Promise<any[]>
      wakeOnLan: (mac: string) => Promise<any>
      startWolRelay: (opts?: any) => Promise<any>
      stopWolRelay: () => Promise<any>
      getWolRelayStatus: () => Promise<any>
      getDeviceSetupStatus: () => Promise<any>
      getNetworkTransport?: (() => Promise<any>) | null
      onNetworkTransportChange?: ((cb: (ev: any) => void) => () => void) | null
      openTailscaleSetup: () => Promise<any>
      openBatterySettings: () => Promise<any>
      openPowerSettings: () => Promise<any>
      scanQrCode: () => Promise<any>
      startVoiceSearch: (prompt?: string) => Promise<any>
      updateResumeShortcut: (opts?: any) => Promise<any>
      notifyNewRemoteEpisode: (opts?: any) => Promise<boolean>
      scheduleCalendarReminders: (opts?: any) => Promise<boolean>
      syncTvWatchNext: (opts?: any) => Promise<any>
      syncTvPreviewChannel: (opts?: any) => Promise<any>
    }
    electron?: {
      exit: () => void
      cacheFlushed: () => void
      setDoH: (url: string) => void
      getAngle: () => Promise<string>
      setAngle: (angle: any) => void
      setTheme: (preset: 'default-dark' | 'default-amoled', backgroundColor?: string) => void
      isMinimized: () => Promise<boolean>
      isFullScreen: () => Promise<boolean>
      onMinimize: (callback: (isMinimized: boolean) => void) => void
      onFullScreen: (callback: (isFullScreen: boolean) => void) => void
      hideWindow: () => void
      showAndFocus: () => void
      onExitIntent: (callback: () => void) => void
      onFlushCache: (callback: () => void) => void
      onClosing: (callback: () => void) => void
      closingDone: () => void
      openTorrentDevTools: () => void
      openDevTools: () => void
      setUnreadCount: (notificationCount: number) => void
      setDiscordRPC: (state: any) => void
      setPresence: (activity: any) => void
      clearPresence: () => void
      showTextContextMenu: (opts?: any) => void
      onSelectContextText: (callback: (data: any) => void) => void
      getYouTube: () => Promise<string>
      getLoginItem: () => Promise<any>
      setLoginItem: (opts: any) => Promise<any>
      updateTrayStatus: (opts: any) => void
      onTrayAction: (callback: (action: string) => void) => () => void
    }
    mpv?: {
      supported: boolean
      attachCanvas: (canvas: HTMLCanvasElement) => void
      detachCanvas: () => void
      init: (opts?: any) => Promise<any>
      resize: (w: number, h: number, hdr?: boolean) => void
      setViewport: (opts: any) => void
      load: (opts: any) => Promise<any>
      stop: () => Promise<void>
      command: (...args: any[]) => Promise<void>
      setProperty: (name: string, value: any) => Promise<void>
      getProperty: (name: string, format?: string) => Promise<any>
      addSubtitleContent: (opts: any) => Promise<any>
      getStats: () => Promise<any>
      screenshot: (opts?: any) => Promise<any>
      getThumbnail: (opts: any) => Promise<any>
      listShaders: () => Promise<any>
      importShaders: () => Promise<any>
      importShaderContent: (opts: any) => Promise<any>
      deleteCustomShader: (name: string) => Promise<any>
      openShadersFolder: () => Promise<boolean>
      getAudioDevices: () => Promise<any[]>
      getSubtitleText: () => Promise<{ primary: string; secondary: string }>
      saveScreenshot: (opts: any) => Promise<any>
      checkSubSync: () => Promise<any>
      syncSubtitle: (opts: any) => Promise<any>
      getRecorderStatus: () => Promise<any>
      installClipEngine: () => Promise<any>
      removeClipEngine: () => Promise<any>
      syncClipEngine: () => Promise<any>
      onClipEngineProgress: (cb: (ev: any) => void) => () => void
      exportClip: (opts: any) => Promise<any>
      cancelClipExport: () => Promise<boolean>
      openClipsFolder: () => Promise<boolean>
      listSubtitleFonts: () => Promise<any>
      importSubtitleFont: () => Promise<any>
      deleteSubtitleFont: (name: string) => Promise<any>
      enterPiP: (opts?: any) => Promise<any>
      onEvent: (cb: (ev: any) => void) => () => void
      onFrameRendered: (cb: () => void) => () => void
    }
    localIndex?: Record<string, any>
    remoteHost?: Record<string, any>
    lanSync?: Record<string, any>
    seasonal?: Record<string, any>
    syncplay?: Record<string, any>
  }

  interface ScreenOrientation {
    lock: Function
  }
}

declare module '*.svelte' {
  export default SvelteComponentTyped
}
