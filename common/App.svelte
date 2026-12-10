<script context='module'>
  import { COMMON } from '@/modules/bridge.js'
  import { writable } from 'simple-store-svelte'
  import { page, modal, destroyHistory, enableHistory } from '@/modules/navigation.js'

  export const statusTransition = writable(false)
</script>

<script>
  import Bottombar from '@/components/navigation/Bottombar.svelte'
  import Sidebar from '@/components/navigation/Sidebar.svelte'
  import Router from '@/routes/Router.svelte'
  import DownloadFolderDialog from '@/components/DownloadFolderDialog.svelte'
  import FirstLaunchSetupModal from '@/components/FirstLaunchSetupModal.svelte'
  import ExtensionSetupModal from '@/components/ExtensionSetupModal.svelte'
  import ConfirmDialog from '@/components/ConfirmDialog.svelte'
  import ForkNoticeModal from '@/components/ForkNoticeModal.svelte'
  import BulkGrabConfirmDialog from '@/components/BulkGrabConfirmDialog.svelte'
  import DetailsModal from '@/modals/details/DetailsModal.svelte'
  import TorrentModal from '@/modals/torrent/TorrentModal.svelte'
  import OverridesModal from '@/modals/OverridesModal.svelte'
  import AirDatesModal from '@/modals/AirDatesModal.svelte'
  import AnimeNoteModal from '@/components/AnimeNoteModal.svelte'
  import Menubar from '@/components/Menubar.svelte'
  import UpdateModal from '@/modals/UpdateModal.svelte'
  import ProfilesModal from '@/modals/ProfilesModal.svelte'
  import NotificationModal from '@/modals/notification/NotificationModal.svelte'
  import EpisodePickerModal from '@/modals/episode/EpisodePickerModal.svelte'
  import MinimizeModal from '@/modals/MinimizeModal.svelte'
  import Status from '@/components/Status.svelte'
  import DownloadDrawer, { downloadDrawerVisible } from '@/routes/library/components/DownloadDrawer.svelte'
  import RemoteDownloadsDrawer from '@/routes/library/components/RemoteDownloadsDrawer.svelte'
  import TvRemoteModal from '@/modals/TvRemoteModal.svelte'
  import TvCastModeBar from '@/components/TvCastModeBar.svelte'
  import TvRemoteHint from '@/components/TvRemoteHint.svelte'
  import { remoteServerEnabled } from '@/modules/remoteServer/client.js'
  import DecisionBanner from '@/components/banner/DecisionBanner.svelte'
  import { SUPPORTS } from '@/modules/support.js'
  import { startDecisionQueue } from '@/modules/seasonal/grab/decisionQueue.js'
  import { status } from '@/modules/networking.js'
  import { Toaster } from 'svelte-sonner'
  import { onMount, onDestroy } from 'svelte'
  import { initGamepadNavigation } from '@/modules/lib/gamepadNavigate.js'
  import { focusPageEntry } from '@/modules/lib/dpadNavigate.js'
  import { MPV } from '@/modules/bridge.js'
  import { settings as appSettings } from '@/modules/settings.js'
  import '@/modules/themes.js'

  /** My calendar's schedule editor, loaded once the app has started (it brings the calendar's module with it). */
  let WatchPlanModal = null
  // The release-picker bench is a developer tool: only a development build loads it.
  let PickerBench = null
  if (process.env.NODE_ENV === 'development') import('@/components/PickerBench.svelte').then((module) => { PickerBench = module.default })

  let currentStatus = status.value
  let transitionTimer
  const unsubscribeMonitor = status.subscribe(value => {
    if (value !== currentStatus) {
      clearTimeout(transitionTimer)
      statusTransition.set(true)
      transitionTimer = setTimeout(() => statusTransition.set(false), 2_500)
      transitionTimer.unref?.()
      currentStatus = value
    }
  })

  let isFullscreen = !!document.fullscreenElement
  function updateFullscreen() {
    isFullscreen = !!document.fullscreenElement
  }

  // Phone-only isolation: hide Bottombar when full-screen sheets (Details, Release Picker) or Player are open.
  $: if (SUPPORTS.isPhone && typeof document !== 'undefined') {
    const hideBottom = $page === page.PLAYER || Boolean($modal?.[modal.ANIME_DETAILS]) || Boolean($modal?.[modal.TORRENT_MENU])
    document.documentElement.classList.toggle('phone-hide-bottombar', hideBottom)
  }

  let stopGamepadNav = null
  onMount(() => {
    if (SUPPORTS.isPhone && !SUPPORTS.isTV && !document.documentElement.classList.contains('tv')) {
      document.documentElement.classList.add('phone')
    }
    enableHistory()
    COMMON.windowReady()
    stopGamepadNav = initGamepadNavigation({ isInPlayer: () => page.value === page.PLAYER })
    document.addEventListener('fullscreenchange', updateFullscreen)
    startDecisionQueue()
    // Seasonal feature pack (decoupled) — no-op until enabled in Settings
    import('@/modules/seasonal/index.js').then(({ registerSeasonal }) => registerSeasonal())
    // Library disk map: load cache, verify stale paths, optional full rescan on startup
    import('@/modules/library/index.js').then(({ initLibrary }) => initLibrary())
    // Extension first-time setup & embedded local index server bridge
    import('@/modules/extensions/localIndex.js').then(({ initLocalIndexBridge }) => initLocalIndexBridge())
    // Pre-add default anime-index extension repo link once (disabled by default)
    import('@/modules/extensions/manager.js').then(({ extensionManager }) => extensionManager.seedDefaultSources?.())
    // Remote companion host (desktop) & client (TV/mobile/desktop) for offloading downloads & LAN streaming (R528 / item 2.51)
    import('@/modules/remoteServer/hostBridge.js').then(({ initRemoteHostBridge }) => initRemoteHostBridge())
    import('@/modules/remoteServer/client.js').then(({ initRemoteServerClient }) => initRemoteServerClient())
    // My calendar: its watchers and reminders start before the first LAN merge, so a schedule that arrives is seen by them.
    const calendarReady = import('@/modules/seasonal/watchCalendar.js')
      .then(({ initWatchCalendar }) => initWatchCalendar())
      .catch((err) => console.warn('[watchCalendar] could not start', err?.message || err))
    import('@/routes/seasonal/components/WatchPlanModal.svelte').then((m) => { WatchPlanModal = m.default }).catch(() => {})
    // Automatic local-network library sync (offline library, notes, episode progress in episodes & minutes/seconds — never app settings)
    calendarReady.then(() => import('@/modules/lanSync/client.js')).then(({ initLanLibrarySync }) => initLanLibrarySync())
    import('@/modules/remoteServer/tvCast.js').then(({ initTvCastReceiver }) => initTvCastReceiver())
    import('@/modules/remoteServer/tvWatchNext.js').then(({ initTvWatchNext }) => initTvWatchNext())
    import('@/modules/storageCleanup.js').then(({ initSmartStorageCleanup }) => initSmartStorageCleanup())
    if (!SUPPORTS.isAndroid) {
      MPV.syncClipEngine(Boolean(appSettings.value?.clipRecorderEnabled)).catch(() => {})
    }
    // Household TV startup profile picker when 2+ profiles exist on Android TV.
    if (SUPPORTS.isTV) {
      // Auto-focus the initial page entry control on TV boot so the remote cursor is immediately visible.
      setTimeout(() => {
        if (!modal.length && (!document.activeElement || document.activeElement === document.body)) {
          focusPageEntry()
        }
      }, 600)
      let alreadyPicked = false
      try { alreadyPicked = sessionStorage.getItem('tvProfilePicked') === '1' } catch {}
      if (!alreadyPicked) {
        Promise.all([
          import('@/modules/settings.js'),
          import('@/modules/firstLaunchSetup.js')
        ]).then(([{ settings: appSettings, profiles: savedProfiles, alToken, malToken }, { shouldShowFirstLaunchSetup }]) => {
          const total = (alToken || malToken ? 1 : 0) + (savedProfiles.value?.length || 0)
          const onboardingPending = shouldShowFirstLaunchSetup(appSettings.value, {
            keepsDownloadRecords: !SUPPORTS.isTV,
            isAndroid: SUPPORTS.isAndroid
          })
          if (!onboardingPending && appSettings.value?.tvProfilePicker !== false && total >= 2 && !modal.length) {
            modal.open(modal.PROFILE, { tvPicker: true })
          }
        }).catch(() => {})
      }
    }
  })
  onDestroy(() => {
    stopGamepadNav?.()
    destroyHistory()
    unsubscribeMonitor()
    clearTimeout(transitionTimer)
    document.removeEventListener('fullscreenchange', updateFullscreen)
  })
</script>

<MinimizeModal />
<UpdateModal />
<div class='page-wrapper with-transitions bg-dark position-relative pl-safe-area pr-navigation-safe-area' class:home-bleed={$page === page.HOME} data-sidebar-type='overlayed-all'>
  <Status />
  <Menubar />
  <Sidebar />
  <Bottombar />
  <DownloadFolderDialog />
  <FirstLaunchSetupModal />
  <ExtensionSetupModal />
  <ConfirmDialog />
  <ForkNoticeModal />
  <AnimeNoteModal />
  {#if WatchPlanModal}<svelte:component this={WatchPlanModal} />{/if}
  <BulkGrabConfirmDialog />
  <TvRemoteModal />
  <TvCastModeBar />
  <TvRemoteHint />
  <div class='overflow-hidden content-wrapper h-full d-flex flex-column' class:status-transition={$statusTransition}>
    <Toaster visibleToasts={2} position='top-right' theme='dark' richColors duration={10_000} closeButton toastOptions={{class: `${$page === page.SETTINGS && !SUPPORTS.isTV ? 'mt-70 mt-lg-0' : ''} ${$page === page.PLAYER && isFullscreen && (!$modal || !modal.length) ? 'd-none' : ''}`}} />
    <DetailsModal />
    <TorrentModal />
    <OverridesModal />
    <AirDatesModal />
    <NotificationModal />
    <EpisodePickerModal />
    <ProfilesModal />
    <svelte:component this={PickerBench} />
    <div class='router-slot flex-1 min-h-0 overflow-hidden position-relative'>
      <Router bind:statusTransition={$statusTransition} />
    </div>
    {#if !isFullscreen}
      <div class='app-bottom-dock'>
        {#if !$downloadDrawerVisible}
          <DecisionBanner mode='floating' />
        {/if}
        <!-- An Android TV keeps nothing locally (owner rule R528); when paired with a PC or custom server (item 2.51),
             show a read-only remote downloads & saved-episodes drawer instead of a local DownloadDrawer. -->
        {#if !SUPPORTS.isTV}
          <DownloadDrawer appLevel />
        {/if}
        {#if $remoteServerEnabled && (SUPPORTS.isTV || SUPPORTS.isAndroid)}
          <RemoteDownloadsDrawer />
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .page-wrapper {
    height: calc(100% - var(--bottombar-height) - max(0px, calc(var(--safe-area-navigation-bottom) - var(--safe-area-gesture-bottom)))) !important;
  }
  .content-wrapper {
    white-space: pre-line;
    top: 0 !important;
  }
  .page-wrapper > .content-wrapper {
    margin-left: var(--sidebar-minimised) !important;
    width: calc(100% - var(--sidebar-minimised)) !important;
    height: calc(100% - var(--wrapper-offset, 0px)) !important;
  }
  /* On Home (desktop), let the hero backdrop bleed edge-to-edge behind the transparent left sidebar while keeping modals and bottom docks clear of it. */
  @media (min-width: 769px) {
    .page-wrapper.home-bleed > .content-wrapper {
      margin-left: 0 !important;
      width: 100% !important;
    }
    .page-wrapper.home-bleed > .content-wrapper > :global(.modal-soft),
    .page-wrapper.home-bleed > .content-wrapper > :global(.modal-full) {
      left: var(--sidebar-minimised) !important;
      width: calc(100% - var(--sidebar-minimised)) !important;
    }
    .page-wrapper.home-bleed .app-bottom-dock {
      padding-left: var(--sidebar-minimised);
    }
  }
  .router-slot {
    min-height: 0;
  }
  /* Android libmpv full-screen / PiP: transparent WebView lets the native SurfaceView behind it render at full speed. */
  :global(html.mpv-transparent-surface),
  :global(html.mpv-transparent-surface body),
  :global(html.mpv-transparent-surface) .page-wrapper,
  :global(html.mpv-transparent-surface) .content-wrapper,
  :global(html.mpv-transparent-surface) .router-slot {
    background: transparent !important;
    background-color: transparent !important;
  }
  @media (max-width: 768px) {
    .page-wrapper {
      height: calc(100% - var(--bottombar-height) - max(var(--safe-area-navigation-bottom), var(--safe-area-gesture-bottom))) !important;
    }
  }
</style>
