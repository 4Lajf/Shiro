<script>
  import { onDestroy } from 'svelte'
  import { Search, X } from 'lucide-svelte'
  import { COMMON } from '@/modules/bridge.js'
  import { page } from '@/modules/navigation.js'
  import { status } from '@/modules/networking.js'
  import { seedShowcaseData } from './seed.js'
  import { SCENES } from './scenes.js'

  const GROUPS = [
    { label: 'App pages', ids: ['library', 'seasonal', 'week', 'settings', 'player'] },
    { label: 'Cards & posters', ids: ['home', 'poster-states', 'reason-posters', 'badges', 'controls'] },
    { label: 'Windows & overlays', ids: ['installation', 'update', 'dialogs', 'torrents', 'downloads', 'notifications'] },
    { label: 'Copy & reference', ids: ['reasons', 'popups', 'hovers'] }
  ]

  const groupedIds = new Set(GROUPS.flatMap((g) => g.ids))
  const byId = new Map(SCENES.map((s) => [s.id, s]))

  let activeView = 'library'
  let filter = ''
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

  $: q = filter.trim().toLowerCase()
  $: sections = [
    ...GROUPS.map((g) => ({
      label: g.label,
      items: g.ids.map((id) => byId.get(id)).filter((v) => v && (!q || v.label.toLowerCase().includes(q) || v.id.toLowerCase().includes(q)))
    })),
    {
      label: 'Other',
      items: SCENES.filter((v) => !groupedIds.has(v.id) && (!q || v.label.toLowerCase().includes(q) || v.id.toLowerCase().includes(q)))
    }
  ].filter((s) => s.items.length > 0)
  $: activeComponent = SCENES.find((v) => v.id === activeView)?.component
</script>

{#if allowed}
  <div class='showcase-page h-full w-full d-flex overflow-hidden'>
    <aside class='showcase-nav flex-shrink-0 d-flex flex-column'>
      <div class='nav-head status-transition' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
        <div class='d-flex align-items-center justify-content-between'>
          <h1 class='showcase-title mb-0'>UI Kit</h1>
          <span class='dev-badge'>DEV</span>
        </div>
        <p class='nav-sub mb-0'>Interactive app states with fixture data.</p>
        <div class='nav-search'>
          <Search size='1.4rem' class='nav-search-icon' />
          <input
            type='text'
            class='nav-search-input'
            placeholder='Filter scenes…'
            aria-label='Filter UI Kit scenes'
            bind:value={filter}
          />
          {#if filter}
            <button type='button' class='nav-search-clear' aria-label='Clear filter' on:click={() => { filter = '' }}>
              <X size='1.25rem' />
            </button>
          {/if}
        </div>
      </div>

      <nav class='nav-list flex-grow-1 overflow-y-auto' aria-label='UI Kit views'>
        {#each sections as section (section.label)}
          <div class='nav-group'>
            <div class='nav-group-label'>{section.label}</div>
            {#each section.items as view (view.id)}
              <button
                type='button'
                class='nav-item w-full text-left'
                class:active={activeView === view.id}
                aria-current={activeView === view.id ? 'page' : undefined}
                on:click={() => { activeView = view.id }}
              >{view.label}</button>
            {/each}
          </div>
        {:else}
          <div class='nav-empty'>No matching scenes</div>
        {/each}
      </nav>
    </aside>

    <main class='showcase-main flex-grow-1 min-w-0 min-h-0 overflow-hidden'>
      <svelte:component this={activeComponent} />
    </main>
  </div>
{/if}

<style>
  .showcase-page {
    background: var(--dark-color, #17191c);
  }
  .showcase-nav {
    width: 22rem;
    border-right: 0.1rem solid rgba(255, 255, 255, 0.07);
    background: var(--dark-color-dim, #131518);
  }
  .nav-head {
    padding-left: 1.4rem;
    padding-right: 1.4rem;
    padding-bottom: 1.1rem;
    border-bottom: 0.1rem solid rgba(255, 255, 255, 0.06);
    flex-shrink: 0;
  }
  .showcase-title {
    font-size: 1.75rem;
    font-weight: 700;
    color: #fff;
    letter-spacing: -0.01em;
    line-height: 1.2;
  }
  .dev-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.22rem 0.6rem;
    border-radius: 0.4rem;
    background: rgba(255, 255, 255, 0.08);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    color: rgba(232, 232, 234, 0.78);
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: 0.07em;
    line-height: 1.1;
  }
  .nav-sub {
    margin-top: 0.4rem;
    font-size: 1.2rem;
    line-height: 1.35;
    color: rgba(232, 232, 234, 0.5);
  }
  .nav-search {
    position: relative;
    display: flex;
    align-items: center;
    margin-top: 1rem;
  }
  .nav-search :global(.nav-search-icon) {
    position: absolute;
    left: 0.85rem;
    color: rgba(232, 232, 234, 0.42);
    pointer-events: none;
  }
  .nav-search-input {
    width: 100%;
    height: 3.1rem;
    padding: 0 2.6rem 0 2.8rem;
    border-radius: 0.5rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.04);
    color: #fff;
    font-size: 1.25rem;
    outline: none;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .nav-search-input::placeholder {
    color: rgba(232, 232, 234, 0.38);
  }
  .nav-search-input:focus {
    background: rgba(255, 255, 255, 0.07);
    border-color: rgba(255, 255, 255, 0.18);
  }
  .nav-search-clear {
    position: absolute;
    right: 0.4rem;
    width: 2.2rem;
    height: 2.2rem;
    padding: 0;
    border: 0;
    border-radius: 0.35rem;
    background: transparent;
    color: rgba(232, 232, 234, 0.52);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .nav-search-clear:hover {
    background: rgba(255, 255, 255, 0.08);
    color: #fff;
  }
  .nav-list {
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
    padding: 1rem 0.9rem 1.6rem;
    overscroll-behavior: contain;
  }
  .nav-group {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .nav-group-label {
    padding: 0 0.8rem 0.3rem;
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: rgba(232, 232, 234, 0.38);
    user-select: none;
  }
  /* Override Quartermoon's global `.nav-item { height: 100% }` which stretched every button. */
  .nav-item {
    height: auto !important;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    border: 0;
    background: transparent;
    color: rgba(232, 232, 234, 0.72);
    border-radius: 0.5rem;
    padding: 0.65rem 0.9rem;
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1.3;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .nav-item:hover {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }
  .nav-item.active {
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
    font-weight: 600;
  }
  .nav-item:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .nav-item:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 0.15rem rgba(255, 255, 255, 0.35) !important;
  }
  .nav-empty {
    padding: 1.2rem 0.8rem;
    font-size: 1.25rem;
    color: rgba(232, 232, 234, 0.45);
  }
  .min-w-0 { min-width: 0; }
  .min-h-0 { min-height: 0; }
  @media (max-width: 900px) {
    .showcase-page {
      flex-direction: column;
    }
    .showcase-nav {
      width: 100%;
      max-height: 24rem;
      border-right: 0;
      border-bottom: 0.1rem solid rgba(255, 255, 255, 0.07);
    }
    .nav-list {
      flex-direction: row;
      flex-wrap: nowrap;
      overflow-x: auto;
      overflow-y: hidden;
      gap: 0.8rem;
      padding: 0.75rem 1rem;
    }
    .nav-group {
      flex-direction: row;
      align-items: center;
      flex-shrink: 0;
      gap: 0.35rem;
    }
    .nav-group-label {
      display: none;
    }
    .nav-item {
      width: auto;
      white-space: nowrap;
      padding: 0.5rem 0.85rem;
    }
  }
</style>
