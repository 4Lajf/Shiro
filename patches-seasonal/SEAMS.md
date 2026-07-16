# Seasonal seams (upstream touch points)

Keep these diffs tiny. Everything else lives under `common/modules/seasonal/**` and `common/routes/seasonal/**`.

## `common/App.svelte`
- On mount: dynamic `import('@/modules/seasonal').then(({ registerSeasonal }) => registerSeasonal())`

## `common/routes/Router.svelte`
- Import `SeasonalHomePage` + `useSeasonalHome`
- Import `WeekSchedulePage` + `useWeekSchedule`
- When `$page === page.HOME && $useSeasonalHome` → `<SeasonalHomePage />`, else stock `<HomePage />`
- When `$page === page.SCHEDULE && $useWeekSchedule` → `<WeekSchedulePage />`, else stock `<SchedulePage />`

## `common/routes/settings/SettingsPage.svelte`
- Import `SeasonalTab` + `CalendarDays` icon
- Add `seasonal` group in `groups`
- Insert `<Tab><SeasonalTab /></Tab>` after Extensions (before Profiles skip)

## Related stock settings (Schedule UX)
- `common/modules/util.js` defaults: `airingTimeOneLine`
- `InterfaceTab.svelte`: airing time one-line toggle
- `SchedulePage.svelte` / `SearchBar.svelte`: list filter button always cycles Show All → Hide My Anime → Show My Anime on Schedule
- Cards / skeleton: `text-nowrap` when `airingTimeOneLine`

## Electron AutoGrab seams
- `electron/src/main/app.js` → `attachSeasonal(this)` after tray create
- `electron/src/main/seasonal/**` → Nyaa fetch, ledger, IPC (`seasonal:*`)
- `electron/src/preload/preload.js` → `window.seasonal`
- `common/modules/bridge.js` → `SEASONAL` noop defaults
- Renderer: `common/modules/seasonal/grab/client.js` owns work-queue sweep + poll + enqueue via stock `stage()`
- Status: `grab/statusBridge.js` maps torrent stores → ledger `queued` / `downloading` / `ready`
