<script>
  import HomePage from '@/routes/home/HomePage.svelte'
  import MediaHandler, { nowPlaying as media } from '@/components/MediaHandler.svelte'
  import SettingsPage from '@/routes/settings/SettingsPage.svelte'
  import WatchTogether from '@/routes/w2g/WatchTogether.svelte'
  import WeekSchedulePage from '@/routes/seasonal/WeekSchedulePage.svelte'
  import ContinueWatchingPage from '@/routes/seasonal/ContinueWatchingPage.svelte'
  import LibraryPage from '@/routes/library/LibraryPage.svelte'
  import HistoryStatsPage from '@/routes/history/HistoryStatsPage.svelte'
  import Miniplayer from '@/components/Miniplayer.svelte'
  import SearchPage from '@/routes/search/SearchPage.svelte'
  import { writable } from 'simple-store-svelte'
  import { search, key } from '@/modules/sections.js'
  import { page, modal, playPage } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { pageFadeIn, pageFadeOut } from '@/modules/pageTransition.js'
  import { syncplayState } from '@/modules/syncplay/session.js'
  import { state as lobbyState } from '@/routes/w2g/WatchTogetherPage.svelte'

  export let statusTransition = false

  // The UI Kit is a developer page: only a development build loads it, so the app people install does not carry it.
  let ShowcasePage = null
  if (process.env.NODE_ENV === 'development') import('@/routes/showcase/ShowcasePage.svelte').then((module) => { ShowcasePage = module.default })

  const playbackPaused = writable(true)
  const miniplayerShelved = writable(false)

  $: hasMedia = !!($media && (Object.keys($media).length > 0))
  $: hasWatchSession = !!($syncplayState?.connected || $syncplayState?.reconnecting || $lobbyState)
  $: visible = !$modal[modal.TORRENT_MENU] && !$modal[modal.NOTIFICATIONS] && !$modal[modal.PROFILE] && !$modal[modal.MINIMIZE_PROMPT] && !$modal[modal.TRAILER] && !$playPage && !$media?.display
  $: miniplayer = !SUPPORTS.isTV && hasMedia && (($page !== page.PLAYER && visible) || ($modal[modal.ANIME_DETAILS] && visible))
  $: showPlayerLayer = (hasMedia || (hasWatchSession && $page === page.PLAYER)) && !($playPage && $modal[modal.ANIME_DETAILS]) && (visible || ($page === page.PLAYER)) && (!SUPPORTS.isTV || $page === page.PLAYER)
</script>

<div class='page-shell w-full h-full position-relative overflow-hidden'>
  <div class='miniplayer-layer w-full h-full position-absolute overflow-hidden' class:invisible={!showPlayerLayer}>
    <Miniplayer active={miniplayer} bind:playbackPaused={$playbackPaused} bind:shelved={$miniplayerShelved} class='bg-dark-light rounded-10 {($page === page.PLAYER && !$modal[modal.ANIME_DETAILS]) ? `h-full` : ``}' >
      <MediaHandler {miniplayer} bind:playbackPaused={$playbackPaused} bind:miniplayerShelved={$miniplayerShelved} />
    </Miniplayer>
  </div>

  {#if $page !== page.PLAYER}
    {#key $page}
      <div
        class='page-view w-full h-full'
        in:pageFadeIn={{ duration: 320 }}
        out:pageFadeOut={{ duration: 220 }}
      >
        {#if $page === page.SETTINGS}
          <SettingsPage bind:statusTransition/>
        {:else if $page === page.HOME}
          <HomePage />
        {:else if $page === page.SEARCH}
          <SearchPage search={search} key={key}/>
        {:else if $page === page.SCHEDULE}
          <WeekSchedulePage />
        {:else if $page === page.CONTINUE_WATCHING}
          <ContinueWatchingPage />
        {:else if $page === page.WATCH_TOGETHER}
          <WatchTogether />
        {:else if $page === page.TORRENT_MANAGER}
          <LibraryPage />
        {:else if $page === page.HISTORY}
          <HistoryStatsPage />
        {:else if $page === page.UI_SHOWCASE && ShowcasePage}
          <svelte:component this={ShowcasePage} />
        {/if}
      </div>
    {/key}
  {/if}
</div>

<style>
  /* The layer spans the page so the player can be dragged anywhere; only the player itself takes clicks, the page under the rest
     of the layer stays clickable (it swallowed every click while the mini player was open or shelved). It sits above the show
     details modal (z-50, a sibling of the router slot), which is why the shell must not isolate its own stacking context. */
  .miniplayer-layer {
    z-index: 55;
    pointer-events: none;
  }
  .miniplayer-layer > :global(*) {
    pointer-events: auto;
  }
  .page-view {
    position: absolute;
    inset: 0;
    overflow: hidden;
    z-index: 1;
  }
  :global(html.mpv-transparent-surface) .page-shell,
  :global(html.mpv-transparent-surface) .miniplayer-layer,
  :global(html.mpv-transparent-surface) .miniplayer-container.player-page {
    background: transparent !important;
    background-color: transparent !important;
  }
</style>
