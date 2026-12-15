<script>
  import { onDestroy } from 'svelte'
  import { Search, X, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-svelte'
  import { COMMON } from '@/modules/bridge.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { dragScroll } from '@/modules/lib/click.js'
  import { page } from '@/modules/navigation.js'
  import { status } from '@/modules/networking.js'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { seedShowcaseData } from './seed.js'
  import { SCENES } from './scenes.js'

  const GROUPS = [
    { label: 'App pages', ids: ['library', 'seasonal', 'week', 'settings', 'player'] },
    { label: 'Cards & posters', ids: ['home', 'poster-states', 'reason-posters', 'badges', 'controls'] },
    { label: 'Windows & overlays', ids: ['installation', 'update', 'dialogs', 'torrents', 'downloads', 'notifications'] },
    { label: 'Copy & reference', ids: ['design-canvas', 'reasons', 'popups', 'hovers'] }
  ]

  const groupedIds = new Set(GROUPS.flatMap((g) => g.ids))
  const byId = new Map(SCENES.map((s) => [s.id, s]))
  const orderedIds = [
    ...GROUPS.flatMap((g) => g.ids.filter((id) => byId.has(id))),
    ...SCENES.filter((v) => !groupedIds.has(v.id)).map((v) => v.id)
  ]

  let activeView = 'library'
  let filter = ''
  let phonePickerOpen = false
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
  $: activeScene = SCENES.find((v) => v.id === activeView)
  $: activeComponent = activeScene?.component
  $: activeIdx = Math.max(0, orderedIds.indexOf(activeView))

  function stepScene (delta) {
    if (!orderedIds.length) return
    const next = (activeIdx + delta + orderedIds.length) % orderedIds.length
    activeView = orderedIds[next]
  }

  function pickPhoneScene (id) {
    activeView = id
    phonePickerOpen = false
  }
</script>

{#if allowed}
  {#if $phoneLayout}
    <div class='showcase-page showcase-phone h-full w-full d-flex flex-column overflow-hidden'>
      <header class='phone-sc-bar'>
        <button type='button' class='phone-sc-picker' aria-haspopup='dialog' on:click={() => { phonePickerOpen = true }}>
          <span class='phone-sc-kicker'>UI Kit</span>
          <span class='phone-sc-name text-truncate'>{activeScene?.label || 'Scenes'}</span>
          <ChevronDown size='16' class='phone-sc-chev' />
        </button>
        <div class='phone-sc-step'>
          <button type='button' class='phone-sc-step-btn' aria-label='Previous scene' on:click={() => stepScene(-1)}>
            <ChevronLeft size='18' />
          </button>
          <span class='phone-sc-pos'>{activeIdx + 1}/{orderedIds.length}</span>
          <button type='button' class='phone-sc-step-btn' aria-label='Next scene' on:click={() => stepScene(1)}>
            <ChevronRight size='18' />
          </button>
        </div>
      </header>

      <main class='showcase-main phone-sc-main flex-grow-1 min-w-0 min-h-0 overflow-hidden'>
        <svelte:component this={activeComponent} />
      </main>
    </div>

    <BottomSheet open={phonePickerOpen} title='UI Kit Scenes' maxHeight='82dvh' onClose={() => { phonePickerOpen = false; filter = '' }}>
      <div class='phone-sc-sheet'>
        <div class='nav-search mt-0'>
          <Search size='16' class='nav-search-icon' />
          <input
            type='text'
            class='nav-search-input phone-sc-search'
            placeholder='Filter scenes…'
            aria-label='Filter UI Kit scenes'
            bind:value={filter}
          />
          {#if filter}
            <button type='button' class='nav-search-clear' aria-label='Clear filter' on:click={() => { filter = '' }}>
              <X size='15' />
            </button>
          {/if}
        </div>
        <div class='phone-sc-groups'>
          {#each sections as section (section.label)}
            <div class='phone-sc-group'>
              <div class='nav-group-label'>{section.label}</div>
              <div class='phone-sc-grid'>
                {#each section.items as view (view.id)}
                  <button
                    type='button'
                    class='phone-sc-item'
                    class:active={activeView === view.id}
                    aria-current={activeView === view.id ? 'page' : undefined}
                    on:click={() => pickPhoneScene(view.id)}
                  >{view.label}</button>
                {/each}
              </div>
            </div>
          {:else}
            <div class='nav-empty'>No matching scenes</div>
          {/each}
        </div>
      </div>
    </BottomSheet>
  {:else}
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

        <nav class='nav-list flex-grow-1 overflow-y-auto' aria-label='UI Kit views' use:dragScroll>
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
{/if}

<style>
  .showcase-page {
    background: var(--dark-color);
  }
  .showcase-nav {
    width: 22rem;
    border-right: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    background: var(--dark-color-dim);
  }
  .nav-head {
    padding-left: 1.4rem;
    padding-right: 1.4rem;
    padding-bottom: 1.1rem;
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.06);
    flex-shrink: 0;
  }
  .showcase-title {
    font-size: 1.75rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    letter-spacing: -0.01em;
    line-height: 1.2;
  }
  .dev-badge {
    display: inline-flex;
    align-items: center;
    padding: 0.22rem 0.6rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: 0.07em;
    line-height: 1.1;
  }
  .nav-sub {
    margin-top: 0.4rem;
    font-size: 1.2rem;
    line-height: 1.35;
    color: hsla(var(--white-color-hsl), 0.5);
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
    color: hsla(var(--white-color-hsl), 0.42);
    pointer-events: none;
  }
  .nav-search-input {
    width: 100%;
    height: 3.1rem;
    padding: 0 2.6rem 0 2.8rem;
    border-radius: 0.5rem;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    background: hsla(var(--white-color-hsl), 0.04);
    color: hsl(var(--white-color-hsl));
    font-size: 1.25rem;
    outline: none;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .nav-search-input::placeholder {
    color: hsla(var(--white-color-hsl), 0.38);
  }
  .nav-search-input:focus {
    background: hsla(var(--white-color-hsl), 0.07);
    border-color: hsla(var(--white-color-hsl), 0.18);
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
    color: hsla(var(--white-color-hsl), 0.52);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .nav-search-clear:hover {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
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
    color: hsla(var(--white-color-hsl), 0.38);
    user-select: none;
  }
  /* Override global `.nav-item { height: 100% }` which stretched every button. */
  .nav-item {
    height: auto !important;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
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
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsl(var(--white-color-hsl));
  }
  .nav-item.active {
    background: hsla(var(--white-color-hsl), 0.12);
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
  }
  .nav-item:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .nav-item:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 0.15rem var(--white-color) !important;
  }
  .nav-empty {
    padding: 1.2rem 0.8rem;
    font-size: 1.25rem;
    color: hsla(var(--white-color-hsl), 0.45);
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
      border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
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
      width: auto !important;
      white-space: nowrap;
      padding: 0.5rem 0.85rem;
    }
  }
  .phone-sc-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: max(8px, var(--safe-area-top, 0px), var(--phone-top-clearance, 0px)) 12px 8px;
    background: var(--dark-color);
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.06);
    flex-shrink: 0;
  }
  .phone-sc-picker {
    flex: 1 1 auto;
    min-width: 0;
    height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    color: hsl(var(--white-color-hsl));
    display: inline-flex;
    align-items: center;
    gap: 6px;
    text-align: left;
  }
  .phone-sc-kicker {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: hsla(var(--white-color-hsl), 0.52);
    flex-shrink: 0;
  }
  .phone-sc-name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 13.5px;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  .phone-sc-picker :global(.phone-sc-chev) {
    color: hsla(var(--white-color-hsl), 0.56);
    flex-shrink: 0;
  }
  .phone-sc-step {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: 36px;
    padding: 2px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    flex-shrink: 0;
  }
  .phone-sc-step-btn {
    width: 30px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.85);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .phone-sc-pos {
    font-size: 11.5px;
    font-weight: 600;
    color: hsla(var(--white-color-hsl), 0.56);
    font-variant-numeric: tabular-nums;
    padding: 0 2px;
  }
  .phone-sc-main {
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }
  .phone-sc-main::-webkit-scrollbar {
    display: none;
  }
  .phone-sc-sheet {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .phone-sc-search {
    height: 36px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    font-size: 13px;
  }
  .phone-sc-groups {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .phone-sc-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .phone-sc-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .phone-sc-item {
    min-height: 36px;
    padding: 6px 10px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.82);
    font-size: 13px;
    font-weight: 600;
    text-align: left;
  }
  .phone-sc-item.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
</style>
