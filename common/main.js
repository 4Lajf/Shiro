import 'quartermoon/css/quartermoon-variables.css'
import '@fontsource-variable/nunito'
import { cacheReady, migrationStatus } from '@/modules/cache.js'
import '@/css.css'
import '@/themes.css'
import '@/typography.css'
import { installTitleTips } from '@/modules/lib/hoverTip.js'

// Native title tooltips are drawn as the app's styled tip instead (owner 2026-11-01).
installTitleTips()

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

// webpackPreload: the app's files are fetched while the stored data loads; nothing in them runs before the cache is ready.
const { default: App } = await import(/* webpackPreload: true */ './App.svelte')
new App({ target: document.body })