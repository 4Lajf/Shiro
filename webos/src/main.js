import '../../capacitor/src/preload/webviewPolyfills.js'
import './preload.js'
import { cacheReady } from '@/modules/cache.js'

if (typeof window !== 'undefined') {
  // Register lazy JASSUB and hls.js loaders only in the webOS/browser bundle so Electron & Android builds carry zero extra bloat.
  window.__SHIRO_LOAD_JASSUB__ = () => import('jassub')
  window.__SHIRO_LOAD_HLS__ = () => import('hls.js')
}

function getChromeMajor () {
  const m = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
    ? /Chrome\/(\d+)/i.exec(navigator.userAgent)
    : null
  return m ? Number(m[1]) : 999
}

function detectFlexGapSupport () {
  if (getChromeMajor() < 84) return false
  if (typeof document === 'undefined' || !document.body) return true
  try {
    const flex = document.createElement('div')
    flex.style.display = 'flex'
    flex.style.flexDirection = 'column'
    flex.style.rowGap = '1px'
    flex.appendChild(document.createElement('div'))
    flex.appendChild(document.createElement('div'))
    document.body.appendChild(flex)
    const supported = flex.scrollHeight === 1
    flex.remove()
    return supported
  } catch {
    return true
  }
}

if (typeof document !== 'undefined') {
  document.documentElement.classList.add('tv', 'webos')
  document.documentElement.classList.remove('phone')
  if (!detectFlexGapSupport()) {
    document.documentElement.classList.add('webos-no-flex-gap')
  }
  // Chrome < 90 (webOS 6.0 & 22) lacks `overflow: clip`, so programmatic `.focus()` can accidentally scroll shell wrappers.
  if (getChromeMajor() < 90) {
    document.addEventListener('scroll', (e) => {
      const el = e.target
      if (el && el.classList && (el.classList.contains('page-wrapper') || el.classList.contains('content-wrapper'))) {
        if (el.scrollTop !== 0) el.scrollTop = 0
        if (el.scrollLeft !== 0) el.scrollLeft = 0
      }
    }, true)
  }
}

// Wait for IndexedDB cache initialization before importing navigation/settings stores.
cacheReady()
  .then(() => import('./remoteKeys.js'))
  .then(({ installWebOsRemoteKeys }) => installWebOsRemoteKeys())
  .catch(() => {})
