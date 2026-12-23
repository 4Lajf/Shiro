// Minimal window.common preload bridge for LG webOS TV / browser companion mode.
// Keeps every shared COMMON.* call in common/ safe with zero Electron/Capacitor dependencies.

if (typeof window !== 'undefined' && !window.common) {
  const isRealWebOS = typeof window.webOSSystem !== 'undefined' || /Web0S|webOS|NetCast/i.test(navigator.userAgent || '')
  window.common = {
    getPlatformInfo: () => ({
      platform: 'webos',
      arch: 'tv',
      isWebOS: true,
      realWebOS: isRealWebOS,
      development: process.env.NODE_ENV === 'development',
      manualInstall: false
    }),
    getAppVersion: async () => '1.0.0',
    getDeviceInfo: async () => ({
      model: isRealWebOS ? 'LG webOS TV' : 'webOS Browser Preview',
      platform: 'webos'
    }),
    windowReady: () => {},
    openURI: (uri) => {
      try {
        if (window.webOSSystem?.open) {
          window.webOSSystem.open(String(uri || ''))
        } else if (typeof uri === 'string' && /^https?:\/\//i.test(uri)) {
          window.open(uri, '_blank', 'noopener,noreferrer')
        }
      } catch {}
    },
    linkAccount: () => {},
    notify: () => {},
    exportLog: async () => {},
    resetLog: async () => {},
    onLink: () => () => {}
  }
}
