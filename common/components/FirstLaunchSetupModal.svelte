<script>
  /**
   * One-time first-launch setup modal: lets new users set common viewing preferences
   * (title language, audio, subtitles, resolution, theme) alongside download folder
   * and automatic downloads before they start.
   */
  import { onDestroy, onMount } from 'svelte'
  import { FolderOpen } from 'lucide-svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { settings } from '@/modules/settings.js'
  import { setStyle } from '@/modules/themes.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { COMMON, ELECTRON, MPV } from '@/modules/bridge.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { temporaryFolder } from '@/modules/downloadFolder.js'
  import { storedSeasonalSettings, updateSeasonalSettings } from '@/modules/seasonal/settings.js'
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
   *   temporaryFolder?: string | null,
   *   showTitleLangRow?: boolean,
   *   showFolderRow?: boolean,
   *   showAutoGrabRow?: boolean,
   *   pickingFolder?: boolean,
   *   onAction?: (detail: { action: string, folder: string, autoGrab: boolean, titleLang: string, audioLanguage: string, subtitleLanguage: string, resolution: string, presetTheme: string }) => void
   * }}
   */
  export let kit = null

  let open = preview || !!kit
  let unregBack = null
  $: if (!kit && open) {
    if (!unregBack) unregBack = registerBackOverlay(() => { if (!escapePopover()) applyAndClose('skip'); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => { unregBack?.(); unregBack = null })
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

  $: isKit = !!kit
  $: if (kit) {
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
  }

  $: showTitleLangRow = kit ? (kit.showTitleLangRow ?? true) : !Helper.isAniAuth()
  $: showFolderRow = kit ? (kit.showFolderRow ?? true) : !SUPPORTS.isAndroid
  $: showAutoGrabRow = kit ? (kit.showAutoGrabRow ?? true) : KEEPS_DOWNLOAD_RECORDS
  $: showStartupRow = kit ? (kit.showStartupRow ?? (kit.showFolderRow ?? true)) : (!SUPPORTS.isAndroid && loginItemSupported)
  $: showClipRecorderRow = kit ? (kit.showClipRecorderRow ?? (kit.showFolderRow ?? true)) : !SUPPORTS.isAndroid
  $: tempFolderPath = kit ? (kit.temporaryFolder ?? null) : $temporaryFolder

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
      onClose?.()
      return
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
    if (action === 'save' && settingsPatch.presetTheme && settingsPatch.presetTheme !== prevTheme) {
      setStyle()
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
      applyAndClose('skip')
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
  <div class='setup-layer' class:is-kit={isKit} use:portal={!isKit}>
    <button type='button' class='setup-scrim' tabindex='-1' aria-label='Skip setup' on:click={() => applyAndClose('skip')}></button>
    <div class='setup-dialog' role='dialog' aria-modal='true' aria-label='Welcome to Shiru'>
      <div class='setup-head'>
        <img class='setup-icon' src='./icon_filled.png' alt='' draggable='false' />
        <div>
          <h2 class='setup-title'>Welcome to Shiru</h2>
          <p class='setup-sub'>Set up your preferences before you start.</p>
        </div>
      </div>

      <div class='setup-rows'>
        {#if showTitleLangRow}
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>Title language</div>
              <div class='setup-row-desc'>Which title each anime is listed under.</div>
            </div>
            <div class='setup-seg' role='radiogroup' aria-label='Title language'>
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

        <div class='setup-row'>
          <div class='setup-row-text'>
            <div class='setup-row-title'>Preferred audio</div>
            <div class='setup-row-desc'>Audio language preferred in results and playback.</div>
          </div>
          <div class='setup-seg' role='radiogroup' aria-label='Preferred audio'>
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

        <div class='setup-row'>
          <div class='setup-row-text'>
            <div class='setup-row-title'>Subtitle language</div>
            <div class='setup-row-desc'>Subtitle track picked automatically when a video has it.</div>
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

        <div class='setup-row'>
          <div class='setup-row-text'>
            <div class='setup-row-title'>Preferred resolution</div>
            <div class='setup-row-desc'>Video quality looked for first when finding episodes.</div>
          </div>
          <div class='setup-seg' role='radiogroup' aria-label='Preferred resolution'>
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

        <div class='setup-row'>
          <div class='setup-row-text'>
            <div class='setup-row-title'>Theme</div>
            <div class='setup-row-desc'>Choose between standard dark and pure-black AMOLED.</div>
          </div>
          <div class='setup-seg' role='radiogroup' aria-label='Theme'>
            <button
              type='button'
              role='radio'
              aria-checked={chosenTheme === 'default-dark'}
              class='seg-opt'
              class:active={chosenTheme === 'default-dark'}
              on:click={() => { chosenTheme = 'default-dark'; kit?.onAction?.(currentSnapshot('presetTheme')) }}
            >Dark</button>
            <button
              type='button'
              role='radio'
              aria-checked={chosenTheme === 'default-amoled'}
              class='seg-opt'
              class:active={chosenTheme === 'default-amoled'}
              on:click={() => { chosenTheme = 'default-amoled'; kit?.onAction?.(currentSnapshot('presetTheme')) }}
            >AMOLED</button>
          </div>
        </div>

        {#if showFolderRow}
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>Download folder</div>
              {#if chosenFolder}
                <div class='setup-path'>{chosenFolder}</div>
              {:else}
                <div class='setup-row-desc'>
                  Using temporary folder{#if tempFolderPath}&nbsp;(<span class='setup-path-inline'>{tempFolderPath}</span>){/if}. Files there can be cleared by your system.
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
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>Automatic downloads</div>
              <div class='setup-row-desc'>Download new episodes of shows on your Watching list automatically as they come out.</div>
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

        {#if showStartupRow}
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>Launch on system startup</div>
              <div class='setup-row-desc'>Automatically start Shiru when you sign in to your PC so your TV and phone can always stream from it.</div>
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
            <div class='setup-row'>
              <div class='setup-row-text'>
                <div class='setup-row-title'>Start minimized to system tray</div>
                <div class='setup-row-desc'>Keep Shiru quietly in the tray on startup instead of opening the main window.</div>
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
        {/if}

        {#if showClipRecorderRow}
          <div class='setup-row'>
            <div class='setup-row-text'>
              <div class='setup-row-title'>Record anime clips &amp; GIFs</div>
              <div class='setup-row-desc'>Save MP4 clips and GIFs straight from the player. Downloads a small Clip Maker add-on (~45 MB) automatically and keeps it updated until turned off.</div>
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

      <div class='setup-foot'>
        <span class='setup-hint'>You can change these anytime in Settings.</span>
        <div class='setup-actions'>
          <button
            type='button'
            class='setup-btn setup-btn-ghost'
            disabled={pickingFolder}
            on:click={() => applyAndClose('skip')}
          >Skip</button>
          <button
            type='button'
            class='setup-btn setup-btn-primary'
            disabled={pickingFolder}
            on:click={() => applyAndClose('save')}
            use:focusFirst={!isKit}
          >Save &amp; continue</button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .setup-layer {
    position: fixed;
    inset: 0;
    z-index: 100001;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .setup-layer.is-kit {
    position: absolute;
    z-index: 10;
  }
  .setup-scrim {
    position: absolute;
    inset: 0;
    border: 0;
    padding: 0;
    background: rgba(0, 0, 0, 0.66);
  }
  /* The window is a column: its head and its buttons always stay in view and only the choices between them scroll, so on a
     short screen (a phone, a phone held sideways, a TV) Skip and Save & continue are never cut by its bottom edge (review of 4 Dec). */
  .setup-dialog {
    position: relative;
    width: min(56rem, calc(100vw - 3.6rem));
    max-height: calc(100vh - 5rem);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    border-radius: 0.9rem;
    box-shadow: 0 1.6rem 4.4rem rgba(0, 0, 0, 0.65);
  }

  .setup-head {
    display: flex;
    align-items: center;
    gap: 1.4rem;
    flex-shrink: 0;
    padding: 2rem 2.2rem 1.8rem;
    background: var(--dark-color, #17191c);
    border-bottom: 0.1rem solid rgba(255, 255, 255, 0.07);
  }
  .setup-icon {
    width: 3.6rem;
    height: 3.6rem;
    flex: none;
  }
  .setup-title {
    margin: 0;
    font-size: 1.9rem;
    font-weight: 800;
    line-height: 1.2;
    color: #fff;
  }
  .setup-sub {
    margin: 0.35rem 0 0;
    font-size: 1.3rem;
    line-height: 1.35;
    color: #a7a8ac;
  }

  .setup-rows {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .setup-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    padding: 1.35rem 2.2rem;
  }
  .setup-row + .setup-row {
    border-top: 0.1rem solid rgba(255, 255, 255, 0.07);
  }
  .setup-row-text {
    flex: 1;
    min-width: 0;
  }
  .setup-row-title {
    font-size: 1.45rem;
    font-weight: 700;
    line-height: 1.25;
    color: #fff;
  }
  .setup-row-desc {
    margin-top: 0.4rem;
    font-size: 1.25rem;
    line-height: 1.45;
    color: #a7a8ac;
  }
  .setup-path {
    margin-top: 0.45rem;
    font-size: 1.25rem;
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
    padding: 0 1.2rem;
    display: inline-flex;
    align-items: center;
    gap: 0.65rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.12);
    border-radius: 0.5rem;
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
    background: var(--dark-color, #17191c);
    border: 0.1rem solid rgba(255, 255, 255, 0.09);
  }
  .seg-opt {
    min-width: 4.8rem;
    height: 2.9rem;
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
    min-width: 4.2rem;
    padding: 0 0.8rem;
  }
  .setup-select-wrap {
    flex: none;
    width: 17rem;
    max-width: 100%;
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
    flex-wrap: wrap;
    flex-shrink: 0;
    gap: 1.2rem;
    padding: 1.4rem 2.2rem 1.8rem;
    border-top: 0.1rem solid rgba(255, 255, 255, 0.07);
  }
  .setup-hint {
    font-size: 1.2rem;
    color: #a7a8ac;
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
    height: max(3.6rem, var(--button-height, 3.6rem));
    padding: 0 1.6rem;
    border: 0;
    border-radius: 0.5rem;
    font-size: 1.3rem;
    font-weight: 800;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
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
  .setup-btn-primary {
    background: #fff;
    color: #17191c;
  }
  .setup-btn-primary:hover:not(:disabled) {
    background: #e6e7ea;
  }

  .setup-folder-btn:focus:not(:focus-visible),
  .seg-opt:focus:not(:focus-visible),
  .setup-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }

  @media (max-width: 560px) {
    .setup-row {
      flex-direction: column;
      align-items: flex-start;
    }
    .setup-foot {
      justify-content: flex-end;
    }
  }

  /* On a TV the grey lines under the title and the rows, the folder and the closing line are at the TV's reading size
     (review of 4 Dec). Skip and Save & continue too (review of 4 Dec). */
  :global(:root.tv) .setup-sub, :global(:root.tv) .setup-row-desc, :global(:root.tv) .setup-path, :global(:root.tv) .setup-hint,
  :global(:root.tv) .seg-opt, :global(:root.tv) .setup-folder-btn, :global(:root.tv) .setup-btn {
    font-size: 1.35rem;
  }
  :global(:root.tv) .setup-btn {
    white-space: nowrap;
  }
  @media (hover: none) and (pointer: none) {
    .setup-sub, .setup-row-desc, .setup-path, .setup-hint, .seg-opt, .setup-folder-btn, .setup-btn {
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
      height: var(--button-height, 2.9rem);
      font-size: 1.3rem;
    }
    .setup-row-desc, .setup-path, .setup-folder-btn, .setup-hint {
      font-size: 1.3rem;
    }
  }
</style>
