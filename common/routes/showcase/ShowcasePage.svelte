<script>
  import { onDestroy } from 'svelte'
  import { COMMON } from '@/modules/bridge.js'
  import { page } from '@/modules/navigation.js'
  import { seedShowcaseData } from './seed.js'
  import LibraryScene from './scenes/LibraryScene.svelte'
  import SeasonalScene from './scenes/SeasonalScene.svelte'
  import WeekScene from './scenes/WeekScene.svelte'
  import TorrentSearchScene from './scenes/TorrentSearchScene.svelte'
  import TorrentBadgesScene from './scenes/TorrentBadgesScene.svelte'
  import DownloadsScene from './scenes/DownloadsScene.svelte'
  import HomeCardsScene from './scenes/HomeCardsScene.svelte'
  import NotificationsScene from './scenes/NotificationsScene.svelte'

  const views = [
    { id: 'library', label: 'Library' },
    { id: 'seasonal', label: 'Seasonal' },
    { id: 'week', label: 'Week schedule' },
    { id: 'torrents', label: 'Torrent search' },
    { id: 'badges', label: 'Torrent badges' },
    { id: 'downloads', label: 'Downloads' },
    { id: 'home', label: 'Home cards' },
    { id: 'notifications', label: 'Notifications' }
  ]

  let activeView = 'library'
  let allowed = COMMON.getPlatformInfo().development
  let cleanup = () => {}

  if (allowed) {
    cleanup = seedShowcaseData()
  } else {
    page.navigateTo(page.HOME)
  }

  onDestroy(() => {
    cleanup()
  })
</script>

{#if allowed}
  <div class='showcase-page h-full w-full d-flex overflow-hidden'>
    <aside class='showcase-nav flex-shrink-0 d-flex flex-column'>
      <div class='nav-head px-15 pt-15 pb-10'>
        <div class='d-flex align-items-center justify-content-between'>
          <h1 class='showcase-title mb-0'>UI Kit</h1>
          <span class='dev-badge font-size-10 font-weight-bold text-uppercase'>Dev</span>
        </div>
        <p class='text-muted font-size-12 mb-0 mt-5'>Interactive environments with fixture data.</p>
      </div>
      <nav class='nav-list flex-grow-1 overflow-y-auto px-10 pb-15' aria-label='UI Kit views'>
        {#each views as view (view.id)}
          <button
            type='button'
            class='nav-item w-full text-left'
            class:active={activeView === view.id}
            on:click={() => { activeView = view.id }}
          >{view.label}</button>
        {/each}
      </nav>
    </aside>

    <main class='showcase-main flex-grow-1 min-w-0 min-h-0 overflow-hidden'>
      {#if activeView === 'library'}
        <LibraryScene />
      {:else if activeView === 'seasonal'}
        <SeasonalScene />
      {:else if activeView === 'week'}
        <WeekScene />
      {:else if activeView === 'torrents'}
        <TorrentSearchScene />
      {:else if activeView === 'badges'}
        <TorrentBadgesScene />
      {:else if activeView === 'downloads'}
        <DownloadsScene />
      {:else if activeView === 'home'}
        <HomeCardsScene />
      {:else if activeView === 'notifications'}
        <NotificationsScene />
      {/if}
    </main>
  </div>
{/if}

<style>
  .showcase-page {
    background: var(--dark-color, #111);
  }
  .showcase-nav {
    width: 18rem;
    border-right: 1px solid rgba(255, 255, 255, 0.06);
    background: rgba(0, 0, 0, 0.25);
  }
  .showcase-title {
    font-size: 1.8rem;
    font-weight: 800;
  }
  .dev-badge {
    padding: 0.2rem 0.55rem;
    border-radius: 0.35rem;
    background: rgba(61, 180, 242, 0.15);
    color: var(--primary-color-light, #3db4f2);
    letter-spacing: 0.06em;
  }
  .nav-list {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .nav-item {
    border: 0;
    background: transparent;
    color: inherit;
    border-radius: 0.55rem;
    padding: 0.7rem 0.9rem;
    font-size: 1.35rem;
    font-weight: 600;
    cursor: pointer;
  }
  .nav-item:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  .nav-item.active {
    background: rgba(61, 180, 242, 0.18);
    color: var(--primary-color-light, #3db4f2);
  }
  .min-w-0 { min-width: 0; }
  .min-h-0 { min-height: 0; }
  @media (max-width: 900px) {
    .showcase-page {
      flex-direction: column;
    }
    .showcase-nav {
      width: 100%;
      border-right: 0;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .nav-list {
      flex-direction: row;
      flex-wrap: wrap;
      overflow: visible;
    }
    .nav-item {
      width: auto;
    }
  }
</style>
