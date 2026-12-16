<script>
  /**
   * Installation & first-run screens scene (R339): mounts the app's own FirstLaunchSetupModal, DownloadFolderDialog,
   * ProfilesModal + LocalListSignInWarning, ExtensionQuestions, and UpdateModal full-stage through their `kit` seams, with a
   * true 100vw×100vh Fullscreen inspector and prev/next navigation across every installation screen.
   */
  import { Maximize2, Minimize2, ChevronLeft, ChevronRight, RotateCcw, EyeOff, Eye } from 'lucide-svelte'
  import SceneShell from '../SceneShell.svelte'
  import FirstLaunchSetupModal from '@/components/FirstLaunchSetupModal.svelte'
  import DownloadFolderDialog from '@/components/DownloadFolderDialog.svelte'
  import ProfilesModal from '@/modals/ProfilesModal.svelte'
  import ExtensionQuestions from '@/routes/settings/components/ExtensionQuestions.svelte'
  import UpdateModal from '@/modals/UpdateModal.svelte'
  import { INSTALLATION_SCREENS, installationScreen } from '../installationScreens.js'

  /** @type {string} */
  export let state = INSTALLATION_SCREENS[0].id

  const STATES = INSTALLATION_SCREENS.map(({ id, label }) => ({ id, label }))

  let fullscreen = false
  let hudHidden = false
  let resetTick = 0
  let lastAction = ''
  /** @type {Array<{ id: number, kind: string, title: string, description: string, yes: string, no: string }>} */
  let extQuestions = []

  $: current = installationScreen(state)
  $: currentIndex = Math.max(0, INSTALLATION_SCREENS.findIndex((s) => s.id === current.id))
  $: stepLabel = `${currentIndex + 1} / ${INSTALLATION_SCREENS.length}`
  $: baseKit = (resetTick, current.kit())
  $: if (current.component === 'extension-approval') {
    extQuestions = (baseKit.questions || []).map((q) => ({ ...q }))
  }

  $: firstLaunchKit = current.component === 'first-launch'
    ? {
        ...baseKit,
        onAction: ({ action, folder, autoGrab, titleLang, audioLanguage, subtitleLanguage, resolution, presetTheme, openAtLogin, startMinimized, clipRecorderEnabled }) => {
          if (action === 'folder') {
            lastAction = folder ? `Folder chosen: ${folder}` : 'Cleared to temporary folder'
          } else if (action === 'autoGrab') {
            lastAction = `Automatic downloads: ${autoGrab ? 'On' : 'Off'}`
          } else if (action === 'titleLang') {
            lastAction = `Title language: ${titleLang === 'english' ? 'English' : 'Romaji'}`
          } else if (action === 'audioLanguage') {
            lastAction = `Preferred audio: ${audioLanguage === 'eng' ? 'English' : 'Japanese'}`
          } else if (action === 'subtitleLanguage') {
            lastAction = `Subtitle language: ${subtitleLanguage || 'None'}`
          } else if (action === 'resolution') {
            lastAction = `Preferred resolution: ${resolution ? `${resolution}p` : 'Any'}`
          } else if (action === 'presetTheme') {
            lastAction = `Theme: ${presetTheme === 'default-amoled' ? 'AMOLED' : 'Dark'}`
          } else if (action === 'openAtLogin') {
            lastAction = `Launch on system startup: ${openAtLogin ? 'On' : 'Off'}`
          } else if (action === 'startMinimized') {
            lastAction = `Start minimized to tray: ${startMinimized ? 'On' : 'Off'}`
          } else if (action === 'clipRecorderEnabled') {
            lastAction = `Record clips & GIFs: ${clipRecorderEnabled ? 'On' : 'Off'}`
          } else if (action === 'save') {
            lastAction = `Save & continue (${folder || 'temporary folder'}, auto-download ${autoGrab ? 'On' : 'Off'})`
          } else {
            lastAction = 'Skipped first-launch setup (preview)'
          }
        }
      }
    : null

  $: folderKit = current.component === 'download-folder'
    ? {
        ...baseKit,
        onAction: (action) => {
          if (action === 'choose') lastAction = 'Choose folder clicked (preview)'
          else if (action === 'temporary') lastAction = 'Kept temporary folder for now (preview)'
          else lastAction = 'Dismissed download folder prompt (preview)'
        }
      }
    : null

  $: profilesKit = current.component === 'sign-in'
    ? {
        ...baseKit,
        localListWarning: baseKit.localListWarning
          ? {
              ...baseKit.localListWarning,
              onAnswer: (go) => {
                lastAction = go
                  ? `Confirmed sign-in to ${baseKit.localListWarning.service} (preview)`
                  : 'Cancelled sign-in: keeping local list (preview)'
              }
            }
          : null,
        onAction: (action) => {
          if (action === 'anilist') lastAction = 'AniList sign-in clicked (preview)'
          else if (action === 'myanimelist') lastAction = 'MyAnimeList sign-in clicked (preview)'
          else if (action === 'close') lastAction = 'Closed sign-in modal (preview)'
          else lastAction = `Profile action: ${action} (preview)`
        }
      }
    : null

  $: extensionKit = current.component === 'extension-approval'
    ? {
        questions: extQuestions,
        onAnswer: (id, yes) => {
          const item = extQuestions.find((q) => q.id === id)
          extQuestions = extQuestions.filter((q) => q.id !== id)
          if (item) lastAction = `${yes ? item.yes : item.no}: ${item.title}`
        }
      }
    : null

  $: updateKit = current.component === 'update' ? baseKit : null

  function selectScreen (id) {
    state = id
    lastAction = ''
    resetTick += 1
  }

  function step (delta) {
    const next = (currentIndex + delta + INSTALLATION_SCREENS.length) % INSTALLATION_SCREENS.length
    selectScreen(INSTALLATION_SCREENS[next].id)
  }

  function resetCurrent () {
    lastAction = 'Reset screen to initial state'
    resetTick += 1
  }

  function toggleFullscreen () {
    fullscreen = !fullscreen
    if (!fullscreen) hudHidden = false
  }

  function onKeydown (/** @type {KeyboardEvent} */ e) {
    const tag = /** @type {HTMLElement | null} */ (e.target)?.tagName
    const editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    if (fullscreen && e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      fullscreen = false
      hudHidden = false
      return
    }
    if (editing || e.ctrlKey || e.metaKey || e.altKey) return
    if (fullscreen && e.key === 'ArrowRight') {
      e.preventDefault()
      step(1)
    } else if (fullscreen && e.key === 'ArrowLeft') {
      e.preventDefault()
      step(-1)
    } else if ((e.key === 'f' || e.key === 'F') && !e.repeat) {
      e.preventDefault()
      toggleFullscreen()
    }
  }

  /**
   * Moves the stage directly under `document.body` while fullscreen so parent overflow/will-change layers cannot clip a
   * `position: fixed; inset: 0` fullscreen canvas, and puts it cleanly back in place when leaving fullscreen.
   */
  function portalWhen (node, active) {
    const anchor = document.createComment('installation-stage-anchor')
    let portaled = false

    function sync (shouldPortal) {
      if (shouldPortal && !portaled) {
        node.parentNode?.insertBefore(anchor, node)
        document.body.appendChild(node)
        portaled = true
      } else if (!shouldPortal && portaled) {
        anchor.parentNode?.insertBefore(node, anchor)
        anchor.parentNode?.removeChild(anchor)
        portaled = false
      }
    }

    sync(active)
    return {
      update: sync,
      destroy () {
        if (portaled) {
          node.parentNode?.removeChild(node)
          anchor.parentNode?.removeChild(anchor)
        }
      }
    }
  }
</script>

<svelte:window on:keydown|capture={onKeydown} />

<SceneShell
  title='Installation screens'
  hint='Every first-launch, download-folder, sign-in, extension-approval, and update-install screen rendered full-stage using the real app components.'
  states={STATES}
  {state}
  onState={selectScreen}
>
  <div class='install-stage' class:fullscreen use:portalWhen={fullscreen}>
    <!-- Subtle Shiru desktop window backdrop behind modal scrims so elevation, shadows, and borders read at true contrast. -->
    <div class='app-backdrop' class:android-frame={current.id === 'first-launch-android' || current.id === 'update-android'} aria-hidden='true'>
      <div class='backdrop-rail'>
        <div class='backdrop-logo'></div>
        <div class='backdrop-dot active'></div>
        <div class='backdrop-dot'></div>
        <div class='backdrop-dot'></div>
        <div class='backdrop-dot'></div>
        <div class='backdrop-dot bottom'></div>
      </div>
      <div class='backdrop-canvas'>
        <div class='backdrop-hero'>
          <div class='backdrop-hero-title'></div>
          <div class='backdrop-hero-line'></div>
          <div class='backdrop-hero-line short'></div>
          <div class='backdrop-hero-btns'>
            <div class='backdrop-btn primary'></div>
            <div class='backdrop-btn'></div>
          </div>
        </div>
        <div class='backdrop-shelf'>
          <div class='backdrop-shelf-head'></div>
          <div class='backdrop-cards'>
            {#each { length: 6 } as _}
              <div class='backdrop-card'></div>
            {/each}
          </div>
        </div>
      </div>
    </div>

    <!-- Real app screen mounted full-stage through its zero-side-effect `kit` seam. -->
    <div class='install-screen-layer'>
      {#key `${current.id}:${resetTick}`}
        {#if current.component === 'first-launch'}
          <FirstLaunchSetupModal kit={firstLaunchKit} />
        {:else if current.component === 'download-folder'}
          <DownloadFolderDialog kit={folderKit} />
        {:else if current.component === 'sign-in'}
          <ProfilesModal kit={profilesKit} />
        {:else if current.component === 'extension-approval'}
          <div class='ext-stage-scroll'>
            <div class='ext-stage-inner'>
              <div class='ext-stage-head'>
                <span class='ext-stage-eyebrow'>Settings · Extensions</span>
                <h2 class='ext-stage-title'>Extension install &amp; code approval</h2>
                <p class='ext-stage-sub'>Pending approval prompts wait here until answered so no unverified extension code runs silently.</p>
              </div>
              {#if extQuestions.length}
                <ExtensionQuestions kit={extensionKit} />
              {:else}
                <div class='ext-empty-card'>
                  <p class='ext-empty-text'>All sample approval prompts have been answered.</p>
                  <button type='button' class='hud-btn hud-btn-primary' on:click={resetCurrent}>
                    <RotateCcw size='1.4rem' />
                    <span>Restore prompts</span>
                  </button>
                </div>
              {/if}
            </div>
          </div>
        {:else if current.component === 'update'}
          <UpdateModal kit={updateKit} />
        {/if}
      {/key}
    </div>

    <!-- Top context bar (stage mode only) -->
    {#if !fullscreen}
      <div class='stage-top-bar'>
        <div class='stage-meta'>
          <span class='stage-step'>{stepLabel}</span>
          <span class='stage-group'>{current.group}</span>
          <span class='stage-when'>{current.when}</span>
        </div>
        <div class='stage-top-actions'>
          <button type='button' class='hud-btn' aria-label='Previous screen' on:click={() => step(-1)}>
            <ChevronLeft size='1.5rem' />
          </button>
          <button type='button' class='hud-btn' aria-label='Next screen' on:click={() => step(1)}>
            <ChevronRight size='1.5rem' />
          </button>
          <button type='button' class='hud-btn' on:click={resetCurrent}>
            <RotateCcw size='1.35rem' />
            <span>Reset</span>
          </button>
          <button type='button' class='hud-btn hud-btn-primary' on:click={toggleFullscreen}>
            <Maximize2 size='1.35rem' />
            <span>Fullscreen</span>
          </button>
        </div>
      </div>
    {/if}

    <!-- Interactive feedback readout whenever a control inside a previewed screen is clicked -->
    {#if lastAction && (!fullscreen || !hudHidden)}
      <div class='action-toast' class:in-fullscreen={fullscreen} role='status' aria-live='polite'>
        <span class='action-dot' aria-hidden='true'></span>
        <span>{lastAction}</span>
      </div>
    {/if}

    <!-- Floating fullscreen HUD -->
    {#if fullscreen}
      {#if hudHidden}
        <button type='button' class='hud-reveal-btn' on:click={() => { hudHidden = false }}>
          <Eye size='1.4rem' />
          <span>Show controls</span>
        </button>
      {:else}
        <div class='fs-hud' role='region' aria-label='Fullscreen installation screen controls'>
          <div class='fs-hud-main'>
            <button type='button' class='hud-btn' aria-label='Previous installation screen' on:click={() => step(-1)}>
              <ChevronLeft size='1.55rem' />
            </button>
            <div class='fs-hud-info'>
              <div class='fs-hud-title-row'>
                <span class='stage-step'>{stepLabel}</span>
                <span class='fs-hud-title'>{current.title}</span>
              </div>
              <div class='fs-hud-when'>{current.when}</div>
            </div>
            <button type='button' class='hud-btn' aria-label='Next installation screen' on:click={() => step(1)}>
              <ChevronRight size='1.55rem' />
            </button>
          </div>
          <div class='fs-hud-actions'>
            <button type='button' class='hud-btn' on:click={resetCurrent}>
              <RotateCcw size='1.35rem' />
              <span>Reset</span>
            </button>
            <button type='button' class='hud-btn' on:click={() => { hudHidden = true }}>
              <EyeOff size='1.35rem' />
              <span>Hide bar</span>
            </button>
            <button type='button' class='hud-btn hud-btn-primary' on:click={toggleFullscreen}>
              <Minimize2 size='1.35rem' />
              <span>Exit fullscreen</span>
            </button>
          </div>
        </div>
      {/if}
    {/if}
  </div>
</SceneShell>

<style>
  .install-stage {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--dark-color);
  }
  .install-stage.fullscreen {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    z-index: 100020;
  }

  /* Authentic Shiru window canvas behind modals */
  .app-backdrop {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    background: var(--dark-color);
    pointer-events: none;
    user-select: none;
    overflow: hidden;
  }
  .backdrop-rail {
    width: 6.4rem;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1.6rem;
    padding: 3.4rem 0 2rem;
    background: var(--dark-color-dim);
    border-right: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
  }
  .app-backdrop.android-frame .backdrop-rail {
    display: none;
  }
  .backdrop-logo {
    width: 2.8rem;
    height: 2.8rem;
    border-radius: 0.7rem;
    background: hsla(var(--white-color-hsl), 0.12);
    margin-bottom: 1rem;
  }
  .backdrop-dot {
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 0.6rem;
    background: hsla(var(--white-color-hsl), 0.05);
  }
  .backdrop-dot.active {
    background: hsla(var(--white-color-hsl), 0.16);
  }
  .backdrop-dot.bottom {
    margin-top: auto;
  }
  .backdrop-canvas {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: radial-gradient(ellipse 80% 60% at 75% 12%, hsla(var(--tertiary-color-hsl), 0.14), transparent 65%), var(--dark-color);
  }
  .backdrop-hero {
    padding: 8rem 4rem 3.2rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .backdrop-hero-title {
    width: min(32rem, 55%);
    height: 3.6rem;
    border-radius: 0.6rem;
    background: hsla(var(--white-color-hsl), 0.07);
  }
  .backdrop-hero-line {
    width: min(44rem, 70%);
    height: 1.2rem;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.045);
  }
  .backdrop-hero-line.short {
    width: min(28rem, 45%);
  }
  .backdrop-hero-btns {
    display: flex;
    gap: 1rem;
    margin-top: 0.8rem;
  }
  .backdrop-btn {
    width: 12rem;
    height: 3.8rem;
    border-radius: 0.55rem;
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .backdrop-btn.primary {
    background: hsla(var(--white-color-hsl), 0.14);
  }
  .backdrop-shelf {
    padding: 1.6rem 4rem 3rem;
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
  }
  .backdrop-shelf-head {
    width: 16rem;
    height: 1.6rem;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.06);
  }
  .backdrop-cards {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 1.6rem;
  }
  .backdrop-card {
    aspect-ratio: 2 / 3;
    border-radius: 0.6rem;
    background: hsla(var(--white-color-hsl), 0.04);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.04);
  }
  @supports not (aspect-ratio: 1) {
    .backdrop-card {
      height: 0;
      padding-top: 150%;
    }
  }

  .install-screen-layer {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 2;
  }

  /* Extension approval full-stage settings canvas */
  .ext-stage-scroll {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    overflow-y: auto;
    background: var(--dark-color);
    padding: 6.4rem 3rem 9rem;
    display: flex;
    justify-content: center;
  }
  .install-stage.fullscreen .ext-stage-scroll {
    padding-top: 4rem;
  }
  .ext-stage-inner {
    width: min(86rem, 100%);
  }
  .ext-stage-head {
    margin-bottom: 1.8rem;
  }
  .ext-stage-eyebrow {
    display: inline-block;
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.48);
  }
  .ext-stage-title {
    margin: 0.35rem 0 0;
    font-size: 2rem;
    font-weight: 800;
    color: hsl(var(--white-color-hsl));
    line-height: 1.2;
  }
  .ext-stage-sub {
    margin: 0.45rem 0 0;
    font-size: 1.3rem;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .ext-empty-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.4rem;
    padding: 1.8rem 2rem;
    border-radius: 0.7rem;
    background: var(--dark-color-light);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
  }
  .ext-empty-text {
    margin: 0;
    font-size: 1.35rem;
    color: hsla(var(--white-color-hsl), 0.75);
  }

  /* Top bar (non-fullscreen stage mode) */
  .stage-top-bar {
    position: absolute;
    top: 1.2rem;
    left: 1.4rem;
    right: 1.4rem;
    z-index: 120;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    padding: 0.7rem 1rem;
    border-radius: 0.7rem;
    background: var(--dark-color);
    background: hsla(var(--dark-color-hsl), 0.88);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
    backdrop-filter: blur(10px);
    box-shadow: 0 0.8rem 2.4rem hsla(var(--black-color-hsl), 0.45);
  }
  .stage-meta {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
    overflow: hidden;
  }
  .stage-step {
    flex-shrink: 0;
    padding: 0.2rem 0.6rem;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.1);
    color: hsl(var(--white-color-hsl));
    font-size: 1.12rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .stage-group {
    flex-shrink: 0;
    font-size: 1.2rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
  }
  .stage-when {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.62);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .stage-top-actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  /* Action feedback pill */
  .action-toast {
    position: absolute;
    left: 1.6rem;
    bottom: 1.6rem;
    z-index: 130;
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    max-width: min(52rem, calc(100% - 3.2rem));
    padding: 0.65rem 1.15rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color);
    background: hsla(var(--dark-color-hsl), 0.94);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
    font-size: 1.2rem;
    font-weight: 600;
    box-shadow: 0 0.8rem 2.4rem hsla(var(--black-color-hsl), 0.55);
  }
  .action-toast.in-fullscreen {
    bottom: 8.6rem;
    left: 50%;
    transform: translateX(-50%);
  }
  .action-dot {
    width: 0.7rem;
    height: 0.7rem;
    border-radius: 50%;
    background: var(--current-color);
    flex-shrink: 0;
  }

  /* Fullscreen floating HUD */
  .fs-hud {
    position: absolute;
    left: 50%;
    bottom: 1.8rem;
    transform: translateX(-50%);
    z-index: 130;
    width: min(92rem, calc(100vw - 3.2rem));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.4rem;
    padding: 0.85rem 1.2rem;
    border-radius: 0.8rem;
    background: var(--dark-color);
    background: hsla(var(--dark-color-hsl), 0.9);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.13);
    backdrop-filter: blur(12px);
    box-shadow: 0 1.2rem 3.4rem hsla(var(--black-color-hsl), 0.65);
  }
  :global(:root.tv) .stage-top-bar,
  :global(:root.tv) .fs-hud {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    background: var(--dark-color);
  }
  .fs-hud-main {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    min-width: 0;
    flex: 1;
  }
  .fs-hud-info {
    min-width: 0;
    flex: 1;
  }
  .fs-hud-title-row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
  }
  .fs-hud-title {
    font-size: 1.32rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .fs-hud-when {
    margin-top: 0.2rem;
    font-size: 1.15rem;
    color: hsla(var(--white-color-hsl), 0.6);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .fs-hud-actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.55rem;
  }
  .hud-reveal-btn {
    position: absolute;
    right: 1.8rem;
    bottom: 1.8rem;
    z-index: 130;
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.2rem;
    padding: 0 1.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.88);
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
  }
  .hud-reveal-btn:hover {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }

  .hud-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    height: 3rem;
    padding: 0 0.95rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.88);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.13s ease, color 0.13s ease;
  }
  .hud-btn:hover {
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
  }
  .hud-btn-primary {
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
    font-weight: 700;
  }
  .hud-btn-primary:hover {
    background: hsla(var(--white-color-hsl), 0.86);
    color: hsl(var(--dark-color-hsl));
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .hud-btn:focus:not(:focus-visible),
  :global(:root:not(.tv):not(.gamepad-nav)) .hud-reveal-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }

  @media (max-width: 780px) {
    .stage-when,
    .fs-hud-when {
      display: none;
    }
    .fs-hud {
      flex-direction: column;
      align-items: stretch;
      gap: 0.8rem;
    }
    .fs-hud-actions {
      justify-content: flex-end;
    }
  }
</style>
