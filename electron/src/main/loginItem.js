/**
 * Starting Shiro with the system. Windows keeps the whole command, and Electron answers "on" only when it is asked with the very
 * arguments the entry was saved with (Electron's LoginItemSettingsOptions `args`): an entry saved without "start minimized" read as
 * off, and the setup window then saved it as off. So both forms are asked for.
 * Selftest: workerExit.selftest.mjs.
 */
const MINIMIZED = ['--minimized']

/** @param {{ openAtLogin?: boolean, startMinimized?: boolean }} [want] what `app.setLoginItemSettings` is given */
export function loginItemToSave (want) {
  const openAtLogin = Boolean(want?.openAtLogin)
  const startMinimized = openAtLogin && Boolean(want?.startMinimized)
  return { openAtLogin, openAsHidden: startMinimized, args: startMinimized ? MINIMIZED : [] }
}

/**
 * @param {(options: { args: string[] }) => { openAtLogin?: boolean, openAsHidden?: boolean }} getSettings `app.getLoginItemSettings`
 * @param {string} [platform]
 */
export function readLoginItem (getSettings, platform = process.platform) {
  const minimized = getSettings({ args: MINIMIZED })
  const plain = getSettings({ args: [] })
  // Only Windows tells the two apart by their arguments; macOS answers both alike.
  const startMinimized = Boolean(platform === 'win32' ? minimized.openAtLogin : plain.openAsHidden)
  return {
    supported: platform === 'win32' || platform === 'darwin',
    openAtLogin: Boolean(minimized.openAtLogin || plain.openAtLogin),
    startMinimized
  }
}
