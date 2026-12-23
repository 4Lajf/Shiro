import { app, ipcMain, shell, screen } from 'electron'
import './shiruMain.js'
import { readFileSync } from 'fs'
import { join } from 'path'

import Store from './store.js'
import { makeOpener } from './windowGuard.js'
import { keepingTheSandbox } from './sandboxSwitches.js'
import { emulateMode, isDev } from './userDataInit.js'

export const store = new Store(app.getPath('userData'), 'persist.json', { angle: 'default', presetTheme: 'default-dark' })
export const development = isDev

const VALID_PRESET_THEMES = new Set(['default-dark', 'default-amoled'])
export function sanitizePresetTheme (val) {
  const s = typeof val === 'string' ? val.trim() : ''
  return VALID_PRESET_THEMES.has(s) ? s : 'default-dark'
}

export function resolveThemeBackgroundHex (preset, customHex = '') {
  const safePreset = sanitizePresetTheme(preset)
  const hex = typeof customHex === 'string' ? customHex.trim() : ''
  if (/^#[0-9a-f]{6}$/i.test(hex)) return hex.toLowerCase()
  return safePreset === 'default-amoled' ? '#000000' : '#17191c'
}

const flags = [
  // Wayland GPU workaround that targeted Intel Iris.
  // Older Electron had weaker Wayland GPU support, newer versions handle it better. Using this now cause issues with hardware-accelerated decoding and shutdown hangs.
  // ...(process.env.XDG_SESSION_TYPE?.toLowerCase() === 'wayland' ? [['in-process-gpu']] : []),

  // GPU / rendering pipeline overrides (behavior varies across hardware and driver versions)
  // (Shiru: 'disable-gpu-sandbox' here and 'no-zygote' below are the original app's; neither is set: sandboxSwitches.js.)
  ['disable-gpu-sandbox'], ['disable-direct-composition-video-overlays'], ['double-buffer-compositing'], ['enable-zero-copy'], ['ignore-gpu-blocklist'], ['force_high_performance_gpu'],
  // Overlay behavior (generally safe, affects fullscreen layering behavior)
  ['enable-hardware-overlays', 'single-fullscreen,single-on-top,underlay'],
  // Safe performance-related features
  ['enable-features', 'PlatformEncryptedDolbyVision,CanvasOopRasterization,ThrottleDisplayNoneAndVisibilityHiddenCrossOriginIframes,UseSkiaRenderer,WebAssemblyLazyCompilation,AutoPictureInPictureForVideoPlayback'],
  // Note: FluentOverlayScrollbars and WindowsScrollingPersonality were used for smoother scrolling, but both have been deprecated and disabled by Chromium (see: https://issues.chromium.org/issues/359747082)

  // Disables Chromium UI layering + Encrypted Client Hello (ECH fallback cert errors break some CDNs like api.ani.zip)
  ['disable-features', 'WidgetLayering,EncryptedClientHello'],

  // Chromium behavior overrides (permissions, process model, throttling, media policy)
  ['autoplay-policy', 'no-user-gesture-required'], ['disable-notifications'], ['disable-logging'], ['disable-permissions-api'], ['no-zygote'], ['disable-renderer-backgrounding'],
  // Network throttling override (prevents Chromium from downscaling behavior on slow networks)
  ['force-effective-connection-type', '4G'],
  // Cache sizing (can improve media/image responsiveness, tradeoff is disk usage)
  ['disk-cache-size', '500000000']
]
for (const [flag, value] of keepingTheSandbox(flags)) app.commandLine.appendSwitch(flag, value)
const ALLOWED_ANGLES = new Set(['default', 'd3d11', 'd3d9', 'd3d11on12', 'gl', 'gles', 'metal', 'vulkan', 'swiftshader', 'warp'])
const sanitizeAngle = (val) => {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : ''
  return ALLOWED_ANGLES.has(s) ? s : 'default'
}
app.commandLine.appendSwitch('use-angle', sanitizeAngle(store.get('angle')))

ipcMain.handle('common:getAppVersion', () => getAppVersion())
// The app's one way to hand an address to the system: only a web address (http or https) is opened, never a file, a program or
// another scheme (windowGuard.js; security audit 2026-11-11).
export const openOutside = makeOpener(shell)
// A notification's own buttons carry the app's `shiru://` links as well.
export const openNotificationLink = makeOpener(shell, { appLinks: true })
ipcMain.handle('common:openURI', (event, uri) => openOutside(uri))
ipcMain.handle('electron:getAngle', () => sanitizeAngle(store.get('angle')))
ipcMain.on('electron:setAngle', (event, angle) => {
  if (!event?.sender || event.senderFrame?.parent !== null) return
  store.set('angle', sanitizeAngle(angle))
})
ipcMain.on('electron:setDoH', (event, dns) => {
  if (!event?.sender || event.senderFrame?.parent !== null) return
  try {
    const raw = String(dns || '').trim()
    if (!raw) {
      app.configureHostResolver({ secureDnsMode: 'off', secureDnsServers: [] })
      return
    }
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:') return
    app.configureHostResolver({
      secureDnsMode: 'secure',
      secureDnsServers: [parsed.href]
    })
  } catch (e) {}
})

app.setJumpList?.([
  {
    name: 'Frequent',
    items: [
      {
        type: 'task',
        program: 'shiru://syncplay/',
        title: 'Watch Together',
        description: 'Create a New Watch Together Lobby'
      },
      {
        type: 'task',
        program: 'shiru://donate/',
        title: 'Donate',
        description: 'Support This App'
      }
    ]
  }
])

export const windowBounds = { minWidth: 320, minHeight: 390 }

export function getWindowState() {
  const state = store.get('windowState') || {}
  return {
    bounds: getUsableBounds(state.bounds),
    isMaximized: state.isMaximized === true
  }
}

export function saveWindowState(window) {
  if (!window || window.isDestroyed() || window.isMinimized()) return
  const normalBounds = window.getNormalBounds()
  let bounds = normalBounds
  const isFullScreen = window.isFullScreen()
  if (window.isMaximized() || isFullScreen) {
    // The normal rectangle can remain on the previous display after a maximized or fullscreen move
    const currentDisplay = screen.getDisplayMatching(window.getBounds()).workArea
    const normalDisplay = screen.getDisplayMatching(normalBounds).workArea
    bounds = {
      ...normalBounds,
      x: currentDisplay.x + normalBounds.x - normalDisplay.x,
      y: currentDisplay.y + normalBounds.y - normalDisplay.y
    }
  }
  store.set('windowState', {
    bounds: getUsableBounds(bounds),
    isMaximized: isFullScreen ? store.get('windowState')?.isMaximized === true : window.isMaximized()
  })
}

export function getDefaultBounds() {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea
  let windowWidth
  let windowHeight
  if (emulateMode === 'mobile') {
    windowWidth = Math.min(width, 412)
    windowHeight = Math.min(height, 915)
  } else if (emulateMode === 'tv') {
    windowWidth = Math.min(width, 1280)
    windowHeight = Math.min(height, 720)
  } else {
    windowWidth = Math.max(windowBounds.minWidth, Math.min(width, Math.floor(width * 0.75)))
    windowHeight = Math.max(windowBounds.minHeight, Math.min(height, Math.floor(height * 0.75)))
  }
  return {
    width: windowWidth,
    height: windowHeight,
    x: x + Math.floor((width - windowWidth) / 2),
    y: y + Math.floor((height - windowHeight) / 2)
  }
}

function getUsableBounds(bounds) {
  const fallback = getDefaultBounds()
  if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width < windowBounds.minWidth || bounds.height < windowBounds.minHeight) return fallback

  let workArea = screen.getPrimaryDisplay().workArea
  if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y)) {
    let largestOverlap = 0
    for (const display of screen.getAllDisplays()) {
      const area = display.workArea
      const overlap = Math.max(0, Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)) *
        Math.max(0, Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y))
      if (overlap > largestOverlap) {
        largestOverlap = overlap
        workArea = area
      }
    }
    if (!largestOverlap) return fallback
  }

  const { x, y, width, height } = workArea
  const windowWidth = Math.min(bounds.width, width)
  const windowHeight = Math.min(bounds.height, height)
  return {
    width: windowWidth,
    height: windowHeight,
    x: Number.isFinite(bounds.x) ? Math.max(x, Math.min(bounds.x, x + width - windowWidth)) : x + Math.floor((width - windowWidth) / 2),
    y: Number.isFinite(bounds.y) ? Math.max(y, Math.min(bounds.y, y + height - windowHeight)) : y + Math.floor((height - windowHeight) / 2)
  }
}

function getAppVersion() {
  if (app.isPackaged) return app.getVersion()
  try {
    return JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8')).version
  } catch (error) {
    console.debug('Failed to read version from package.json', error)
    return app.getVersion()
  }
}