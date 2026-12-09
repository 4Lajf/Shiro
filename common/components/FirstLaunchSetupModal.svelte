<script>
  /**
   * One-time first-launch setup modal: guides new users through common viewing
   * preferences, downloads, and appearance/desktop extras in a few focused steps.
   */
  import { onDestroy, onMount } from 'svelte'
  import { Check, ChevronLeft, ChevronRight, FolderOpen } from 'lucide-svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { settings } from '@/modules/settings.js'
  import { setStyle } from '@/modules/themes.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { COMMON, ELECTRON, MPV } from '@/modules/bridge.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { temporaryFolder } from '@/modules/downloadFolder.js'
  import { storedSeasonalSettings, updateSeasonalSettings } from '@/modules/seasonal/settings.js'
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { shouldShowFirstLaunchSetup, buildFirstLaunchPatch } from '@/modules/firstLaunchSetup.js'
  import { escapePopover } from '@/modules/lib/popover.js'
  import Helper from '@/modules/providers/helper.js'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { toast } from 'svelte-sonner'

  const SUBTITLE_LANGUAGE_OPTIONS = [
    { value: '', label: 'None' },
    { value: 'eng', label: 'English' },
    { value: 'jpn', label: 'Japanese' },
    { value: 'chi', label: 'Chinese' },
    { value: 'por', label: 'Portuguese' },
    { value: 'spa', label: 'Spanish (Spain)' },
    { value: 'lat', label: 'Spanish (Latin America)' },
    { value: 'ger', label: 'German' },
    { value: 'pol', label: 'Polish' },
    { value: 'cze', label: 'Czech' },
    { value: 'dan', label: 'Danish' },
    { value: 'gre', label: 'Greek' },
    { value: 'fin', label: 'Finnish' },
    { value: 'fre', label: 'French' },
    { value: 'hun', label: 'Hungarian' },
    { value: 'ita', label: 'Italian' },
    { value: 'kor', label: 'Korean' },
    { value: 'dut', label: 'Dutch' },
    { value: 'nor', label: 'Norwegian' },
    { value: 'rum', label: 'Romanian' },
    { value: 'rus', label: 'Russian' },
    { value: 'slo', label: 'Slovak' },
    { value: 'swe', label: 'Swedish' },
    { value: 'ara', label: 'Arabic' },
    { value: 'idn', label: 'Indonesian' }
  ]

  const RESOLUTION_OPTIONS = [
    { value: '720', label: '720p' },
    { value: '1080', label: '1080p' },
    { value: '2160', label: '2160p' },
    { value: '', label: 'Any' }
  ]

  /** Preview mode for the UI Kit: opens immediately and never writes to real settings. */
  export let preview = false
  /** Optional close callback used in preview mode. @type {(() => void) | null} */
  export let onClose = null
  /**
   * Inline UI Kit seam (R339): renders the real modal full-stage inside its host container (no body portal) with deterministic
   * fixture state and zero writes to real settings. The app leaves `kit` unset.
   * @type {null | {
   *   chosenFolder?: string,
   *   chosenAutoGrab?: boolean,
   *   chosenTitleLang?: string,
   *   chosenAudioLang?: string,
   *   chosenSubLang?: string,
   *   chosenResolution?: string,
   *   chosenTheme?: string,
   *   chosenOpenAtLogin?: boolean,
   *   chosenStartMinimized?: boolean,
   *   chosenClipRecorder?: boolean,
   *   temporaryFolder?: string | null,
   *   showTitleLangRow?: boolean,
   *   showFolderRow?: boolean,
   *   showAutoGrabRow?: boolean,
   *   showStartupRow?: boolean,
   *   showClipRecorderRow?: boolean,
   *   pickingFolder?: boolean,
   *   initialStep?: number | 'viewing' | 'downloads' | 'extras',
   *   onAction?: (detail: { action: string, folder: string, autoGrab: boolean, titleLang: string, audioLanguage: string, subtitleLanguage: string, resolution: string, presetTheme: string }) => void
   * }}
   */
  export let kit = null

  let open = preview || !!kit
  let initialDomTheme = null
  let themeSaved = false
  let unregBack = null
  $: if (!kit && open) {
    if (!unregBack) {
      unregBack = registerBackOverlay(() => {
        if (!escapePopover()) {
          if (stepIndex > 0) prevStep()
          else applyAndClose('skip')
        }
        return true
      })
    }
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => {
    unregBack?.()
    unregBack = null
    if (!kit && !themeSaved && initialDomTheme) {
      document.documentElement.setAttribute('data-theme', initialDomTheme)
    }
  })

  let pickingFolder = false
  let chosenFolder = ''
  let chosenAutoGrab = false
  let chosenTitleLang = 'romaji'
  let chosenAudioLang = 'jpn'
  let chosenSubLang = 'eng'
  let chosenResolution = '1080'
  let chosenTheme = 'default-dark'
  let loginItemSupported = false
  let chosenOpenAtLogin = false
  let chosenStartMinimized = true
  let chosenClipRecorder = false

  let stepIndex = 0
  /** @type {HTMLElement | null} */
  let stepBodyEl = null
  /** @type {typeof kit} */
  let appliedKitRef = null

  $: isKit = !!kit
  $: showTitleLangRow = kit ? (kit.showTitleLangRow ?? true) : !Helper.isAniAuth()
  $: showFolderRow = kit ? (kit.showFolderRow ?? true) : !SUPPORTS.isAndroid
  $: showAutoGrabRow = kit ? (kit.showAutoGrabRow ?? true) : KEEPS_DOWNLOAD_RECORDS
  $: showStartupRow = kit ? (kit.showStartupRow ?? (kit.showFolderRow ?? true)) : (!SUPPORTS.isAndroid && loginItemSupported)
  $: showClipRecorderRow = kit ? (kit.showClipRecorderRow ?? (kit.showFolderRow ?? true)) : !SUPPORTS.isAndroid
  $: tempFolderPath = kit ? (kit.temporaryFolder ?? null) : $temporaryFolder

  $: hasDesktopExtras = showStartupRow || showClipRecorderRow
  $: steps = [
    {
      id: 'viewing',
      label: 'Viewing',
      railSub: 'Language & quality',
      title: 'Viewing preferences',
      subtitle: 'Pick your preferred languages and video quality.'
    },
    ...(showFolderRow || showAutoGrabRow
      ? [{
          id: 'downloads',
          label: 'Downloads',
          railSub: showFolderRow && showAutoGrabRow ? 'Folder & auto-grab' : (showFolderRow ? 'Download folder' : 'Automatic downloads'),
          title: showFolderRow ? 'Downloads & storage' : 'Automatic downloads',
          subtitle: showFolderRow
            ? 'Choose where episodes are saved and whether new releases download automatically.'
            : 'Choose whether new episodes on your Watching list download automatically.'
        }]
      : []),
    {
      id: 'extras',
      label: hasDesktopExtras ? 'App & extras' : 'Appearance',
      railSub: hasDesktopExtras ? 'Theme & features' : 'Color theme',
      title: hasDesktopExtras ? 'Appearance & extras' : 'Appearance',
      subtitle: hasDesktopExtras
        ? 'Choose your theme and optional desktop features.'
        : 'Choose the look that fits your screen.'
    }
  ]

  $: if (kit && kit !== appliedKitRef) {
    appliedKitRef = kit
    open = true
    chosenFolder = String(kit.chosenFolder || '').trim()
    chosenAutoGrab = !!kit.chosenAutoGrab
    chosenTitleLang = kit.chosenTitleLang || 'romaji'
    chosenAudioLang = kit.chosenAudioLang || 'jpn'
    chosenSubLang = kit.chosenSubLang ?? 'eng'
    chosenResolution = kit.chosenResolution ?? '1080'
    chosenTheme = kit.chosenTheme || 'default-dark'
    chosenOpenAtLogin = !!kit.chosenOpenAtLogin
    chosenStartMinimized = kit.chosenStartMinimized ?? true
    chosenClipRecorder = !!kit.chosenClipRecorder
    pickingFolder = !!kit.pickingFolder
    if (typeof kit.initialStep === 'number') {
      stepIndex = Math.max(0, Math.min(steps.length - 1, kit.initialStep))
    } else if (typeof kit.initialStep === 'string') {
      const idx = steps.findIndex((s) => s.id === kit.initialStep)
      stepIndex = idx >= 0 ? idx : 0
    } else {
      stepIndex = 0
    }
  }

  $: if (stepIndex >= steps.length) {
    stepIndex = Math.max(0, steps.length - 1)
  }

  $: currentStep = steps[stepIndex] || steps[0]
  $: isFirstStep = stepIndex === 0
  $: isLastStep = stepIndex >= steps.length - 1
  $: progressPct = steps.length > 0 ? ((stepIndex + 1) / steps.length) * 100 : 100

  function goToStep (nextIdx) {
    if (pickingFolder) return
    const clamped = Math.max(0, Math.min(steps.length - 1, nextIdx))
    if (clamped === stepIndex) return
    escapePopover()
    stepIndex = clamped
    if (stepBodyEl) stepBodyEl.scrollTop = 0
  }

  function prevStep () {
    goToStep(stepIndex - 1)
  }

  function nextStep () {
    goToStep(stepIndex + 1)
  }

  function currentSnapshot (action) {
    return {
      action,
      folder: chosenFolder,
      autoGrab: chosenAutoGrab,
      titleLang: chosenTitleLang,
      audioLanguage: chosenAudioLang,
      subtitleLanguage: chosenSubLang,
      resolution: chosenResolution,
      presetTheme: chosenTheme,
      openAtLogin: chosenOpenAtLogin,
      startMinimized: chosenStartMinimized,
      clipRecorderEnabled: chosenClipRecorder
    }
  }

  onMount(() => {
    if (!kit) {
      initialDomTheme = document.documentElement.getAttribute('data-theme') || 'default-dark'
    }
    const s = settings.value || {}
    const seasonal = storedSeasonalSettings()
    chosenFolder = String(s.torrentPathNew || '').trim()
    chosenAutoGrab = !!seasonal?.autoGrab
    chosenTitleLang = s.titleLang === 'english' ? 'english' : 'romaji'
    chosenAudioLang = s.audioLanguage === 'eng' ? 'eng' : 'jpn'
    chosenSubLang = typeof s.subtitleLanguage === 'string' ? s.subtitleLanguage : 'eng'
    chosenResolution = ['2160', '1080', '720', ''].includes(seasonal?.resolution) ? seasonal.resolution : (['2160', '1080', '720', ''].includes(s.rssQuality) ? s.rssQuality : '1080')
    chosenTheme = s.presetTheme === 'default-amoled' ? 'default-amoled' : 'default-dark'
    chosenClipRecorder = !!s.clipRecorderEnabled

    if (!kit && !SUPPORTS.isAndroid && typeof ELECTRON.getLoginItem === 'function') {
      ELECTRON.getLoginItem().then((st) => {
        if (!st) return
        loginItemSupported = !!st.supported
        chosenOpenAtLogin = !!st.openAtLogin
        chosenStartMinimized = st.openAtLogin ? !!st.startMinimized : true
      }).catch(() => {})
    }

    if (kit || preview) {
      open = true
      return
    }
    if (!shouldShowFirstLaunchSetup(s, { keepsDownloadRecords: KEEPS_DOWNLOAD_RECORDS, isAndroid: SUPPORTS.isAndroid })) return
    open = true
  })

  async function chooseFolder () {
    if (pickingFolder) return
    if (kit || preview) {
      chosenFolder = chosenFolder ? '' : 'D:\\Anime\\Downloads'
      kit?.onAction?.(currentSnapshot('folder'))
      return
    }
    pickingFolder = true
    try {
      const res = await COMMON.pickFolder('Choose where downloads are saved')
      if (!res?.cancelled && res?.path) {
        chosenFolder = String(res.path).trim()
      }
    } finally {
      pickingFolder = false
    }
  }

  function selectTheme (next) {
    chosenTheme = next
    if (!kit) {
      document.documentElement.setAttribute('data-theme', next)
    }
    kit?.onAction?.(currentSnapshot('presetTheme'))
  }

  function setAutoGrab (next) {
    chosenAutoGrab = next
    kit?.onAction?.(currentSnapshot('autoGrab'))
  }

  function setOpenAtLogin (next) {
    chosenOpenAtLogin = !!next
    kit?.onAction?.(currentSnapshot('openAtLogin'))
  }

  function setStartMinimized (next) {
    chosenStartMinimized = !!next
    kit?.onAction?.(currentSnapshot('startMinimized'))
  }

  function setClipRecorder (next) {
    chosenClipRecorder = !!next
    kit?.onAction?.(currentSnapshot('clipRecorderEnabled'))
  }

  function applyAndClose (action) {
    if (kit) {
      kit.onAction?.(currentSnapshot(action))
      return
    }
    open = false
    if (preview) {
      if (initialDomTheme) document.documentElement.setAttribute('data-theme', initialDomTheme)
      onClose?.()
      return
    }
    if (action !== 'save' && initialDomTheme) {
      document.documentElement.setAttribute('data-theme', initialDomTheme)
    }
    const { settingsPatch, seasonalPatch } = buildFirstLaunchPatch({
      action,
      autoGrab: chosenAutoGrab,
      downloadFolder: chosenFolder,
      titleLang: showTitleLangRow ? chosenTitleLang : undefined,
      audioLanguage: chosenAudioLang,
      subtitleLanguage: chosenSubLang,
      resolution: chosenResolution,
      presetTheme: chosenTheme,
      clipRecorderEnabled: showClipRecorderRow ? chosenClipRecorder : undefined,
      keepsDownloadRecords: KEEPS_DOWNLOAD_RECORDS,
      isAndroid: SUPPORTS.isAndroid
    })
    const prevTheme = settings.value?.presetTheme
    settings.value = { ...settings.value, ...settingsPatch }
    if (Object.keys(seasonalPatch).length) {
      updateSeasonalSettings(seasonalPatch)
    }
    if (action === 'save' && showStartupRow && typeof ELECTRON.setLoginItem === 'function') {
      ELECTRON.setLoginItem({
        openAtLogin: chosenOpenAtLogin,
        startMinimized: chosenOpenAtLogin ? chosenStartMinimized : false
      }).catch(() => {})
    }
    if (action === 'save' && showClipRecorderRow && chosenClipRecorder) {
      toast.message('Downloading Clip Maker add-on...', {
        description: 'Shiru will keep it updated automatically. You can turn it off anytime in Settings > Player.'
      })
      MPV.installClipEngine().then((res) => {
        if (res?.ok) {
          toast.success('Clip Maker ready', { description: 'Press R while watching to record MP4 clips or GIFs.' })
        } else if (!res?.cancelled) {
          toast.error('Could not download Clip Maker add-on', { description: res?.error || 'Try again from Settings > Player.' })
        }
      }).catch(() => {})
    }
    if (action === 'save' && settingsPatch.presetTheme) {
      themeSaved = true
      if (settingsPatch.presetTheme !== prevTheme || initialDomTheme !== settingsPatch.presetTheme) {
        setStyle()
      }
    }
    if (action === 'save' && seasonalPatch.autoGrab) {
      toast.message('Automatic downloads on')
    }
  }

  // The dialog remembers what had the focus when it opened and hands the focus back to it when it closes (left on the page's
  // body, a remote's next press had nothing to start from; review of 3 Dec).
  function portal (node, enabled = true) {
    if (!enabled) return {}
    const active = document.activeElement
    const previousFocus = active instanceof HTMLElement && active !== document.body && !node.contains(active) ? active : null
    document.body.appendChild(node)
    return {
      destroy () {
        const focused = document.activeElement
        const lost = !focused || focused === document.body || node.contains(focused)
        node.parentNode?.removeChild(node)
        if (lost && previousFocus?.isConnected) {
          try { previousFocus.focus({ preventScroll: true }) } catch (_) {}
        }
      }
    }
  }

  function onKey (/** @type {KeyboardEvent} */ e) {
    if (!kit && open && e.key === 'Escape') {
      if (escapePopover()) {
        e.stopImmediatePropagation()
        return
      }
      e.stopImmediatePropagation()
      if (stepIndex > 0) prevStep()
    }
  }

  // Focused on the next frame, once the portal has moved the dialog to the page's body (focused before that, the focus was lost
  // and a remote's first press had nothing to start from; review of 3 Dec). The focus does not scroll the window, so on a phone
  // held sideways it opens at its top rather than scrolled to its buttons (review of 4 Dec). The buttons sit below the choices'
  // scrolling part and are always in view, so the focused one is seen at once (review of 4 Dec).
  function focusFirst (node, enabled = true) {
    if (!enabled) return
    requestAnimationFrame(() => {
      if (node.isConnected) node.focus({ preventScroll: true })
    })
  }
</script>

<svelte:window on:keydown|capture={onKey} />

{#if open}
  <div class='setup-layer' class:is-kit={isKit} data-theme-preview={chosenTheme} use:portal={!isKit}>
    <div class='setup-scrim' aria-hidden='true' in:scrimFade|global={{ duration: isKit ? 0 : 180 }} out:scrimFade|global={{ duration: isKit ? 0 : 140 }}></div>
    <div class='setup-dialog' role='dialog' aria-modal='true' aria-label='Welcome to Shiru' in:modalPop|global={{ duration: isKit ? 0 : 210 }} out:modalPop|global={{ duration: isKit ? 0 : 150, out: true }}>
      <aside class='setup-rail'>
        <div class='setup-brand'>
          <img class='setup-icon' src='./icon_filled.png' alt='' draggable='false' />
          <div class='setup-brand-text'>
            <h2 class='setup-title'>Welcome to Shiru</h2>
            <p class='setup-sub'>Quick setup before you start.</p>
          </div>
        </div>

        <nav class='setup-steps' aria-label='Setup steps'>
          {#each steps as step, i (step.id)}
            <button
              type='button'
              class='setup-step-btn'
              class:active={i === stepIndex}
              class:done={i < stepIndex}
              aria-current={i === stepIndex ? 'step' : undefined}
              disabled={pickingFolder}
              on:click={() => goToStep(i)}
            >
              <span class='setup-step-badge' aria-hidden='true'>
                {#if i < stepIndex}
                  <Check size='1.3rem' strokeWidth={2.8} />
                {:else}
                  {i + 1}
                {/if}
              </span>
              <span class='setup-step-meta'>
                <span class='setup-step-name'>{step.label}</span>
                <span class='setup-step-rail-sub'>{step.railSub}</span>
              </span>
            </button>
          {/each}
        </nav>

        <div class='setup-rail-foot'>
          <span class='setup-hint'>Change these anytime in Settings.</span>
        </div>
      </aside>

      <div class='setup-main'>
        <div class='setup-step-head'>
          <div class='setup-step-kicker-row'>
            <span class='setup-step-kicker'>Step {stepIndex + 1} of {steps.length}</span>
            <div class='setup-progress-track' aria-hidden='true'>
              <div class='setup-progress-fill' style='width: {progressPct}%;'></div>
            </div>
          </div>
          <h3 class='setup-step-title'>{currentStep.title}</h3>
          <p class='setup-step-sub'>{currentStep.subtitle}</p>
        </div>

        <div class='setup-step-body' bind:this={stepBodyEl}>
          {#if currentStep.id === 'viewing'}
            <div class='setup-grid'>
              {#if showTitleLangRow}
                <div class='setup-tile'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Title language</div>
                    <div class='setup-row-desc'>Choose how anime titles are displayed.</div>
                  </div>
                  <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Title language'>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={chosenTitleLang === 'romaji'}
                      class='seg-opt'
                      class:active={chosenTitleLang === 'romaji'}
                      on:click={() => { chosenTitleLang = 'romaji'; kit?.onAction?.(currentSnapshot('titleLang')) }}
                    >Romaji</button>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={chosenTitleLang === 'english'}
                      class='seg-opt'
                      class:active={chosenTitleLang === 'english'}
                      on:click={() => { chosenTitleLang = 'english'; kit?.onAction?.(currentSnapshot('titleLang')) }}
                    >English</button>
                  </div>
                </div>
              {/if}

              <div class='setup-tile'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Preferred audio</div>
                  <div class='setup-row-desc'>Preferred audio track for playback.</div>
                </div>
                <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Preferred audio'>
                  <button
                    type='button'
                    role='radio'
                    aria-checked={chosenAudioLang === 'jpn'}
                    class='seg-opt'
                    class:active={chosenAudioLang === 'jpn'}
                    on:click={() => { chosenAudioLang = 'jpn'; kit?.onAction?.(currentSnapshot('audioLanguage')) }}
                  >Japanese</button>
                  <button
                    type='button'
                    role='radio'
                    aria-checked={chosenAudioLang === 'eng'}
                    class='seg-opt'
                    class:active={chosenAudioLang === 'eng'}
                    on:click={() => { chosenAudioLang = 'eng'; kit?.onAction?.(currentSnapshot('audioLanguage')) }}
                  >English</button>
                </div>
              </div>

              <div class='setup-tile'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Subtitle language</div>
                  <div class='setup-row-desc'>Default subtitle track when available.</div>
                </div>
                <div class='setup-select-wrap'>
                  <SelectMenu
                    variant='control'
                    class='bg-dark w-full'
                    label='Subtitle language'
                    options={SUBTITLE_LANGUAGE_OPTIONS}
                    bind:value={chosenSubLang}
                    on:change={() => kit?.onAction?.(currentSnapshot('subtitleLanguage'))}
                  />
                </div>
              </div>

              <div class='setup-tile' class:setup-tile-span={!showTitleLangRow}>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Preferred resolution</div>
                  <div class='setup-row-desc'>Quality prioritized when finding episodes.</div>
                </div>
                <div class='setup-seg setup-seg-fill' role='radiogroup' aria-label='Preferred resolution'>
                  {#each RESOLUTION_OPTIONS as opt (opt.value)}
                    <button
                      type='button'
                      role='radio'
                      aria-checked={chosenResolution === opt.value}
                      class='seg-opt seg-opt-compact'
                      class:active={chosenResolution === opt.value}
                      on:click={() => { chosenResolution = opt.value; kit?.onAction?.(currentSnapshot('resolution')) }}
                    >{opt.label}</button>
                  {/each}
                </div>
              </div>
            </div>
          {:else if currentStep.id === 'downloads'}
            <div class='setup-stack'>
              {#if showFolderRow}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Download folder</div>
                    {#if chosenFolder}
                      <div class='setup-path'>{chosenFolder}</div>
                    {:else}
                      <div class='setup-row-desc'>
                        Using the temporary folder{#if tempFolderPath}&nbsp;(<span class='setup-path-inline'>{tempFolderPath}</span>){/if}. Your system may clear files here.
                      </div>
                    {/if}
                  </div>
                  <button
                    type='button'
                    class='setup-folder-btn'
                    disabled={pickingFolder}
                    on:click={chooseFolder}
                  >
                    <FolderOpen size='1.45rem' />
                    <span>{chosenFolder ? 'Change…' : 'Choose folder…'}</span>
                  </button>
                </div>
              {/if}

              {#if showAutoGrabRow}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Automatic downloads</div>
                    <div class='setup-row-desc'>Automatically grab new episodes for shows on your Watching list.</div>
                  </div>
                  <div class='setup-seg' role='radiogroup' aria-label='Automatic downloads'>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={!chosenAutoGrab}
                      class='seg-opt'
                      class:active={!chosenAutoGrab}
                      on:click={() => setAutoGrab(false)}
                    >Off</button>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={chosenAutoGrab}
                      class='seg-opt'
                      class:active={chosenAutoGrab}
                      on:click={() => setAutoGrab(true)}
                    >On</button>
                  </div>
                </div>
              {/if}
            </div>
          {:else if currentStep.id === 'extras'}
            <div class='setup-stack'>
              <div class='setup-card-row'>
                <div class='setup-row-text'>
                  <div class='setup-row-title'>Theme</div>
                  <div class='setup-row-desc'>Choose between standard dark and pure-black AMOLED.</div>
                </div>
                <div class='setup-seg' role='radiogroup' aria-label='Theme'>
                  <button
                    type='button'
                    role='radio'
                    aria-checked={chosenTheme === 'default-dark'}
                    class='seg-opt seg-opt-theme'
                    class:active={chosenTheme === 'default-dark'}
                    on:click={() => selectTheme('default-dark')}
                  >
                    <span class='theme-dot theme-dot-dark' aria-hidden='true'></span>
                    <span>Dark</span>
                  </button>
                  <button
                    type='button'
                    role='radio'
                    aria-checked={chosenTheme === 'default-amoled'}
                    class='seg-opt seg-opt-theme'
                    class:active={chosenTheme === 'default-amoled'}
                    on:click={() => selectTheme('default-amoled')}
                  >
                    <span class='theme-dot theme-dot-amoled' aria-hidden='true'></span>
                    <span>AMOLED</span>
                  </button>
                </div>
              </div>

              {#if showStartupRow}
                <div class='setup-card-group'>
                  <div class='setup-card-group-row'>
                    <div class='setup-row-text'>
                      <div class='setup-row-title'>Launch on system startup</div>
                      <div class='setup-row-desc'>Start Shiru when you sign in so your TV and phone can always stream from this PC.</div>
                    </div>
                    <div class='setup-seg' role='radiogroup' aria-label='Launch on system startup'>
                      <button
                        type='button'
                        role='radio'
                        aria-checked={!chosenOpenAtLogin}
                        class='seg-opt'
                        class:active={!chosenOpenAtLogin}
                        on:click={() => setOpenAtLogin(false)}
                      >Off</button>
                      <button
                        type='button'
                        role='radio'
                        aria-checked={chosenOpenAtLogin}
                        class='seg-opt'
                        class:active={chosenOpenAtLogin}
                        on:click={() => setOpenAtLogin(true)}
                      >On</button>
                    </div>
                  </div>

                  {#if chosenOpenAtLogin}
                    <div class='setup-card-group-row setup-subrow'>
                      <div class='setup-row-text'>
                        <div class='setup-row-title'>Start minimized to system tray</div>
                        <div class='setup-row-desc'>Start quietly in the system tray instead of opening the main window.</div>
                      </div>
                      <div class='setup-seg' role='radiogroup' aria-label='Start minimized to system tray'>
                        <button
                          type='button'
                          role='radio'
                          aria-checked={!chosenStartMinimized}
                          class='seg-opt'
                          class:active={!chosenStartMinimized}
                          on:click={() => setStartMinimized(false)}
                        >Off</button>
                        <button
                          type='button'
                          role='radio'
                          aria-checked={chosenStartMinimized}
                          class='seg-opt'
                          class:active={chosenStartMinimized}
                          on:click={() => setStartMinimized(true)}
                        >On</button>
                      </div>
                    </div>
                  {/if}
                </div>
              {/if}

              {#if showClipRecorderRow}
                <div class='setup-card-row'>
                  <div class='setup-row-text'>
                    <div class='setup-row-title'>Record anime clips &amp; GIFs</div>
                    <div class='setup-row-desc'>Save MP4 clips and GIFs from the player. Automatically installs and updates the ~45 MB Clip Maker add-on while enabled.</div>
                  </div>
                  <div class='setup-seg' role='radiogroup' aria-label='Record anime clips and GIFs'>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={!chosenClipRecorder}
                      class='seg-opt'
                      class:active={!chosenClipRecorder}
                      on:click={() => setClipRecorder(false)}
                    >Off</button>
                    <button
                      type='button'
                      role='radio'
                      aria-checked={chosenClipRecorder}
                      class='seg-opt'
                      class:active={chosenClipRecorder}
                      on:click={() => setClipRecorder(true)}
                    >On</button>
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        </div>

        <div class='setup-foot'>
          <button
            type='button'
            class='setup-btn setup-btn-ghost'
            disabled={pickingFolder}
            on:click={() => applyAndClose('skip')}
          >Skip</button>
          <div class='setup-actions'>
            {#if !isFirstStep}
              <button
                type='button'
                class='setup-btn setup-btn-secondary'
                disabled={pickingFolder}
                on:click={prevStep}
              >
                <ChevronLeft size='1.55rem' />
                <span>Back</span>
              </button>
            {/if}
            <button
              type='button'
              class='setup-btn setup-btn-primary'
              disabled={pickingFolder}
              on:click={() => (isLastStep ? applyAndClose('save') : nextStep())}
              use:focusFirst={!isKit}
            >
              {#if isLastStep}
                <span>Save &amp; continue</span>
              {:else}
                <span>Next</span>
                <ChevronRight size='1.55rem' />
              {/if}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .setup-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100001;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2rem;
    --setup-scrim-bg: rgba(10, 12, 16, 0.58);
    --setup-bg: var(--dark-color-light, #202327);
    --setup-rail-bg: var(--dark-color, #17191c);
    --setup-seg-bg: var(--dark-color, #17191c);
    --setup-card-bg: rgba(255, 255, 255, 0.03);
    --setup-card-border: rgba(255, 255, 255, 0.075);
    --setup-dialog-border: rgba(255, 255, 255, 0.11);
    --setup-divider: rgba(255, 255, 255, 0.07);
    --setup-subrow-bg: rgba(0, 0, 0, 0.16);
    --setup-foot-bg: rgba(0, 0, 0, 0.12);
  }
  .setup-layer[data-theme-preview='default-dark'] {
    --dark-color: #17191c;
    --dark-color-light: #202327;
    --setup-scrim-bg: rgba(10, 12, 16, 0.58);
    --setup-bg: #202327;
    --setup-rail-bg: #17191c;
    --setup-seg-bg: #17191c;
    --setup-card-bg: rgba(255, 255, 255, 0.03);
    --setup-card-border: rgba(255, 255, 255, 0.075);
    --setup-dialog-border: rgba(255, 255, 255, 0.11);
    --setup-divider: rgba(255, 255, 255, 0.07);
    --setup-subrow-bg: rgba(0, 0, 0, 0.16);
    --setup-foot-bg: rgba(0, 0, 0, 0.12);
  }
  .setup-layer[data-theme-preview='default-amoled'] {
    --dark-color: #000;
    --dark-color-light: #0c0d0e;
    --setup-scrim-bg: rgba(0, 0, 0, 0.78);
    --setup-bg: #000;
    --setup-rail-bg: #000;
    --setup-seg-bg: #000;
    --setup-card-bg: #090a0c;
    --setup-card-border: rgba(255, 255, 255, 0.1);
    --setup-dialog-border: rgba(255, 255, 255, 0.14);
    --setup-divider: rgba(255, 255, 255, 0.09);
    --setup-subrow-bg: #050607;
    --setup-foot-bg: #000;
  }
  .setup-layer.is-kit {
    position: absolute;
    z-index: 10;
  }
  .setup-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: var(--setup-scrim-bg);
    backdrop-filter: blur(20px) saturate(110%);
    -webkit-backdrop-filter: blur(20px) saturate(110%);
    transition: background-color 0.18s ease;
  }
  :global(:root.tv) .setup-scrim {
    background: rgba(8, 10, 14, 0.9);
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }

  /* Wide two-pane landscape wizard: fixed dimensions so switching steps never shifts the frame. */
  .setup-dialog {
    position: relative;
    width: min(94rem, 100%);
    height: min(50rem, 100%);
    max-height: 100%;
    display: grid;
    grid-template-columns: 28.6rem minmax(0, 1fr);
    overflow: hidden;
    background: var(--setup-bg);
    border: 0.1rem solid var(--setup-dialog-border);
    border-radius: 1.1rem;
    box-shadow: 0 2.4rem 6rem rgba(0, 0, 0, 0.72);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }

  .setup-rail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 2.2rem 1.8rem 1.8rem;
    background: var(--setup-rail-bg);
    border-right: 0.1rem solid var(--setup-divider);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-brand {
    display: flex;
    align-items: center;
    gap: 1.15rem;
    padding: 0 0.25rem;
  }
  .setup-brand-text {
    min-width: 0;
  }
  .setup-icon {
    width: 3.6rem;
    height: 3.6rem;
    flex: none;
  }
  .setup-title {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 800;
    line-height: 1.2;
    white-space: nowrap;
    color: #fff;
  }
  .setup-sub {
    margin: 0.3rem 0 0;
    font-size: 1.22rem;
    line-height: 1.35;
    white-space: nowrap;
    color: #9da0a6;
  }

  .setup-steps {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 2.2rem;
  }
  .setup-step-btn {
    display: flex;
    align-items: center;
    gap: 1.1rem;
    width: 100%;
    padding: 0.95rem 1.05rem;
    border: 0.1rem solid transparent;
    border-radius: 0.7rem;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }
  .setup-step-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.05);
  }
  .setup-step-btn.active {
    background: rgba(255, 255, 255, 0.08);
    border-color: rgba(255, 255, 255, 0.1);
  }
  .setup-step-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .setup-step-badge {
    width: 2.5rem;
    height: 2.5rem;
    border-radius: 999px;
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 1.2rem;
    font-weight: 800;
    background: rgba(255, 255, 255, 0.08);
    color: #a7a8ac;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .setup-step-btn.active .setup-step-badge {
    background: #fff;
    color: #17191c;
  }
  .setup-step-btn.done .setup-step-badge {
    background: rgba(255, 255, 255, 0.16);
    color: #fff;
  }
  .setup-step-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .setup-step-name {
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.2;
    color: #c7c9ce;
  }
  .setup-step-btn.active .setup-step-name,
  .setup-step-btn.done .setup-step-name {
    color: #fff;
  }
  .setup-step-rail-sub {
    margin-top: 0.2rem;
    font-size: 1.15rem;
    line-height: 1.25;
    color: #868990;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .setup-step-btn.active .setup-step-rail-sub {
    color: #a9acb2;
  }

  .setup-rail-foot {
    margin-top: auto;
    padding: 1.6rem 0.25rem 0;
    border-top: 0.1rem solid var(--setup-divider);
  }
  .setup-hint {
    font-size: 1.18rem;
    line-height: 1.4;
    text-wrap: pretty;
    color: #8e9198;
  }

  .setup-main {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  .setup-step-head {
    flex-shrink: 0;
    padding: 2.2rem 2.6rem 1.4rem;
  }
  .setup-step-kicker-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    margin-bottom: 0.65rem;
  }
  .setup-step-kicker {
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #8e9198;
  }
  .setup-progress-track {
    width: 9rem;
    height: 0.35rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.09);
    overflow: hidden;
  }
  .setup-progress-fill {
    height: 100%;
    border-radius: 999px;
    background: #fff;
    transition: width 0.2s ease;
  }
  .setup-step-title {
    margin: 0;
    font-size: 1.85rem;
    font-weight: 800;
    line-height: 1.2;
    color: #fff;
  }
  .setup-step-sub {
    margin: 0.4rem 0 0;
    font-size: 1.26rem;
    line-height: 1.4;
    text-wrap: pretty;
    color: #a7a8ac;
  }

  .setup-step-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.4rem 2.6rem 2rem;
  }

  .setup-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1.2rem;
  }
  .setup-tile {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 1.25rem;
    padding: 1.4rem 1.55rem;
    border-radius: 0.75rem;
    background: var(--setup-card-bg);
    border: 0.1rem solid var(--setup-card-border);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-tile-span {
    grid-column: 1 / -1;
    flex-direction: row;
    align-items: center;
  }
  .setup-tile-span .setup-seg-fill {
    width: auto;
  }
  .setup-tile-span .setup-seg-fill .seg-opt {
    flex: 0 0 auto;
    min-width: 6.2rem;
    padding: 0 1.2rem;
  }

  .setup-stack {
    display: flex;
    flex-direction: column;
    gap: 1.15rem;
  }
  .setup-card-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    padding: 1.5rem 1.7rem;
    border-radius: 0.75rem;
    background: var(--setup-card-bg);
    border: 0.1rem solid var(--setup-card-border);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-card-group {
    border-radius: 0.75rem;
    background: var(--setup-card-bg);
    border: 0.1rem solid var(--setup-card-border);
    overflow: hidden;
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-card-group-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    padding: 1.45rem 1.7rem;
  }
  .setup-subrow {
    background: var(--setup-subrow-bg);
    border-top: 0.1rem solid var(--setup-divider);
  }

  .setup-row-text {
    flex: 1;
    min-width: 0;
  }
  .setup-row-title {
    font-size: 1.42rem;
    font-weight: 700;
    line-height: 1.25;
    color: #fff;
  }
  .setup-row-desc {
    margin-top: 0.35rem;
    font-size: 1.22rem;
    line-height: 1.42;
    text-wrap: pretty;
    color: #a7a8ac;
  }
  .setup-path {
    margin-top: 0.45rem;
    font-size: 1.24rem;
    font-weight: 600;
    line-height: 1.35;
    color: #d5d6da;
    word-break: break-all;
  }
  .setup-path-inline {
    color: #d5d6da;
    word-break: break-all;
  }

  .setup-folder-btn {
    flex: none;
    height: max(3.4rem, var(--button-height, 3.4rem));
    padding: 0 1.25rem;
    display: inline-flex;
    align-items: center;
    gap: 0.65rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.55rem;
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
    font-size: 1.25rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .setup-folder-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.13);
    border-color: rgba(255, 255, 255, 0.22);
  }

  /* Plain-fill segmented toggle (matches Sub/Dub switch per R6) */
  .setup-seg {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: 0.25rem;
    gap: 0.25rem;
    border-radius: 0.55rem;
    background: var(--setup-seg-bg);
    border: 0.1rem solid rgba(255, 255, 255, 0.09);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-seg-fill {
    display: flex;
    width: 100%;
  }
  .setup-seg-fill .seg-opt {
    flex: 1 1 0;
    min-width: 0;
  }
  .seg-opt {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 4.8rem;
    height: 3rem;
    padding: 0 1rem;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: #a7a8ac;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .seg-opt-compact {
    min-width: 5.4rem;
    padding: 0 0.75rem;
  }
  .seg-opt-theme {
    gap: 0.55rem;
  }
  .theme-dot {
    width: 1rem;
    height: 1rem;
    border-radius: 999px;
    flex: none;
    border: 0.1rem solid rgba(255, 255, 255, 0.25);
  }
  .theme-dot-dark {
    background: #24282f;
  }
  .theme-dot-amoled {
    background: #000;
  }

  .setup-select-wrap {
    width: 100%;
  }
  .seg-opt:hover {
    color: #fff;
  }
  .seg-opt.active {
    background: rgba(255, 255, 255, 0.16);
    color: #fff;
  }

  .setup-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
    gap: 1.2rem;
    padding: 1.4rem 2.6rem 1.8rem;
    border-top: 0.1rem solid var(--setup-divider);
    background: var(--setup-foot-bg);
    transition: background-color 0.18s ease, border-color 0.18s ease;
  }
  .setup-actions {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }
  .setup-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    height: max(3.6rem, var(--button-height, 3.6rem));
    padding: 0 1.6rem;
    border: 0;
    border-radius: 0.55rem;
    font-size: 1.3rem;
    font-weight: 800;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }
  .setup-btn:disabled,
  .setup-folder-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .setup-btn-ghost {
    background: transparent;
    color: #a7a8ac;
  }
  .setup-btn-ghost:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.07);
    color: #fff;
  }
  .setup-btn-secondary {
    background: rgba(255, 255, 255, 0.07);
    color: #e5e6ea;
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
  }
  .setup-btn-secondary:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.13);
    color: #fff;
  }
  .setup-btn-primary {
    background: #fff;
    color: #17191c;
  }
  .setup-btn-primary:hover:not(:disabled) {
    background: #e6e7ea;
  }

  .setup-step-btn:focus:not(:focus-visible),
  .setup-folder-btn:focus:not(:focus-visible),
  .seg-opt:focus:not(:focus-visible),
  .setup-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  /* Native Android TV focus treatments inside First-Launch Setup wizard (override transform:none and programmatic focus wipeout). */
  :global(:root.tv) .setup-btn,
  :global(:root.tv) .seg-opt,
  :global(:root.tv) .setup-folder-btn {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), opacity 140ms ease, background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .setup-btn-primary {
    background: var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.22)) !important;
    color: #ffffff !important;
    border: 1px solid var(--tv-primary-rest-border, rgba(255, 255, 255, 0.14)) !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .setup-btn-secondary:focus,
  :global(:root.tv) .setup-btn-ghost:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
  }
  :global(:root.tv) .setup-folder-btn:focus,
  :global(:root.tv) .seg-opt:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05)) !important;
  }
  :global(:root.tv) .setup-btn-primary:focus {
    outline: none !important;
    opacity: 1 !important;
    background: #ffffff !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-cta, 1.07)) !important;
  }
  :global(:root.tv) .setup-step-btn:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .setup-step-btn:focus .setup-step-badge {
    background: rgba(14, 16, 21, 0.14) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .setup-step-btn:focus :global(span),
  :global(:root.tv) .setup-step-btn:focus :global(svg) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }

  /* Compact / portrait screens: stack rail into a slim horizontal header + step pills. */
  @media (max-width: 720px) {
    .setup-layer {
      padding: 1.2rem;
    }
    .setup-dialog {
      width: min(56rem, 100%);
      height: auto;
      min-height: 0;
      max-height: 100%;
      display: flex;
      flex-direction: column;
    }
    .setup-rail {
      padding: 1.5rem 1.6rem 1.25rem;
      border-right: 0;
      border-bottom: 0.1rem solid var(--setup-divider);
    }
    .setup-title,
    .setup-sub {
      white-space: normal;
    }
    .setup-steps {
      flex-direction: row;
      margin-top: 1.2rem;
      gap: 0.45rem;
      overflow-x: auto;
    }
    .setup-step-btn {
      flex: 1 1 0;
      padding: 0.65rem 0.85rem;
      gap: 0.7rem;
    }
    .setup-step-rail-sub,
    .setup-rail-foot {
      display: none;
    }
    .setup-step-head {
      padding: 1.5rem 1.8rem 1rem;
    }
    .setup-step-body {
      padding: 0.2rem 1.8rem 1.5rem;
    }
    .setup-grid {
      grid-template-columns: 1fr;
    }
    .setup-tile-span {
      flex-direction: column;
      align-items: stretch;
    }
    .setup-tile-span .setup-seg-fill {
      width: 100%;
    }
    .setup-tile-span .setup-seg-fill .seg-opt {
      flex: 1 1 0;
      min-width: 0;
      padding: 0 0.75rem;
    }
    .setup-card-row,
    .setup-card-group-row {
      flex-direction: column;
      align-items: flex-start;
    }
    .setup-foot {
      padding: 1.2rem 1.8rem 1.4rem;
    }
  }

  /* On a TV the grey lines under the title and the rows, the folder and the closing line are at the TV's reading size
     (review of 4 Dec). Skip and Save & continue too (review of 4 Dec). */
  :global(:root.tv) .setup-sub, :global(:root.tv) .setup-step-sub, :global(:root.tv) .setup-row-desc, :global(:root.tv) .setup-path, :global(:root.tv) .setup-hint,
  :global(:root.tv) .seg-opt, :global(:root.tv) .setup-folder-btn, :global(:root.tv) .setup-btn {
    font-size: 1.35rem;
  }
  :global(:root.tv) .setup-btn {
    white-space: nowrap;
  }
  @media (hover: none) and (pointer: none) {
    .setup-sub, .setup-step-sub, .setup-row-desc, .setup-path, .setup-hint, .seg-opt, .setup-folder-btn, .setup-btn {
      font-size: 1.35rem;
    }
    .setup-btn {
      white-space: nowrap;
    }
  }

  /* On a phone the choices are a finger's height and the grey lines, the folder and its button are at the phone's reading size
     (review of 4 Dec). */
  @media (pointer: coarse) {
    .seg-opt {
      height: var(--button-height, 3rem);
      font-size: 1.3rem;
    }
    .setup-step-sub, .setup-row-desc, .setup-path, .setup-folder-btn, .setup-hint {
      font-size: 1.3rem;
    }
  }
</style>
