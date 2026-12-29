const mode = process.env.NODE_ENV?.trim() || 'development'
const isDev = mode === 'development'

const config = {
  appId: isDev ? 'watch.shiro.dev' : 'watch.shiro',
  appName: isDev ? 'Shiro (Debug)' : 'Shiro',
  webDir: 'build',
  android: {
    // Capacitor would write every call to a plugin with all it is given to the system log of a debug build, and so the token of the PC host.
    loggingBehavior: 'none',
    buildOptions: {
      keystorePath: './watch.shiro',
      keystorePassword: '',
      keystoreAlias: 'watch.shiro'
    },
    webContentsDebuggingEnabled: isDev
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 10_000
    },
    CapacitorHttp: {
      enabled: true
    },
    CapacitorNodeJS: {
      nodeDir: 'nodejs',
      startMode: 'manual'
    },
    LocalNotifications: {
      sound: 'ic_notification.wav'
    },
    SystemBars: {
      insetsHandling: 'disable',
      style: 'DARK'
    }
  },
  server: {
    cleartext: true
  }
}

if (isDev && process.env.CAP_BUNDLED !== '1') config.server.url = 'http://localhost:5001/index.html'

module.exports = config