<script>
  import NavItem from '@/components/navigation/components/NavItem.svelte'
  import NavBar from '@/components/navigation/components/NavBar.svelte'
  import { drawerOpen, modal } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import Helper from '@/modules/providers/helper.js'
  import { click } from '@/modules/lib/click.js'
  import { writable } from 'simple-store-svelte'
  import { LogIn, ChevronRight, ChevronDown, SlidersHorizontal } from 'lucide-svelte'
  import { settings } from '@/modules/settings.js'
  import { setStyle } from '@/modules/themes.js'

  /** @param {boolean} dub */
  function setAudio (dub) {
    if (!!$settings.preferDubs === dub) return
    $settings.preferDubs = dub
  }
  /** @param {'romaji' | 'english'} lang */
  function setTitleLang (lang) {
    if ($settings.titleLang === lang) return
    $settings.titleLang = lang
  }
  /** @param {'default-dark' | 'default-amoled'} theme */
  function setTheme (theme) {
    if ($settings.presetTheme === theme) return
    $settings.presetTheme = theme
    setStyle()
  }

  /** @type {import('simple-store-svelte').Writable<string[]>} */
  const drawerItems = writable([])

  let quickSettingsOpen = false
  let dragStartY = 0
  let dragStartTime = 0
  let dragOffsetY = 0
  let dragging = false
  let didDrag = false

  /** Closes the overflow drawer */
  function closeDrawer() {
    dragging = false
    quickSettingsOpen = false
    drawerOpen.set(false)
    // Clear dragOffsetY on next frame after `.open` is removed so WebView transitions smoothly from dragOffsetY -> 100%.
    if (dragOffsetY > 0) {
      requestAnimationFrame(() => { dragOffsetY = 0 })
    } else {
      dragOffsetY = 0
    }
  }

  function onHandleTouchStart (e) {
    if (!SUPPORTS.isPhone || !e.touches?.length) return
    dragStartY = e.touches[0].clientY
    dragStartTime = Date.now()
    dragOffsetY = 0
    dragging = true
    didDrag = false
  }

  function onHandleTouchMove (e) {
    if (!dragging || !e.touches?.length) return
    const dy = e.touches[0].clientY - dragStartY
    if (Math.abs(dy) > 6) didDrag = true
    dragOffsetY = dy > 0 ? dy : 0
  }

  function onHandleTouchEnd () {
    if (!dragging) return
    const elapsed = Math.max(1, Date.now() - dragStartTime)
    const velocity = dragOffsetY / elapsed
    dragging = false
    if (dragOffsetY > 64 || (dragOffsetY > 24 && velocity > 0.45)) closeDrawer()
    else dragOffsetY = 0
  }

  function onHandleClick () {
    if (didDrag) {
      didDrag = false
      return
    }
    closeDrawer()
  }

  $: backdropOpacity = dragOffsetY > 0 ? Math.max(0.15, 1 - dragOffsetY / 300) : 1

  $: phoneUser = $drawerOpen && SUPPORTS.isPhone ? Helper.getUser() : null
  $: phoneAvatar = $drawerOpen && SUPPORTS.isPhone ? Helper.getUserAvatar() : null
  $: phoneMenuItems = SUPPORTS.isPhone ? $drawerItems.filter(item => item !== modal.PROFILE && item !== 'DONATE') : $drawerItems
  $: hasPhoneDonate = SUPPORTS.isPhone && $drawerItems.includes('DONATE')
  // AniList's own title setting decides the titles for a viewer signed in there (Settings hides its title card then too).
  $: showTitleLang = $drawerOpen && SUPPORTS.isPhone ? !Helper.isAniAuth() : false
  $: amoled = $settings.presetTheme === 'default-amoled'
  $: quickSummary = [
    $settings.preferDubs ? 'Dub' : 'Sub',
    ...(showTitleLang ? [$settings.titleLang === 'english' ? 'English' : 'Romaji'] : []),
    amoled ? 'AMOLED' : 'Dark'
  ].join(' · ')
</script>

<nav class='navbar navbar-fixed-bottom d-block d-md-none border-bottom-0 border-left-0 border-right-0 bg-dark z-80 bt-10 mb-navigation-safe-area' class:phone-bottombar={SUPPORTS.isPhone}>
  <div class='navbar-menu h-full d-flex flex-row justify-content-center align-items-center m-0 pb-5 animate'>
    <NavBar {closeDrawer} bind:drawerOpen={$drawerOpen} bind:drawerItems={$drawerItems} class='flex-row' />
  </div>
</nav>

<button
  type='button'
  aria-label='Close menu'
  tabindex='-1'
  aria-hidden={!$drawerOpen}
  class='drawer-backdrop position-fixed inset-0 z-79 border-0 p-0 d-md-none'
  class:open={$drawerOpen}
  class:dragging={dragging}
  style:opacity={$drawerOpen && dragOffsetY > 0 ? backdropOpacity : null}
  on:click={closeDrawer}
/>
<div
  class='drawer position-fixed right-0 bottom-0 z-79 bg-very-dark bt-10 bl-10 d-md-none'
  class:phone-more-sheet={SUPPORTS.isPhone}
  class:open={$drawerOpen}
  class:dragging={dragging}
  style:transform={SUPPORTS.isPhone && $drawerOpen && dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : null}
  role='dialog'
  aria-label='More'
>
  <div
    class='drawer-handle-hit'
    tabindex='-1'
    on:touchstart|passive={onHandleTouchStart}
    on:touchmove|passive={onHandleTouchMove}
    on:touchend={onHandleTouchEnd}
    on:touchcancel={onHandleTouchEnd}
    use:click={onHandleClick}
  >
    <div class='drawer-handle pointer' />
  </div>
  {#if SUPPORTS.isPhone}
    <div class='phone-sheet-scroll'>
      <button type='button' class='phone-account-card' on:click={() => { closeDrawer(); modal.toggle(modal.PROFILE) }}>
        {#if phoneAvatar}
          <img src={phoneAvatar} alt='' class='phone-account-avatar' />
        {:else}
          <div class='phone-account-icon'><LogIn size='20' /></div>
        {/if}
        <div class='phone-account-meta'>
          <span class='phone-account-name'>{phoneUser?.name || (phoneUser ? 'Profiles' : 'Sign in')}</span>
          <span class='phone-account-sub'>{phoneUser ? 'Switch account or manage profiles' : 'Sync your anime list with AniList or MAL'}</span>
        </div>
        <ChevronRight size='18' class='phone-account-chev' />
      </button>
      <div class='phone-more-group'>
        {#each phoneMenuItems as item (item)}
          <NavItem {item} size={'20px'} drawer={true} {closeDrawer} />
        {/each}
      </div>
      <section class='phone-quick' aria-label='Quick settings'>
        <button
          type='button'
          class='phone-quick-toggle'
          aria-expanded={quickSettingsOpen}
          on:click={() => { quickSettingsOpen = !quickSettingsOpen }}
        >
          <span class='phone-quick-toggle-left'>
            <SlidersHorizontal size='18' class='phone-quick-icon' />
            <span class='phone-quick-toggle-title'>Quick settings</span>
          </span>
          <span class='phone-quick-toggle-right'>
            {#if !quickSettingsOpen}
              <span class='phone-quick-summary'>{quickSummary}</span>
            {/if}
            <ChevronDown size='16' class={quickSettingsOpen ? 'phone-quick-chev open' : 'phone-quick-chev'} />
          </span>
        </button>
        {#if quickSettingsOpen}
          <div class='phone-quick-body'>
            <div class='phone-quick-row'>
              <span class='phone-quick-label'>Audio</span>
              <div class='phone-seg' role='radiogroup' aria-label='Audio'>
                <button type='button' role='radio' class='phone-seg-opt' class:active={!$settings.preferDubs} aria-checked={!$settings.preferDubs} on:click={() => setAudio(false)}>Sub</button>
                <button type='button' role='radio' class='phone-seg-opt' class:active={!!$settings.preferDubs} aria-checked={!!$settings.preferDubs} on:click={() => setAudio(true)}>Dub</button>
              </div>
            </div>
            {#if showTitleLang}
              <div class='phone-quick-row'>
                <span class='phone-quick-label'>Titles</span>
                <div class='phone-seg' role='radiogroup' aria-label='Title language'>
                  <button type='button' role='radio' class='phone-seg-opt' class:active={$settings.titleLang !== 'english'} aria-checked={$settings.titleLang !== 'english'} on:click={() => setTitleLang('romaji')}>Romaji</button>
                  <button type='button' role='radio' class='phone-seg-opt' class:active={$settings.titleLang === 'english'} aria-checked={$settings.titleLang === 'english'} on:click={() => setTitleLang('english')}>English</button>
                </div>
              </div>
            {/if}
            <div class='phone-quick-row'>
              <span class='phone-quick-label'>Theme</span>
              <div class='phone-seg' role='radiogroup' aria-label='Theme'>
                <button type='button' role='radio' class='phone-seg-opt' class:active={!amoled} aria-checked={!amoled} on:click={() => setTheme('default-dark')}>Dark</button>
                <button type='button' role='radio' class='phone-seg-opt' class:active={amoled} aria-checked={amoled} on:click={() => setTheme('default-amoled')}>AMOLED</button>
              </div>
            </div>
          </div>
        {/if}
      </section>
      {#if hasPhoneDonate}
        <div class='phone-more-footer'>
          <NavItem item='DONATE' size={'18px'} drawer={true} {closeDrawer} />
        </div>
      {/if}
    </div>
  {:else}
    <div class='overflow-y-auto vh-60 mx-15 pb-5'>
      {#each $drawerItems as item (item)}
        <NavItem {item} size={'2.4rem'} drawer={true} {closeDrawer} />
      {/each}
    </div>
  {/if}
</div>

<style>
  .navbar {
    --navbar-fixed-bottom-height: var(--bottombar-height) !important;
  }
  .navbar.phone-bottombar {
    height: var(--bottombar-height);
    padding: 0 !important;
    background: var(--dark-color) !important;
    border-top: 0 !important;
    box-shadow: 0 -1px 0 hsla(var(--black-color-hsl, 0, 0%, 0%), 0.35);
  }
  .navbar.phone-bottombar .navbar-menu {
    padding: 0 2px !important;
  }

  .drawer {
    border-radius: 1rem 0 0 0;
    transform: translate3d(0, 100%, 0);
    transition: transform .3s cubic-bezier(.32, .72, 0, 1);
    padding: 0 .8rem calc(var(--safe-area-navigation-bottom) + 7.5rem);
  }
  .drawer.phone-more-sheet {
    left: 0;
    right: 0;
    width: 100%;
    z-index: 95 !important;
    background: var(--dark-color-light) !important;
    border-left: 0 !important;
    border-top: 0 !important;
    border-radius: 1rem 1rem 0 0;
    padding: 0 14px max(14px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.55);
  }
  .drawer.dragging {
    transition: none !important;
  }
  .drawer-handle-hit {
    padding: 10px 0 10px;
    display: flex;
    justify-content: center;
    touch-action: none;
  }
  .drawer-handle {
    width: 3.6rem;
    height: .4rem;
    border-radius: 0.4rem;
    background: hsla(0, 0%, 100%, 0.24);
  }
  .drawer-backdrop {
    background: rgba(0, 0, 0, 0.58);
    cursor: default;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity 200ms ease, visibility 0s linear 200ms;
  }
  .drawer-backdrop.open {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
    transition: opacity 220ms ease, visibility 0s linear 0s;
  }
  .drawer-backdrop.dragging {
    transition: none !important;
  }
  :global(:root.phone) .drawer-backdrop {
    z-index: 94 !important;
  }
  .drawer.open { transform: translate3d(0, 0, 0); }
  /* Closed, the drawer is out of reach too: the arrow keys skip hidden controls, and took the off-screen Settings (TV walk of 3 Dec). */
  .drawer:not(.open) { visibility: hidden; transition: transform .22s cubic-bezier(.4, 0, 1, 1), visibility 0s linear .22s; }
  @media (prefers-reduced-motion: reduce) {
    .drawer, .drawer:not(.open), .drawer-backdrop {
      transition: none !important;
    }
  }

  .phone-sheet-scroll {
    max-height: min(74vh, calc(100vh - 80px));
    max-height: min(74dvh, calc(100dvh - 80px));
    overflow-y: auto;
    scrollbar-width: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-bottom: 4px;
  }
  .phone-sheet-scroll::-webkit-scrollbar {
    display: none;
  }
  .phone-account-card {
    width: 100%;
    min-height: 52px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    color: hsla(0, 0%, 100%, 0.94);
    text-align: left;
    transition: background-color 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .phone-account-card:active {
    background: hsla(0, 0%, 100%, 0.13);
  }
  .phone-account-avatar {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
  .phone-account-icon {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: hsla(0, 0%, 100%, 0.08);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .phone-account-meta {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .phone-account-name {
    font-size: 14px;
    font-weight: 700;
    line-height: 18px;
    color: hsla(0, 0%, 100%, 0.95);
  }
  .phone-account-sub {
    font-size: 12px;
    line-height: 15px;
    color: hsla(0, 0%, 100%, 0.58);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.phone-account-chev) {
    color: hsla(0, 0%, 100%, 0.42);
    flex-shrink: 0;
  }
  .phone-more-group {
    background: var(--dark-color);
    border: 0;
    border-radius: 0.4rem;
    overflow: hidden;
  }
  .phone-quick {
    background: var(--dark-color);
    border: 0;
    border-radius: 0.4rem;
    overflow: hidden;
  }
  .phone-quick-toggle {
    width: 100%;
    min-height: 44px;
    padding: 0 12px 0 14px;
    border: 0;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.92);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    text-align: left;
    scale: 1 !important;
  }
  .phone-quick-toggle-left {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  :global(.phone-quick-icon) {
    color: hsla(0, 0%, 100%, 0.65);
    flex-shrink: 0;
  }
  .phone-quick-toggle-title {
    font-size: 14px;
    font-weight: 600;
    color: hsla(0, 0%, 100%, 0.92);
    white-space: nowrap;
  }
  .phone-quick-toggle-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .phone-quick-summary {
    font-size: 12px;
    color: hsla(0, 0%, 100%, 0.5);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.phone-quick-chev) {
    color: hsla(0, 0%, 100%, 0.48);
    flex-shrink: 0;
    transition: transform 0.16s ease;
  }
  :global(.phone-quick-chev.open) {
    transform: rotate(180deg);
  }
  .phone-quick-body {
    padding: 2px 0 6px;
  }
  .phone-quick-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 40px;
    padding: 4px 10px 4px 14px;
  }
  .phone-quick-label {
    font-size: 14px;
    font-weight: 600;
    color: hsla(0, 0%, 100%, 0.9);
    white-space: nowrap;
  }
  /* The Characters | Staff switch of a show's page: a borderless track, the picked side a plain lighter fill (R6). */
  .phone-seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: 152px;
    flex-shrink: 0;
    gap: 2px;
    padding: 2px;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  .phone-seg-opt {
    width: 100%;
    height: 30px;
    padding: 0 6px;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.62);
    font-size: 12.5px;
    font-weight: 600;
    text-align: center;
    white-space: nowrap;
  }
  .phone-seg-opt.active {
    background: var(--gray-color-light);
    color: #fff;
  }
  .phone-more-footer {
    opacity: 0.78;
  }

  @media (max-width: 768px) {
    .navbar::after {
      content: '';
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      height: var(--safe-area-navigation-bottom);
      background: var(--dark-color);
    }
    .navbar.phone-bottombar::after {
      background: var(--dark-color);
    }
  }
</style>
