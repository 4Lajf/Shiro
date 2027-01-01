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
      // Keep TV viewers inside Shiro (matches Android TV preload); only allow validated http(s) links in desktop browser preview.
      if (isRealWebOS) return
      try {
        const parsed = new URL(String(uri || '').trim())
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          window.open(parsed.href, '_blank', 'noopener,noreferrer')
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
