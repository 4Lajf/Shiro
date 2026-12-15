import { app } from 'electron'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const isDev = !app.isPackaged && process.env.NODE_ENV?.trim() === 'development'

// Dev-only Mobile (`412x915`, `pointer: coarse`) and TV (`1280x720`, `hover: none`, `pointer: none`) emulation.
// Never active in packaged production builds.
export const emulateMode = (() => {
  if (!isDev) return ''
  const raw = (process.env.SHIRU_EMULATE || app.commandLine.getSwitchValue('emulate') || '').trim().toLowerCase()
  return raw === 'mobile' || raw === 'tv' ? raw : ''
})()

export const instanceLabel = (() => {
  if (!isDev) return ''
  const explicit = (process.env.SHIRU_INSTANCE_LABEL || app.commandLine.getSwitchValue('instance-label') || '').trim()
  if (explicit) return explicit
  if (emulateMode === 'mobile') return 'Mobile Emulation'
  if (emulateMode === 'tv') return 'TV Emulation'
  return ''
})()

export const noAutoDevTools = isDev && (process.env.SHIRU_NO_DEVTOOLS === '1' || app.commandLine.hasSwitch('no-devtools'))

// In development, allow launching isolated Shiru instances (Watch Together / Syncplay, Mobile, TV)
// via `SHIRU_USER_DATA_DIR`, `--user-data-dir=...`, or `SHIRU_EMULATE=mobile|tv` before `util.js` opens persist.json or single-instance lock runs.
if (isDev) {
  if (emulateMode && !process.env.SHIRU_EMULATE) process.env.SHIRU_EMULATE = emulateMode

  const rawUserData = (process.env.SHIRU_USER_DATA_DIR || app.commandLine.getSwitchValue('user-data-dir') || '').trim()
  const customUserData = rawUserData && rawUserData !== 'undefined' && rawUserData !== 'null' ? rawUserData : ''
  const targetUserData = customUserData || (emulateMode ? join(tmpdir(), `shiru-dev-${emulateMode}`) : '')
  if (targetUserData) app.setPath('userData', targetUserData)

  // Match real Android phone (`pointer: coarse`, `hover: none`) and Android TV (`hover: none`, `pointer: none`)
  // CSS media queries natively inside Blink without mutating production stylesheets.
  if (emulateMode === 'mobile') {
    app.commandLine.appendSwitch('blink-settings', 'primaryPointerType=2,availablePointerTypes=2,primaryHoverType=1,availableHoverTypes=1')
    app.commandLine.appendSwitch('touch-events', 'enabled')
  } else if (emulateMode === 'tv') {
    app.commandLine.appendSwitch('blink-settings', 'primaryPointerType=1,availablePointerTypes=1,primaryHoverType=1,availableHoverTypes=1')
  }
}
