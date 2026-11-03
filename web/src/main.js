import '@fontsource-variable/nunito'
import { cacheReady } from '@/modules/cache.js'

// The app's settings store reads its stored values once the cache is up (common/main.js waits the same way).
await cacheReady()
const { loadWebSettings } = await import('./webSettings.js')
loadWebSettings()
const { default: App } = await import('./App.svelte')
new App({ target: document.body })
