import 'quartermoon/css/quartermoon-variables.css'
import '@fontsource-variable/nunito'
import { cacheReady, migrationStatus } from '@/modules/cache.js'
import '@/css.css'
import '@/themes.css'
import '@/typography.css'
import '@/shiru.css'
import { installTitleTips } from '@/modules/lib/hoverTip.js'
import { ignoreInterruptedPlay } from '@/modules/lib/playInterrupted.js'
import { startForkNotice } from '@/modules/forkNotice.js'

// Native title tooltips are drawn as the app's styled tip instead (owner 2026-11-01).
installTitleTips()
// A pause or a new file before playback starts is not an error (lib/playInterrupted.js).
ignoreInterruptedPlay()
// Once per install: this app is a fork, and where to support the original author (forkNoticeCore.js).
startForkNotice()

let migration = null
const unsubscribe = migrationStatus.subscribe(value => {
  if (value !== null && !migration) {
    import('./Migration.svelte').then(({ default: Migration }) => {
      migration = new Migration({ target: document.body })
    })
  }
})

await cacheReady()
unsubscribe()
if (migration) {
  migration.$set({ done: true })
  setTimeout(() => migration.$destroy(), 1_050)
}

const { default: App } = await import('./App.svelte')
new App({ target: document.body })