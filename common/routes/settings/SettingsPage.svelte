<script context='module'>
  import { settings, debugStore } from '@/modules/settings.js'
  import { cache, caches } from '@/modules/cache.js'
  import { hideSecrets, collectExtensionSecretKeys } from '@/modules/settingsSecrets.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { capitalize, debounce } from '@/modules/util.js'
  import { toast } from 'svelte-sonner'
  import { ANDROID, COMMON, ELECTRON } from '@/modules/bridge.js'
  import Debug from 'debug'
  import { donatePressed } from '@/modules/forkNotice.js'
  const debug = Debug('ui:settings-view')

  export const platformMap = {
    darwin: 'MacOS',
    android: 'Android',
    linux: 'Linux',
    win32: 'Windows'
  }
  export let version = '1.0.0'
  const debounceRPC = debounce((state) => ELECTRON.setDiscordRPC(state), 100)
  const debounceDoH = debounce((enabled, url) => {
    if (!SUPPORTS.doh) return
    ELECTRON.setDoH(enabled ? url : '')
  }, 300)
  COMMON.getAppVersion().then(_version => {
    version = _version
    debug(`v${version} ${platformMap[COMMON.getPlatformInfo().platform] || 'dev'} ${COMMON.getPlatformInfo().arch || 'dev'} ${capitalize(COMMON.getPlatformInfo().session) || ''}`, JSON.stringify(hideSecrets(settings.value, collectExtensionSecretKeys(cache.getEntry(caches.EXTENSIONS, 'extensionSources')))))
  })
  debounceRPC(settings.value.enableRPC)
  if (SUPPORTS.doh && settings.value.enableDoH) ELECTRON.setDoH(settings.value.doHURL)
  if (SUPPORTS.angle) settings.value.angle = await ELECTRON.getAngle()
  if (SUPPORTS.isAndroid) setTimeout(() => requestFileAccess(settings.value.torrentPathNew), 2_500).unref?.()
  function requestFileAccess(path, cb) {
    if (path && path !== '/tmp') {
      const requestAccess = () => {
        ANDROID.requestFileAccess().then(access => {
          if (!access?.granted) toastAccess(access.error)
          else cb?.()
        })
      }
      const toastAccess = (error) => {
        toast.warning('Missing File Access', {
          description: error,
          duration: Infinity,
          onDismiss: () => requestAccess()
        })
      }
      requestAccess()
    }
  }
</script>

<script>
  import { onDestroy, onMount, tick } from 'svelte'
  import { Tabs, TabLabel, Tab } from '@/components/tabs/Tabination.js'
  import { click } from '@/modules/lib/click.js'
  import { prefersReducedMotion } from '@/modules/motion.js'
  import PlayerTab from '@/routes/settings/tabs/PlayerTab.svelte'
  import ClientTab from '@/routes/settings/tabs/ClientTab.svelte'
  import InterfaceTab from '@/routes/settings/tabs/InterfaceTab.svelte'
  import AppTab from '@/routes/settings/tabs/AppTab.svelte'
  import ChangelogTab from '@/routes/settings/tabs/ChangelogTab.svelte'
  import ExtensionTab from '@/routes/settings/tabs/ExtensionTab.svelte'
  import SeasonalTab from '@/routes/seasonal/settings/SeasonalTab.svelte'
  import ReleasesTab from '@/routes/seasonal/settings/ReleasesTab.svelte'
  import SettingsModeBanner from '@/routes/settings/components/SettingsModeBanner.svelte'
  import {
    SIMPLE_SECTION_KEYS,
    parseRequestedTab,
    resolveInitialAdvancedView,
    requestedTabToSectionKey,
    computeActiveSection
  } from '@/routes/settings/settingsView.js'
  import { status } from '@/modules/networking.js'
  import { modal, requestedSettingsTab } from '@/modules/navigation.js'
  import { waitingQuestions } from '@/modules/extensions/extensionQuestions.js'
  import semver from 'semver'
  import { AppWindow, Puzzle, Heart, Logs, Play, Rss, LayoutDashboard, CalendarDays, SlidersHorizontal } from 'lucide-svelte'

  export let statusTransition = false

  const groups = {
    player: {
      name: 'Player',
      icon: Play
    },
    client: {
      name: 'Client',
      icon: Rss
    },
    interface: {
      name: 'Interface',
      icon: AppWindow
    },
    extensions: {
      name: 'Extensions',
      icon: Puzzle
    },
    releases: {
      name: 'Download choice',
      icon: SlidersHorizontal
    },
    seasonal: {
      name: 'Seasonal',
      icon: CalendarDays
    },
    app: {
      name: 'App',
      icon: LayoutDashboard
    },
    changelog: {
      name: 'Changelog',
      icon: Logs,
      sidebar: true
    },
    ...(!SUPPORTS.isTV ? {
      donate: {
        name: 'Donate',
        icon: Heart,
        action: donatePressed,
        sidebar: true
      }
    } : {})
  }

  const simpleNavEntries = Object.entries(groups).filter(([key]) => key !== 'changelog')
  const simpleSections = SIMPLE_SECTION_KEYS.map((key) => ({ key, ...groups[key] }))

  let advancedView = resolveInitialAdvancedView($settings, $requestedSettingsTab)
  let activeSimpleSection = 'player'
  let activeGroupName = 'Player'
  let pendingAdvancedTab = ''
  let pendingSimpleSection = ''

  /** @type {HTMLElement | null} */
  let simpleScrollEl = null
  /** @type {Record<string, HTMLElement>} */
  let sectionEls = {}
  /** @type {Record<string, HTMLElement>} */
  let navEls = {}
  let scrollSpyLockUntil = 0
  let scrollRaf = 0
  let mounted = false

  $: debounceRPC($settings.enableRPC)
  $: if (SUPPORTS.doh) debounceDoH($settings.enableDoH, $settings.doHURL)

  function clearPendingAdvancedTab () {
    if (pendingAdvancedTab) setTimeout(() => { pendingAdvancedTab = '' }, 0)
  }

  function scheduleScrollToSection (targetKey) {
    tick().then(() => {
      requestAnimationFrame(() => {
        if (!advancedView && simpleScrollEl && sectionEls[targetKey]) {
          scrollToSection(targetKey, { instant: true })
        }
      })
    })
  }

  $: if ($requestedSettingsTab) {
    const requested = $requestedSettingsTab
    const parsed = parseRequestedTab(requested)
    if (resolveInitialAdvancedView($settings, requested)) {
      pendingAdvancedTab = parsed.name
      if (!advancedView) advancedView = true
      clearPendingAdvancedTab()
    } else if (!advancedView) {
      const targetKey = requestedTabToSectionKey(requested, groups)
      if (targetKey) {
        if (mounted) scheduleScrollToSection(targetKey)
        else pendingSimpleSection = targetKey
      }
    }
    setTimeout(() => requestedSettingsTab.set(''), 0)
  }

  function keepNavPillInView (key) {
    const navEl = navEls[key]
    const tabRow = navEl?.parentElement
    if (!navEl || !tabRow || tabRow.scrollWidth <= tabRow.clientWidth) return
    const navLeft = navEl.offsetLeft
    const navRight = navLeft + navEl.offsetWidth
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth'
    if (navLeft < tabRow.scrollLeft) {
      tabRow.scrollTo({ left: Math.max(0, navLeft - 12), behavior })
    } else if (navRight > tabRow.scrollLeft + tabRow.clientWidth) {
      tabRow.scrollTo({ left: navRight - tabRow.clientWidth + 12, behavior })
    }
  }

  function scrollToSection (key, { instant = false } = {}) {
    activeSimpleSection = key
    activeGroupName = groups[key]?.name || activeGroupName
    keepNavPillInView(key)
    const el = sectionEls[key]
    if (!simpleScrollEl || !el) return
    const containerRect = simpleScrollEl.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const targetTop = Math.max(0, simpleScrollEl.scrollTop + (elRect.top - containerRect.top) - 16)
    scrollSpyLockUntil = Date.now() + (instant ? 120 : 650)
    simpleScrollEl.scrollTo({
      top: targetTop,
      behavior: (instant || prefersReducedMotion()) ? 'auto' : 'smooth'
    })
  }

  function unlockScrollSpy () {
    scrollSpyLockUntil = 0
  }

  function handleSimpleScroll () {
    if (!simpleScrollEl || Date.now() < scrollSpyLockUntil) return
    if (scrollRaf) return
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0
      if (!simpleScrollEl || Date.now() < scrollSpyLockUntil) return
      const containerRect = simpleScrollEl.getBoundingClientRect()
      const offsets = SIMPLE_SECTION_KEYS
        .filter((key) => sectionEls[key])
        .map((key) => ({
          key,
          top: simpleScrollEl.scrollTop + (sectionEls[key].getBoundingClientRect().top - containerRect.top)
        }))
      const nextKey = computeActiveSection(
        simpleScrollEl.scrollTop,
        simpleScrollEl.clientHeight,
        simpleScrollEl.scrollHeight,
        offsets
      )
      if (nextKey && nextKey !== activeSimpleSection) {
        activeSimpleSection = nextKey
        activeGroupName = groups[nextKey]?.name || activeGroupName
        keepNavPillInView(nextKey)
      }
    })
  }

  function openAdvancedView (targetSectionKey = '') {
    pendingAdvancedTab = targetSectionKey && groups[targetSectionKey] ? groups[targetSectionKey].name : 'Player'
    activeGroupName = pendingAdvancedTab
    advancedView = true
    clearPendingAdvancedTab()
  }

  function openSimpleView () {
    advancedView = false
    activeSimpleSection = 'player'
    activeGroupName = 'Player'
    tick().then(() => {
      simpleScrollEl?.scrollTo?.({ top: 0, behavior: 'auto' })
    })
  }

  /** A mouse wheel scrolls the tab row sideways when it does not fit (a narrow window hides its scrollbar). @param {WheelEvent} event */
  function scrollTabRow (event) {
    const row = /** @type {HTMLElement} */ (event.currentTarget)
    if (row.scrollWidth <= row.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    event.preventDefault()
    row.scrollLeft += event.deltaY
  }

  onMount(() => {
    mounted = true
    const targetKey = pendingSimpleSection || (!advancedView ? requestedTabToSectionKey($requestedSettingsTab, groups) : null)
    pendingSimpleSection = ''
    if (!advancedView && targetKey) {
      scheduleScrollToSection(targetKey)
    }
  })

  onDestroy(() => {
    if (scrollRaf) cancelAnimationFrame(scrollRaf)
  })
</script>
<!-- TODO: Remove usage of tabs in favor of native routing, add top navigation bar with search box for easily finding settings. -->

{#key advancedView}
<Tabs>
  <div class='d-flex w-full h-full position-relative bg-dark settings root flex-md-row flex-column'>
    <div class='tab-container bg-dark position-absolute position-lg-relative h-lg-full w-full w-lg-300 br-10 z-10 pb-1' class:status-transition={statusTransition} class:pt-28px={!SUPPORTS.isAndroid && !$status.match(/offline/i)} class:pt-lg-28px={SUPPORTS.isAndroid && !$status.match(/offline/i)} class:pt-safe-area={SUPPORTS.isAndroid && !$status.match(/offline/i)}>
      <div class='d-flex flex-column flex-lg-shrink-0 h-lg-full w-full w-lg-300 bb-10 tab-column'>
        <div class='px-20 py-5 font-size-24 font-weight-semi-bold position-absolute d-none d-lg-block settings-heading'>{$phoneLayout ? activeGroupName : 'Settings'}</div>
        <!-- An arrow move into the tab row from the settings lands on the open tab, not the one nearest by place (review of 4 Dec). -->
        <div class='mt-lg-20 py-lg-20 py-10 d-flex flex-lg-column flex-row justify-content-center justify-content-lg-start align-items-center align-items-lg-start tab-row' data-dpad-tabs on:wheel|nonpassive={scrollTabRow}>
          {#if advancedView}
            {#each Object.values(groups) as group}
              <TabLabel name={group.name} action={group.action} sidebar={group.sidebar} substitute={group.substitute} select={parseRequestedTab($requestedSettingsTab || pendingAdvancedTab).name === group.name} on:active={(e) => { activeGroupName = e.detail }} let:active>
                {@const isActive = (!$modal || !modal.length) && active}
                <!-- A tab that is not open is dimmed by a class instead of a fixed colour, so on a TV the one the remote is on can turn bright
                     (review of 3 Dec). -->
                <span class='tab-icon-wrap position-relative d-inline-flex align-items-center justify-content-center flex-shrink-0'>
                  <svelte:component this={group.icon} size='3.6rem' stroke-width='2.5' class='flex-shrink-0 p-5 m-5 rounded {isActive ? `` : `tab-dim`}' color='currentColor' fill={group.icon === Play ? 'currentColor' : 'transparent'} />
                  {#if $phoneLayout && group.name === 'Extensions' && $waitingQuestions.length}
                    <span class='ext-update-dot ext-update-dot-phone' title='Extension update available' />
                  {/if}
                </span>
                <div class='font-size-16 line-height-normal d-none d-sm-block mr-10 d-sm-flex align-items-center text-nowrap' class:tab-dim={!isActive}>
                  {group.name}
                  {#if !$phoneLayout && group.name === 'Extensions' && $waitingQuestions.length}
                    <span class='ext-update-dot ml-5' title='Extension update available' />
                  {/if}
                </div>
              </TabLabel>
            {/each}
          {:else}
            {#each simpleNavEntries as [key, group] (key)}
              {@const isSection = SIMPLE_SECTION_KEYS.includes(key)}
              {@const isActive = isSection && (!$modal || !modal.length) && activeSimpleSection === key}
              <div
                data-dpad-active={isActive ? '' : undefined}
                data-dpad-entry={isActive ? '' : undefined}
                class='tab-label scroll-nav-label pointer mx-auto pl-lg-20 w-lg-full {group.sidebar ? `d-none d-lg-block` : ``}'
                aria-selected={isActive ? 'true' : 'false'}
                aria-label={group.name}
                bind:this={navEls[key]}
                use:click={() => { if (group.action) group.action(); else scrollToSection(key) }}
              >
                <span class='d-flex align-items-center rounded'>
                  <span class='tab-icon-wrap position-relative d-inline-flex align-items-center justify-content-center flex-shrink-0'>
                    <svelte:component this={group.icon} size='3.6rem' stroke-width='2.5' class='flex-shrink-0 p-5 m-5 rounded {isActive ? `` : `tab-dim`}' color='currentColor' fill={group.icon === Play ? 'currentColor' : 'transparent'} />
                    {#if $phoneLayout && group.name === 'Extensions' && $waitingQuestions.length}
                      <span class='ext-update-dot ext-update-dot-phone' title='Extension update available' />
                    {/if}
                  </span>
                  <div class='font-size-16 line-height-normal d-none d-sm-block mr-10 d-sm-flex align-items-center text-nowrap' class:tab-dim={!isActive}>
                    {group.name}
                    {#if !$phoneLayout && group.name === 'Extensions' && $waitingQuestions.length}
                      <span class='ext-update-dot ml-5' title='Extension update available' />
                    {/if}
                  </div>
                </span>
              </div>
            {/each}
          {/if}
        </div>
        <div class='d-none d-lg-block mt-auto settings-foot'>
          <p class='text-muted px-20 py-10 m-0'>Some settings require a restart.</p>
          <p class='text-muted px-20 m-0 mb-lg-20'>{version ? `v${version} ${semver.prerelease(version) ? `(Nightly)` : ``}` : ``} {platformMap[COMMON.getPlatformInfo().platform] || ''} {COMMON.getPlatformInfo().arch || ''} {capitalize(COMMON.getPlatformInfo().session) || ''}</p>
        </div>
      </div>
    </div>
    <!-- Each tab scrolls by itself at every width, so a tab opened after scrolling another starts at its top with its heading in view
         (on a phone they shared one scroller; review of 3 Dec). -->
    <div class='mt-75 mt-lg-0 w-full overflow-y-hidden pr-notch-safe-area settings-pages' class:status-transition={statusTransition} class:pt-28px={!SUPPORTS.isAndroid && !$status.match(/offline/i)} class:scroll-container={!SUPPORTS.isAndroid && !$status.match(/offline/i)} class:pt-safe-area={SUPPORTS.isAndroid && !$status.match(/offline/i)}>
      {#if advancedView}
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <PlayerTab bind:settings={$settings} />
            </div>
          </div>
        </Tab>
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <ClientTab bind:settings={$settings} {requestFileAccess} />
            </div>
          </div>
        </Tab>
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <InterfaceTab bind:settings={$settings} />
            </div>
          </div>
        </Tab>
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <ExtensionTab bind:settings={$settings} />
            </div>
          </div>
        </Tab>
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <ReleasesTab bind:settings={$settings} />
            </div>
          </div>
        </Tab>
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <SeasonalTab bind:settings={$settings} {requestFileAccess} />
            </div>
          </div>
        </Tab>
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <AppTab {version} {debugStore} bind:settings={$settings} />
            </div>
          </div>
        </Tab>
        <Tab>
          <div class='root h-full w-full overflow-y-auto p-20 pt-5'>
            <div class='page pb-100'>
              <SettingsModeBanner mode='advanced' bind:settings={$settings} onOpenSimple={openSimpleView} />
              <ChangelogTab {version} />
            </div>
          </div>
        </Tab>
        {#if !SUPPORTS.isTV}
          <Tab/> <!-- Skip Donate Tab -->
        {/if}
      {:else}
        <div
          class='root h-full w-full overflow-y-auto p-20 pt-5 simple-settings-scroll'
          bind:this={simpleScrollEl}
          on:scroll={handleSimpleScroll}
          on:wheel={unlockScrollSpy}
          on:touchstart={unlockScrollSpy}
          on:pointerdown={unlockScrollSpy}
        >
          <div class='page pb-100'>
            <SettingsModeBanner mode='simple' bind:settings={$settings} onOpenAdvanced={() => openAdvancedView('player')} />
            {#each simpleSections as sec, idx (sec.key)}
              <section
                class='settings-section'
                class:first-section={idx === 0}
                data-settings-section={sec.key}
                bind:this={sectionEls[sec.key]}
              >
                <div class='settings-section-bar wm-1200 w-full d-flex align-items-center'>
                  <span class='settings-section-icon d-inline-flex align-items-center justify-content-center flex-shrink-0'>
                    <svelte:component this={sec.icon} size='1.8rem' stroke-width='2.2' fill={sec.icon === Play ? 'currentColor' : 'transparent'} />
                  </span>
                  <h3 class='settings-section-title m-0 font-weight-bold'>{sec.name}</h3>
                </div>
                <div class='settings-section-body'>
                  {#if sec.key === 'player'}
                    <PlayerTab bind:settings={$settings} simple={true} />
                  {:else if sec.key === 'client'}
                    <ClientTab bind:settings={$settings} {requestFileAccess} simple={true} />
                  {:else if sec.key === 'interface'}
                    <InterfaceTab bind:settings={$settings} simple={true} />
                  {:else if sec.key === 'extensions'}
                    <ExtensionTab bind:settings={$settings} simple={true} />
                  {:else if sec.key === 'releases'}
                    <ReleasesTab bind:settings={$settings} simple={true} />
                  {:else if sec.key === 'seasonal'}
                    <SeasonalTab bind:settings={$settings} {requestFileAccess} simple={true} />
                  {:else if sec.key === 'app'}
                    <AppTab {version} {debugStore} bind:settings={$settings} simple={true} />
                  {/if}
                </div>
              </section>
            {/each}
            <SettingsModeBanner mode='simple' class='mt-20 mb-0' bind:settings={$settings} onOpenAdvanced={() => openAdvancedView('player')} />
          </div>
        </div>
      {/if}
    </div>
  </div>
</Tabs>
{/key}

<style>
  /* Scroll-nav sidebar items in the default single-scroll view match TabLabel styling across desktop, phone and TV.
     Declared before responsive/phone/TV overrides so those overrides win cleanly in the cascade. */
  .scroll-nav-label {
    font-size: 1.4rem;
    padding: 0.75rem;
    height: 5.5rem;
    min-width: 0;
  }
  .scroll-nav-label > span {
    color: var(--highlight-color);
    border-radius: 0.65rem;
    transition: background-color 0.16s ease, color 0.16s ease;
  }
  .scroll-nav-label[data-dpad-active] > span {
    background: hsla(var(--white-color-hsl), 0.09);
  }
  .scroll-nav-label:active > span {
    background: hsla(var(--white-color-hsl), 0.16);
    color: var(--highlight-color);
  }
  @media (hover: hover) and (pointer: fine) {
    .scroll-nav-label:hover > span {
      background: hsla(var(--white-color-hsl), 0.08);
      color: var(--highlight-color);
    }
    .scroll-nav-label[data-dpad-active]:hover > span {
      background: hsla(var(--white-color-hsl), 0.13);
    }
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .scroll-nav-label:focus-visible > span {
    background: hsla(var(--white-color-hsl), 0.12);
    color: var(--highlight-color);
    box-shadow: inset 0 0 0 2px var(--white-color) !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .scroll-nav-label:focus-visible {
    outline: none !important;
    box-shadow: none !important;
  }
  .mt-75 {
    margin-top: 7.5rem;
  }
  .pb-100 {
    padding-bottom: 10rem;
  }
  .ext-update-dot {
    display: inline-block;
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 50%;
    background: var(--highlight-color, var(--accent-color));
    opacity: 0.85;
  }
  :global(:root.tv) :global(.tab-label:focus) .ext-update-dot,
  :global(:root.gamepad-nav) :global(.tab-label:focus) .ext-update-dot {
    background: var(--tv-ink-focus, #0e1015) !important;
    opacity: 1;
  }
  /* Settings cards switch between stacked and side-by-side by their container's width, not the viewport's (11.13). */
  .page {
    container-type: inline-size;
  }
  /* Buttons in Settings use the app's quiet fill (the Library panel's and Fix the search's look), not solid blue or red blocks
     (owner 2026-11-09: "irregular blinding buttons"). A destructive action keeps soft red text instead of a red block. */
  /* Not while a keyboard or TV remote is on a button: then it keeps the app's focus ring (Settings' buttons showed no focus on a TV,
     3 Dec). */
  .page :global(.btn.btn-primary:not(:focus-visible)),
  .page :global(.btn.btn-danger:not(:focus-visible)),
  .page :global(.btn.btn-secondary:not(:focus-visible)) {
    box-shadow: none !important;
  }
  .page :global(.btn.btn-primary),
  .page :global(.btn.btn-danger),
  .page :global(.btn.btn-secondary) {
    background-color: hsla(var(--white-color-hsl), 0.07) !important;
    border-color: transparent !important;
    color: var(--dm-base-text-color) !important;
  }
  .page :global(.btn.btn-danger) {
    color: var(--danger-ink) !important;
  }
  .page :global(.btn.btn-primary:not(:disabled):hover),
  .page :global(.btn.btn-secondary:not(:disabled):hover) {
    background-color: hsla(var(--white-color-hsl), 0.12) !important;
    color: var(--white-color) !important;
  }
  .page :global(.btn.btn-danger:not(:disabled):hover) {
    background-color: hsla(var(--white-color-hsl), 0.12) !important;
    color: var(--danger-ink) !important;
  }
  /* Native Android TV & gamepad: Settings buttons use quiet dark fills at rest, so primary/secondary invert to crisp solid-white pills
     on focus while destructive buttons (.btn-danger / .btn-danger-dim / .text-danger) turn crisp red with white ink & icons. */
  :global(:root.tv) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):not(.btn-square):focus),
  :global(:root.tv) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):not(.btn-square):focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):not(.btn-square):focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):not(.btn-square):focus) {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .page :global(.btn.btn-square.btn-primary:not(.btn-danger-dim):not(.text-danger):focus),
  :global(:root.tv) .page :global(.btn.btn-square.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-square.btn-primary:not(.btn-danger-dim):not(.text-danger):focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-square.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus) {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12)) !important;
  }
  :global(:root.tv) .page :global(.btn.btn-danger:not(.btn-square):focus),
  :global(:root.tv) .page :global(.btn.btn-danger-dim:not(.btn-square):focus),
  :global(:root.tv) .page :global(.btn.text-danger:not(.btn-square):focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-danger:not(.btn-square):focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-danger-dim:not(.btn-square):focus),
  :global(:root.gamepad-nav) .page :global(.btn.text-danger:not(.btn-square):focus) {
    outline: none !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.04)) !important;
  }
  :global(:root.tv) .page :global(.btn.btn-square.btn-danger:focus),
  :global(:root.tv) .page :global(.btn.btn-square.btn-danger-dim:focus),
  :global(:root.tv) .page :global(.btn.btn-square.text-danger:focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-square.btn-danger:focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-square.btn-danger-dim:focus),
  :global(:root.gamepad-nav) .page :global(.btn.btn-square.text-danger:focus) {
    outline: none !important;
    background: #e53953 !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-disc) !important;
    transform: scale(var(--tv-scale-icon, 1.12)) !important;
  }
  :global(:root.tv) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus svg),
  :global(:root.tv) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus svg),
  :global(:root.tv) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus span:not(.badge):not(.text-muted)),
  :global(:root.tv) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus span:not(.badge):not(.text-muted)),
  :global(:root.tv) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus div:not(.badge):not(.text-muted)),
  :global(:root.tv) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus div:not(.badge):not(.text-muted)),
  :global(:root.gamepad-nav) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus svg),
  :global(:root.gamepad-nav) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus svg),
  :global(:root.gamepad-nav) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus span:not(.badge):not(.text-muted)),
  :global(:root.gamepad-nav) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus span:not(.badge):not(.text-muted)),
  :global(:root.gamepad-nav) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus div:not(.badge):not(.text-muted)),
  :global(:root.gamepad-nav) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus div:not(.badge):not(.text-muted)) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus .text-muted),
  :global(:root.tv) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus .text-muted),
  :global(:root.gamepad-nav) .page :global(.btn.btn-primary:not(.btn-danger-dim):not(.text-danger):focus .text-muted),
  :global(:root.gamepad-nav) .page :global(.btn.btn-secondary:not(.btn-danger-dim):not(.text-danger):focus .text-muted) {
    color: rgba(14, 16, 21, 0.7) !important;
  }
  :global(:root.tv) .page :global(.btn.btn-danger:focus svg),
  :global(:root.tv) .page :global(.btn.btn-danger-dim:focus svg),
  :global(:root.tv) .page :global(.btn.text-danger:focus svg),
  :global(:root.gamepad-nav) .page :global(.btn.btn-danger:focus svg),
  :global(:root.gamepad-nav) .page :global(.btn.btn-danger-dim:focus svg),
  :global(:root.gamepad-nav) .page :global(.btn.text-danger:focus svg) {
    color: #ffffff !important;
  }
  /* Every tab's section headings get the same room above them. */
  .page :global(h4:not(:first-child)) {
    margin-top: 3rem;
  }
  .settings :global(input:not(:focus):invalid) {
    box-shadow: 0 0 0 0.2rem var(--danger-fill) !important;
  }
  @media (min-width: 993px) {
    .bb-10 {
      border-bottom: none !important;
    }
  }
  @media (max-width: 992px) {
    .br-10 {
      border-right: none !important;
    }
  }
  .bb-10 {
    border-bottom: .10rem var(--border-color-sp) solid;
  }
  /* The tabs in one row above the settings (below the side-list width): every name stays on one line, and when they do not fit the
     row scrolls sideways instead of wrapping "Download choice" (phone held sideways, tablet, TV; look of 3 Dec). */
  @media (max-width: 991.98px) {
    .tab-row {
      /* The tabs' own auto margins centre them when they fit (every WebView understands that; "safe center" not all). */
      justify-content: flex-start !important;
      overflow-x: auto;
      padding-left: 1rem;
      padding-right: 1rem;
    }
    .tab-row > :global(.tab-label) {
      flex-shrink: 0;
    }
  }
  /* No scrollbar where there is no mouse (phone, tablet, TV); a narrow PC window keeps it, so its last tabs can be reached. */
  @media (max-width: 991.98px) and (hover: none), (max-width: 991.98px) and (pointer: coarse) {
    .tab-row { scrollbar-width: none; }
    .tab-row::-webkit-scrollbar { display: none; }
  }
  @media (max-width: 991.98px) {
    :global(:root.tv) .tab-row { scrollbar-width: none; }
    :global(:root.tv) .tab-row::-webkit-scrollbar { display: none; }
  }
  /* A phone: the eight tab icons fit the screen without scrolling (the last one, App, was off it at 360 pixels). */
  @media (max-width: 575px) {
    .tab-row {
      padding-left: 0.5rem;
      padding-right: 0.5rem;
      gap: 0.2rem;
    }
    .tab-row > :global(.tab-label) {
      flex: 1 1 0;
      display: flex;
      justify-content: center;
      align-items: center;
      padding: 0.3rem 0 !important;
      height: 4.8rem;
    }
    .tab-row > :global(.tab-label > span) {
      padding: 0.45rem;
      border-radius: 0.8rem;
    }
    .tab-row > :global(.tab-label svg) {
      width: 2.8rem;
      height: 2.8rem;
      padding: 0.2rem !important;
      margin: 0 !important;
    }
  }
  /* Crisp, consistent surface borders on Settings inputs, selects, time pickers, and unit-suffix groups. */
  .page :global(.form-control),
  .page :global(.menu-main.menu-control),
  .page :global(.time-main) {
    border: 1px solid hsla(var(--white-color-hsl), 0.1) !important;
    border-radius: 0.6rem;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }
  .page :global(.form-control:focus),
  .page :global(.menu-main.menu-control:focus),
  .page :global(.time-main:focus) {
    border-color: hsla(var(--white-color-hsl), 0.28) !important;
  }
  .page :global(.input-group) {
    border-radius: 0.6rem;
  }
  .page :global(.input-group > .form-control:not(:last-child)) {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
    border-right: 0 !important;
  }
  .page :global(.input-group > .form-control:not(:first-child)) {
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
  .page :global(.input-group-text) {
    background-color: hsla(var(--white-color-hsl), 0.05) !important;
    color: hsla(var(--white-color-hsl), 0.72) !important;
    border: 1px solid hsla(var(--white-color-hsl), 0.1) !important;
    border-left: 1px solid hsla(var(--white-color-hsl), 0.08) !important;
    border-radius: 0 0.6rem 0.6rem 0;
    font-size: 1.3rem;
    font-weight: 500;
  }
  /* A phone (tabs above the settings): the settings fill the room under the tab row, so each tab is its own scroller there too
     (review of 3 Dec). */
  @media (max-width: 768px) {
    .settings-pages {
      flex: 1 1 0;
      min-height: 0;
    }
  }

  /* Android Phone Settings: always stack column (including 844x390 landscape!) and enforce >= 36px touch targets. */
  :global(:root.phone:not(.tv)) .settings {
    flex-direction: column !important;
  }
  :global(:root.phone:not(.tv)) .settings-pages {
    flex: 1 1 0 !important;
    min-height: 0 !important;
  }
  :global(:root.phone:not(.tv)) .page :global(.btn) {
    min-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone:not(.tv)) .page :global(.btn-square) {
    min-width: var(--phone-touch-min, 36px);
    min-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone) .tab-container {
    position: relative !important;
    padding-top: max(8px, var(--safe-area-top, 0px)) !important;
    padding-right: max(0px, var(--safe-area-right, 0px)) !important;
    padding-bottom: 0 !important;
    border-right: 0 !important;
    background: var(--dark-color) !important;
  }
  :global(:root.phone) .tab-column {
    border-bottom: 0 !important;
  }
  :global(:root.phone) .settings-heading {
    display: block !important;
    position: relative !important;
    padding: 0 14px 8px !important;
    font-size: 21px !important;
    line-height: 25px !important;
    font-weight: 800 !important;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  :global(:root.phone) .tab-row {
    justify-content: flex-start !important;
    overflow-x: auto !important;
    flex-wrap: nowrap !important;
    padding: 0 max(14px, var(--safe-area-right, 0px)) 10px 14px !important;
    gap: 6px !important;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-x: contain;
  }
  :global(:root.phone) .tab-row::-webkit-scrollbar {
    display: none;
  }
  :global(:root.phone) .tab-row > :global(.tab-label) {
    flex: 0 0 auto !important;
    height: auto !important;
    padding: 0 !important;
  }
  :global(:root.phone) .tab-row > :global(.tab-label > span) {
    width: 40px;
    height: 36px;
    padding: 0 !important;
    border-radius: 0.4rem !important;
    background: var(--dark-color-light);
    display: inline-flex !important;
    align-items: center;
    justify-content: center;
    transition: background-color 0.16s ease, color 0.16s ease, transform var(--phone-tap, 95ms) ease;
  }
  @media (max-width: 360px) {
    :global(:root.phone) .tab-row {
      padding: 0 max(10px, var(--safe-area-right, 0px)) 10px 10px !important;
      gap: 5px !important;
    }
    :global(:root.phone) .tab-row > :global(.tab-label > span) {
      width: 36px;
      height: 36px;
    }
  }
  :global(:root.phone) .tab-row > :global(.tab-label[data-dpad-active] > span),
  :global(:root.phone) .tab-row > :global(.tab-label[aria-selected='true'] > span),
  :global(:root.phone) .tab-row > :global(.tab-label.active > span) {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .tab-row > :global(.tab-label:active > span) {
    transform: scale(0.96);
  }
  :global(:root.phone) .tab-row > :global(.tab-label svg) {
    width: 18px !important;
    height: 18px !important;
    margin: 0 !important;
    padding: 0 !important;
  }
  :global(:root.phone) .tab-row > :global(.tab-label .d-none.d-sm-block) {
    display: none !important;
  }
  .ext-update-dot-phone {
    position: absolute;
    top: -3px;
    right: -4px;
    width: 6px;
    height: 6px;
  }
  :global(:root.phone) .settings-pages {
    margin-top: 0 !important;
    padding-top: 0 !important;
  }
  :global(:root.phone) .settings-pages :global(.root) {
    padding: 14px max(16px, var(--safe-area-right, 0px)) max(14px, var(--safe-area-bottom, 0px)) 16px !important;
  }
  /* A tab that is not open shows its icon and name dim. */
  .tab-row :global(.tab-dim) {
    color: var(--gray-color-very-dim);
  }
  /* A TV: raise inactive tab contrast for sofa readability, give the active tab a clear pill fill even when focus moves
     into the right-hand settings cards, and turn the focused tab crisp white (review of 3 Dec + council review). */
  :global(:root.tv) .tab-row :global(.tab-dim) {
    color: hsla(var(--white-color-hsl), 0.56);
  }
  :global(:root.tv) .tab-row :global(.tab-label[data-dpad-active] > span) {
    background: hsla(var(--white-color-hsl), 0.08);
    border-radius: 0.6rem;
  }
  :global(:root.tv) .tab-row :global(.tab-label:focus .tab-dim),
  :global(:root.gamepad-nav) .tab-row :global(.tab-label:focus .tab-dim) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  /* A list of tabs that runs taller than the screen scrolls, so its last tabs stay in reach. */
  :global(:root.tv) .tab-column {
    overflow-y: auto;
  }
  /* A TV: the "Settings" heading stays at the top of that list on the page's dark background, so the tabs scroll under it
     out of sight instead of showing through its words (look of 3 Dec). */
  :global(:root.tv) .settings-heading {
    position: sticky !important;
    top: 0;
    z-index: 2;
    background-color: var(--dark-color);
  }
  @media (hover: none) and (pointer: none) {
    /* The same list scrolls on a TV that is not marked as one (review of 3 Dec). */
    .tab-column {
      overflow-y: auto;
    }
    .settings-heading {
      position: sticky !important;
      top: 0;
      z-index: 2;
      background-color: var(--dark-color);
    }
  }
  /* At 0.64vw (156rem wide), Android TVs (including 1080p @ 320dpi = 960px CSS width < 992px lg breakpoint)
     use the full PC left vertical Settings sidebar (Up/Down categories, Right into settings, Left back to categories). */
  :global(:root.tv) .settings {
    flex-direction: row !important;
  }
  :global(:root.tv) .tab-container {
    position: relative !important;
    width: 28rem !important;
    flex: 0 0 28rem !important;
    height: 100% !important;
    border-right: .10rem var(--border-color-sp) solid !important;
  }
  :global(:root.tv) .tab-container.pt-safe-area {
    padding-top: 2rem !important;
  }
  :global(:root.tv) .tab-column {
    width: 100% !important;
    height: 100% !important;
    border-bottom: none !important;
    overflow-y: auto;
  }
  :global(:root.tv) .settings-heading {
    display: block !important;
    position: sticky !important;
    top: 0;
    z-index: 2;
    background-color: var(--dark-color);
  }
  :global(:root.tv) .settings-foot {
    display: block !important;
  }
  :global(:root.tv) .settings-foot p:last-child {
    margin-bottom: 2rem !important;
  }
  :global(:root.tv) .tab-row > :global(.tab-label.d-none.d-lg-block) {
    display: flex !important;
  }
  :global(:root.tv) .tab-row {
    flex-direction: column !important;
    justify-content: flex-start !important;
    align-items: stretch !important;
    margin-top: 1.2rem !important;
    padding: 0.6rem 1rem !important;
    overflow-x: visible !important;
    gap: 0.25rem;
  }
  :global(:root.tv) .tab-row > :global(.tab-label) {
    width: 100% !important;
    padding: 0.45rem 0.9rem !important;
    border-radius: 0.6rem;
  }
  :global(:root.tv) .settings-pages {
    margin-top: 0 !important;
    flex: 1 1 0 !important;
    min-width: 0 !important;
    height: 100% !important;
  }
  @media (hover: none) and (pointer: none) {
    .settings {
      flex-direction: row !important;
    }
    .tab-container {
      position: relative !important;
      width: 28rem !important;
      flex: 0 0 28rem !important;
      height: 100% !important;
      border-right: .10rem var(--border-color-sp) solid !important;
    }
    .tab-container.pt-safe-area {
      padding-top: 2rem !important;
    }
    .tab-column {
      width: 100% !important;
      height: 100% !important;
      border-bottom: none !important;
      overflow-y: auto;
    }
    .settings-heading {
      display: block !important;
      position: sticky !important;
      top: 0;
      z-index: 2;
      background-color: var(--dark-color);
    }
    .settings-foot {
      display: block !important;
    }
    .tab-row > :global(.tab-label.d-none.d-lg-block) {
      display: flex !important;
    }
    .tab-row {
      flex-direction: column !important;
      justify-content: flex-start !important;
      align-items: stretch !important;
      margin-top: 1.2rem !important;
      padding: 0.6rem 1rem !important;
      overflow-x: visible !important;
      gap: 0.25rem;
    }
    .tab-row > :global(.tab-label) {
      width: 100% !important;
      padding: 0.45rem 0.9rem !important;
      border-radius: 0.6rem;
    }
    .settings-pages {
      margin-top: 0 !important;
      flex: 1 1 0 !important;
      min-width: 0 !important;
      height: 100% !important;
    }
  }
  /* TV & gamepad Tier 4 focus for scroll-nav items (matching TabLabel). */
  :global(:root.tv) .scroll-nav-label > span,
  :global(:root.gamepad-nav) .scroll-nav-label > span {
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.tv) .scroll-nav-label:focus > span,
  :global(:root.gamepad-nav) .scroll-nav-label:focus > span {
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    outline: none !important;
    box-shadow: none !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
  }
  :global(:root.tv) .scroll-nav-label:focus > span :global(svg),
  :global(:root.tv) .scroll-nav-label:focus > span :global(div),
  :global(:root.gamepad-nav) .scroll-nav-label:focus > span :global(svg),
  :global(:root.gamepad-nav) .scroll-nav-label:focus > span :global(div) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .scroll-nav-label:focus,
  :global(:root.gamepad-nav) .scroll-nav-label:focus {
    outline: none !important;
    background-color: transparent !important;
    box-shadow: none !important;
  }
  /* Sections inside the default single-scroll settings view. */
  .settings-section {
    scroll-margin-top: 1.6rem;
  }
  .settings-section:not(.first-section) {
    margin-top: 3.4rem;
    padding-top: 2.6rem;
    border-top: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .settings-section-bar {
    gap: 1rem;
    margin-bottom: 1.4rem;
  }
  .settings-section-icon {
    width: 3.2rem;
    height: 3.2rem;
    border-radius: 0.65rem;
    background: hsla(var(--white-color-hsl), 0.07);
    color: var(--white-color);
  }
  .settings-section-title {
    font-size: 2rem;
    line-height: 1.25;
  }
  .settings-section-body > :global(h4:first-child) {
    margin-top: 0.4rem;
  }
  :global(:root.phone) .settings-section:not(.first-section) {
    margin-top: 22px;
    padding-top: 18px;
  }
  :global(:root.phone) .settings-section-bar {
    gap: 8px;
    margin-bottom: 10px;
  }
  :global(:root.phone) .settings-section-icon {
    width: 28px;
    height: 28px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .settings-section-title {
    font-size: 17px;
  }
</style>
