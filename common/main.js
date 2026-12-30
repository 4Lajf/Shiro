if (process.env.NODE_ENV === 'development') window.ELECTRON_DISABLE_SECURITY_WARNINGS = true

import '@/base.css'
import '@fontsource-variable/nunito'
import { cache, cacheReady, migrationStatus } from '@/modules/cache.js'
import { ELECTRON } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { initPhoneLayoutSync } from '@/modules/layout.js'
import '@/css.css'
import '@/typography.css'
/* Canonical design tokens & theme/platform token overrides (replaces upstream common/themes.css;
   any future upstream edits to common/themes.css must be ported to common/styles/themes.css). */
import '@/styles/tokens.css'
import '@/styles/themes.css'
import '@/styles/primitives.css'
import '@/styles/platforms.css'
import '@/shiro.css'
import { installTitleTips } from '@/modules/lib/hoverTip.js'
import { installInputModality } from '@/modules/lib/dialogActions.js'
import { ignoreInterruptedPlay } from '@/modules/lib/playInterrupted.js'
import '@/modules/humanDateSetup.js' // dates and the clock by the viewer's hand-set Windows patterns, before anything is drawn

// Match capacitor/src/main/main.js platform classes (`:root.tv` / `:root.phone`) before first paint,
// and keep `:root.phone` aligned whenever a desktop/webview window enters the mobile viewport (<= 768px).
if (typeof document !== 'undefined') {
  if (SUPPORTS.isTV) {
    document.documentElement.classList.add('tv')
    document.documentElement.classList.remove('phone')
  } else {
    document.documentElement.classList.remove('tv')
    initPhoneLayoutSync()
  }
}

// Native title tooltips are drawn as the app's styled tip instead (owner 2026-11-01).
installTitleTips()
// Track mouse/touch vs keyboard modality so pointer-opened dialogs never flash stray button focus rings.
installInputModality()
// A pause or a new file before playback starts is not an error (lib/playInterrupted.js).
ignoreInterruptedPlay()

let migration = null
const unsubscribe = migrationStatus.subscribe(value => {
  if (value !== null && !migration) {
    import('./Migration.svelte').then(({ default: Migration }) => {
      migration = new Migration({ target: document.body })
    })
  }
})

await cacheReady()
// Pause CSS animations while the window is minimized/hidden without throttling PiP video frames or background timers.
ELECTRON.onMinimize?.((visible) => {
  document.body?.classList.toggle('window-minimized', !visible)
})
ELECTRON.onFlushCache(async () => {
  try {
    const { flushVolumeSettings } = await import('@/modules/player/volume.js')
    flushVolumeSettings()
    await cache.flush()
  } finally {
    ELECTRON.cacheFlushed()
  }
})
// Ensure batched history/resume writes are flushed promptly when the app is backgrounded or closed on any platform (PC, Phone, TV).
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cache.flush().catch(() => {})
  })
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    cache.flush().catch(() => {})
  })
}
unsubscribe()
if (migration) {
  migration.$set({ done: true })
  setTimeout(() => migration.$destroy(), 1_050)
}

const { default: App } = await import('./App.svelte')
new App({ target: document.body })