<script>
  import { decodeSubtitleBytes } from '@/modules/player/subtitleEncoding.js'
  import { onMount, tick } from 'svelte'
  import {
    X, Cast, RefreshCw, Send, Upload, KeyRound, FileJson, Type, Keyboard,
    ChevronUp, ChevronDown, ChevronLeft, ChevronRight,
    Undo2, House, Menu,
    Rewind, FastForward, Play, Pause, SkipBack, SkipForward, Square,
    Minus, Plus, VolumeX, Captions, AudioLines
  } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { subRx, bytesToBase64 } from '@/modules/util.js'
  import { page, registerBackOverlay } from '@/modules/navigation.js'
  import { escapePopover } from '@/modules/lib/popover.js'
  import { nowPlaying } from '@/components/MediaHandler.svelte'
  import { refreshRemoteDevices, remoteHandoffState } from '@/modules/remoteServer/client.js'
  import { remoteHostStatus } from '@/modules/remoteServer/hostBridge.js'
  import {
    tvRemoteOpen, tvCastBrowseMode, tvCastTargetId, onlineTvDevices,
    castToTv, handoffPlaybackToDevice, localPlaybackSnapshot
  } from '@/modules/remoteServer/tvCast.js'
  import { subtitleSaveEpisodeId } from '@/modules/remoteServer/handoffCard.js'
  import OnlineSubtitleSearch from '@/components/OnlineSubtitleSearch.svelte'
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { cutText } from '@/modules/lib/cutText.js'

  let busy = false
  let refreshing = false
  let activeTab = 'remote'
  let shellEl = null
  let previousFocus = null
  let wasOpen = false

  // Send-to-TV state
  let subFileInput = null
  let backupFileInput = null
  let fontFileInput = null
  let subDropOver = false
  let sendingDrop = false
  let pasteTextDraft = ''
  let extUrlDraft = ''
  let saveSubSidecar = true

  $: targetList = $onlineTvDevices || []
  $: connected = targetList.length > 0
  $: selectedId = targetList.some((d) => d.deviceId === $tvCastTargetId) ? $tvCastTargetId : (targetList[0]?.deviceId || '')
  $: selectedTv = targetList.find((d) => d.deviceId === selectedId) || null
  $: seekSec = Number($settings?.playerSeek) || 5
  $: hasLocalSubKeys = Boolean(($settings?.jimakuApiKey || '').trim() || ($settings?.subdlApiKey || '').trim())
  $: activeRemoteEpisodeId = $localPlaybackSnapshot?.remoteEpisodeId || ''

  // What "Send to TV" hands over: the local player first, else the last thing opened.
  $: snapMedia = $localPlaybackSnapshot?.media?.id ? $localPlaybackSnapshot.media : null
  $: sendMedia = snapMedia || ($nowPlaying?.media?.id ? $nowPlaying.media : null)
  $: sendEp = snapMedia ? ($localPlaybackSnapshot?.episode ?? null) : ($nowPlaying?.episode ?? null)
  $: sendTitle = sendMedia ? (sendMedia.title?.userPreferred || sendMedia.title?.romaji || 'Current episode') : ''

  // Detect what the connected TV is currently playing so Online Subtitles search pre-fills automatically.
  $: liveHandoff = (() => {
    const candidates = [$remoteHandoffState, $remoteHostStatus?.handoff].filter((h) => h && (h.mediaId || h.title))
    if (!candidates.length) return null
    const exactTv = candidates.find((h) => selectedId && h.deviceId === selectedId)
    // Only a TV's: what a PC or phone plays is not "Playing on TV".
    return exactTv || candidates.find((h) => h.deviceKind === 'tv') || null
  })()
  $: tvSubTitle = liveHandoff?.title || (sendMedia ? (sendMedia.title?.romaji || sendMedia.title?.english || sendMedia.title?.userPreferred || '') : '')
  $: tvSubEpisode = liveHandoff?.episode != null ? liveHandoff.episode : sendEp
  $: tvSubAnilistId = liveHandoff?.mediaId || sendMedia?.id || null
  $: tvSubRemoteEpisodeId = subtitleSaveEpisodeId(liveHandoff, selectedId, activeRemoteEpisodeId)

  $: if ($tvRemoteOpen && !wasOpen) {
    wasOpen = true
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    refreshRemoteDevices().catch(() => {})
    tick().then(() => {
      const target = shellEl?.querySelector('.rm-ok:not([disabled])') || shellEl?.querySelector('button:not([disabled])')
      target?.focus?.({ preventScroll: true })
    })
  } else if (!$tvRemoteOpen && wasOpen) {
    wasOpen = false
    if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true })
    previousFocus = null
  }

  function close () {
    tvRemoteOpen.set(false)
  }

  onMount(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && $tvRemoteOpen) {
        if (escapePopover()) {
          e.preventDefault()
          e.stopImmediatePropagation()
          return
        }
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    const unregBack = registerBackOverlay(() => {
      if (!$tvRemoteOpen) return false
      if (escapePopover()) return true
      close()
      return true
    })
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      unregBack()
    }
  })

  function selectTarget (id) {
    tvCastTargetId.set(id)
  }

  // Never gated on `busy`: a held or repeated D-pad / seek / volume press must reach the TV every time.
  function send (command, payload = {}) {
    if (!connected) return
    return castToTv(command, payload, selectedId)
  }
  const dpad = (key) => send('dpad', { key })

  async function refresh () {
    if (refreshing) return
    refreshing = true
    try { await refreshRemoteDevices() } catch {} finally { refreshing = false }
  }

  function openBrowseAndCast () {
    if (!connected) return
    tvCastBrowseMode.set(true)
    close()
    if (page.value !== page.SEARCH) page.navigateTo(page.SEARCH)
  }

  async function sendCurrentEpisode () {
    if (busy || !connected || !sendMedia) return
    busy = true
    try {
      if (snapMedia) {
        await handoffPlaybackToDevice(selectedId)
      } else {
        await castToTv('playEpisode', { anilistId: sendMedia.id, episode: sendEp, title: sendTitle }, selectedId)
      }
    } finally {
      busy = false
    }
  }

  /** Only that the TV got it is known: with nothing playing there, it keeps the subtitle for the next episode. */
  function subtitleSentNote (res, wasSaveAsked) {
    const saved = res.savedSidecar ? ' It was also saved next to the episode on your PC.' : wasSaveAsked ? ' It could not be saved next to the episode on your PC.' : ''
    return `It shows with what is playing there, or with the next episode.${saved}`
  }

  async function pushSubtitleFile (file) {
    if (!file || !connected || sendingDrop) return
    if (!subRx.test(file.name)) {
      toast.error('Unsupported subtitle file', { description: 'Choose an .ass, .ssa, .srt, .vtt, .sub, or .txt file.' })
      return
    }
    if (file.size > 6 * 1024 * 1024) {
      toast.error('Subtitle file is too large', { description: 'Maximum size is 6 MB.' })
      return
    }
    sendingDrop = true
    try {
      const content = decodeSubtitleBytes(await file.arrayBuffer())
      if (!content?.trim()) {
        toast.error('Subtitle file is empty')
        return
      }
      const isSaveAsked = Boolean(saveSubSidecar && tvSubRemoteEpisodeId)
      const res = await castToTv('addSubtitle', {
        name: file.name,
        content,
        ...(isSaveAsked ? { saveSidecar: true, remoteEpisodeId: tvSubRemoteEpisodeId } : {})
      }, selectedId)
      if (res?.ok) {
        toast.success(`Sent "${file.name}" to ${selectedTv?.deviceName || 'TV'}`, {
          description: subtitleSentNote(res, isSaveAsked)
        })
      }
    } finally {
      sendingDrop = false
    }
  }

  async function pushOnlineSubtitleToTv ({ content, filename, asSecondary = false }) {
    if (!content || !connected) return false
    const subName = filename || 'Online.srt'
    const isSaveAsked = Boolean(saveSubSidecar && tvSubRemoteEpisodeId)
    const res = await castToTv('addSubtitle', {
      name: subName,
      content,
      ...(asSecondary ? { asSecondary: true } : {}),
      ...(isSaveAsked ? { saveSidecar: true, remoteEpisodeId: tvSubRemoteEpisodeId } : {})
    }, selectedId)
    if (res?.ok) {
      const label = asSecondary ? 'Dual subtitle' : 'Subtitle'
      toast.success(`${label} sent to ${selectedTv?.deviceName || 'TV'}`, {
        description: `${subName}. ${subtitleSentNote(res, isSaveAsked)}`
      })
    }
    return Boolean(res?.ok)
  }

  async function handleSubFileChange (e) {
    const file = e?.currentTarget?.files?.[0]
    if (e?.currentTarget) e.currentTarget.value = ''
    if (file) await pushSubtitleFile(file)
  }

  function handleSubDrop (e) {
    e.preventDefault()
    subDropOver = false
    const file = e?.dataTransfer?.files?.[0]
    if (file) pushSubtitleFile(file)
  }

  async function sendPasteText (submit = false) {
    if (!connected || sendingDrop) return
    const text = pasteTextDraft
    if (!text) {
      toast.info('Type or paste some text first')
      return
    }
    sendingDrop = true
    try {
      const res = await castToTv('pasteText', { text, submit }, selectedId)
      if (res?.ok) {
        toast.success(`Sent text to ${selectedTv?.deviceName || 'TV'}`)
        pasteTextDraft = ''
      }
    } finally {
      sendingDrop = false
    }
  }

  async function pushLocalSubtitleKeys () {
    if (!connected || sendingDrop || !hasLocalSubKeys) return
    sendingDrop = true
    try {
      const payload = {}
      if (($settings?.jimakuApiKey || '').trim()) payload.jimakuApiKey = $settings.jimakuApiKey.trim()
      if (($settings?.subdlApiKey || '').trim()) payload.subdlApiKey = $settings.subdlApiKey.trim()
      const res = await castToTv('importConfig', payload, selectedId)
      if (res?.ok) {
        toast.success(`Subtitle API keys sent to ${selectedTv?.deviceName || 'TV'}`)
      }
    } finally {
      sendingDrop = false
    }
  }

  async function sendExtensionSource () {
    if (!connected || sendingDrop) return
    const src = extUrlDraft.trim()
    if (!src) return
    sendingDrop = true
    try {
      const res = await castToTv('importConfig', { extensionSource: src }, selectedId)
      if (res?.ok) {
        extUrlDraft = ''
        toast.success(`Extension source sent to ${selectedTv?.deviceName || 'TV'}`)
      }
    } finally {
      sendingDrop = false
    }
  }

  async function handleBackupFileChange (e) {
    const file = e?.currentTarget?.files?.[0]
    if (e?.currentTarget) e.currentTarget.value = ''
    if (!file || !connected || sendingDrop) return
    sendingDrop = true
    try {
      const parsed = JSON.parse(await file.text())
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        toast.error('Choose a valid Shiro settings .json backup file')
        return
      }
      const res = await castToTv('importConfig', { settingsBackup: parsed }, selectedId)
      if (res?.ok) {
        toast.success(`Settings backup sent to ${selectedTv?.deviceName || 'TV'}`)
      }
    } catch {
      toast.error('Choose a valid Shiro settings .json backup file')
    } finally {
      sendingDrop = false
    }
  }

  async function handleFontFileChange (e) {
    const file = e?.currentTarget?.files?.[0]
    if (e?.currentTarget) e.currentTarget.value = ''
    if (!file || !connected || sendingDrop) return
    if (!/\.(ttf|otf|ttc)$/i.test(file.name)) {
      toast.error('Choose a .ttf, .otf, or .ttc font file')
      return
    }
    if (file.size > 6 * 1024 * 1024) {
      toast.error('Font file is larger than 6 MB')
      return
    }
    sendingDrop = true
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const fontBase64 = bytesToBase64(bytes)
      const res = await castToTv('importConfig', { fontName: file.name, fontBase64 }, selectedId)
      if (res?.ok) {
        toast.success(`Font "${file.name}" sent to ${selectedTv?.deviceName || 'TV'}`)
      }
    } finally {
      sendingDrop = false
    }
  }
</script>

{#if $tvRemoteOpen}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
  <div
    class='rm-scrim'
    in:scrimFade|global={{ duration: 190 }}
    out:scrimFade|global={{ duration: 150 }}
    on:click|self={close}
  >
    <div
      class='rm-shell'
      class:is-offline={!connected}
      class:is-wide-tab={activeTab === 'subtitles'}
      role='dialog'
      aria-modal='true'
      aria-label='TV Remote'
      bind:this={shellEl}
      in:modalPop|global={{ duration: 220, sheetOnPhone: true }}
      out:modalPop|global={{ duration: 170, sheetOnPhone: true, out: true }}
    >
      <!-- Header strip -->
      <header class='rm-head'>
        <div class='rm-tv' aria-live='polite'>
          <span class='rm-led' data-state={connected ? 'on' : 'off'} aria-hidden='true' />
          <span class='rm-tv-name' use:cutText>{selectedTv?.deviceName || 'No TV connected'}</span>
        </div>
        {#if activeTab === 'subtitles'}
          <button
            type='button'
            class='ui-btn ui-btn-quiet rm-head-upload'
            aria-label='Choose local subtitle file'
            disabled={!connected || sendingDrop}
            on:click={() => subFileInput?.click()}
          >
            <Upload size='15' strokeWidth='2.2' />
            <span>Local file</span>
          </button>
        {/if}
        <button type='button' class='ui-btn ui-btn-quiet rm-cast-pill' title='Browse & Cast' disabled={!connected} on:click={openBrowseAndCast}>
          <Cast size='16' strokeWidth='2.2' />
          <span>Browse & Cast</span>
        </button>
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon rm-close' aria-label='Close' title='Close' on:click={close}>
          <X size='20' strokeWidth='2.3' />
        </button>
      </header>

      {#if targetList.length > 1}
        <div class='rm-targets' role='radiogroup' aria-label='TV'>
          {#each targetList as dev (dev.deviceId)}
            <button
              type='button'
              role='radio'
              aria-checked={dev.deviceId === selectedId}
              class='ui-tab rm-target'
              class:active={dev.deviceId === selectedId}
              on:click={() => selectTarget(dev.deviceId)}
            >{dev.deviceName}</button>
          {/each}
        </div>
      {/if}

      <div class='ui-seg rm-mode-tabs' role='tablist' aria-label='TV Remote mode'>
        <button
          type='button'
          role='tab'
          class='ui-seg-btn rm-mode-btn'
          class:active={activeTab === 'remote'}
          aria-selected={activeTab === 'remote'}
          on:click={() => { activeTab = 'remote' }}
        >Remote</button>
        <button
          type='button'
          role='tab'
          class='ui-seg-btn rm-mode-btn'
          class:active={activeTab === 'subtitles'}
          aria-selected={activeTab === 'subtitles'}
          on:click={() => { activeTab = 'subtitles' }}
        >Subtitles</button>
        <button
          type='button'
          role='tab'
          class='ui-seg-btn rm-mode-btn'
          class:active={activeTab === 'send'}
          aria-selected={activeTab === 'send'}
          on:click={() => { activeTab = 'send' }}
        >Send</button>
      </div>

      <!-- Context / now playing strip -->
      {#if !connected}
        <div class='rm-context rm-empty'>
          <div class='rm-empty-copy'>
            <div class='rm-empty-hint'>Open Shiro on your TV, then refresh.</div>
          </div>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon rm-refresh' title='Refresh' aria-label='Refresh' disabled={refreshing} on:click={refresh}>
            <RefreshCw size='16' strokeWidth='2.2' />
          </button>
        </div>
      {:else if activeTab === 'remote' && sendMedia}
        <button type='button' class='ui-btn ui-btn-quiet rm-context rm-send' disabled={busy} on:click={sendCurrentEpisode}>
          <Send size='16' strokeWidth='2.2' />
          <span class='rm-send-label' use:cutText>Send to TV: {sendTitle}{#if sendEp != null} · Ep {sendEp}{/if}</span>
        </button>
      {/if}

      {#if activeTab === 'remote'}
      <div class='rm-body'>
        <!-- D-pad + OK -->
        <div class='rm-dpad' role='group' aria-label='Direction pad'>
          <button type='button' class='rm-dir is-up' title='Up' aria-label='Up' disabled={!connected} on:click={() => dpad('up')}><ChevronUp size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-dir is-right' title='Right' aria-label='Right' disabled={!connected} on:click={() => dpad('right')}><ChevronRight size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-dir is-down' title='Down' aria-label='Down' disabled={!connected} on:click={() => dpad('down')}><ChevronDown size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-dir is-left' title='Left' aria-label='Left' disabled={!connected} on:click={() => dpad('left')}><ChevronLeft size='26' strokeWidth='2.4' /></button>
          <button type='button' class='rm-ok' title='OK' aria-label='OK' disabled={!connected} on:click={() => dpad('ok')}>OK</button>
        </div>

        <div class='rm-controls-col'>
          <!-- System navigation -->
          <div class='rm-grid3' role='group' aria-label='Navigation'>
            <button type='button' class='rm-key' title='Back' aria-label='Back' disabled={!connected} on:click={() => dpad('back')}><Undo2 size='21' strokeWidth='2.2' /></button>
            <button type='button' class='rm-key' title='Home' aria-label='Home' disabled={!connected} on:click={() => dpad('home')}><House size='21' strokeWidth='2.2' /></button>
            <button type='button' class='rm-key' title='Menu' aria-label='Menu' disabled={!connected} on:click={() => dpad('menu')}><Menu size='21' strokeWidth='2.2' /></button>
          </div>

          <!-- Media transport -->
          <div class='rm-transport' role='group' aria-label='Playback'>
            <div class='rm-grid3'>
              <button type='button' class='rm-key' title='Rewind {seekSec}s' aria-label='Rewind {seekSec}s' disabled={!connected} on:click={() => send('seekRelative', { delta: -seekSec })}><Rewind size='21' fill='currentColor' /></button>
              <button type='button' class='rm-key rm-play' title='Play / Pause' aria-label='Play / Pause' disabled={!connected} on:click={() => send('toggle')}>
                <span class='rm-pp' aria-hidden='true'><Play size='22' fill='currentColor' /><Pause size='22' fill='currentColor' /></span>
              </button>
              <button type='button' class='rm-key' title='Forward {seekSec}s' aria-label='Forward {seekSec}s' disabled={!connected} on:click={() => send('seekRelative', { delta: seekSec })}><FastForward size='21' fill='currentColor' /></button>
            </div>
            <div class='rm-grid3'>
              <button type='button' class='ui-btn ui-btn-quiet rm-chip' title='Previous Episode' aria-label='Previous Episode' disabled={!connected} on:click={() => send('prev')}><SkipBack size='17' fill='currentColor' /></button>
              <button type='button' class='ui-btn ui-btn-quiet rm-chip' title='Stop Playback' aria-label='Stop Playback' disabled={!connected} on:click={() => send('stop')}><Square size='14' fill='currentColor' /></button>
              <button type='button' class='ui-btn ui-btn-quiet rm-chip' title='Next Episode' aria-label='Next Episode' disabled={!connected} on:click={() => send('next')}><SkipForward size='17' fill='currentColor' /></button>
            </div>
          </div>

          <!-- Hardware row: track keys flank the volume rocker -->
          <div class='rm-hw' role='group' aria-label='Volume and tracks'>
            <div class='rm-hw-slot'>
              <button type='button' class='rm-key' title='Subtitles' aria-label='Subtitles' disabled={!connected} on:click={() => send('subtitles')}><Captions size='21' strokeWidth='2.2' /></button>
              <span class='rm-cap' aria-hidden='true'>Subtitles</span>
            </div>
            <div class='rm-hw-slot'>
              <div class='rm-rocker'>
                <button type='button' title='Volume Down' aria-label='Volume Down' disabled={!connected} on:click={() => send('volume', { delta: -10 })}><Minus size='20' strokeWidth='2.6' /></button>
                <button type='button' class='rm-mute' title='Mute / Unmute' aria-label='Mute / Unmute' disabled={!connected} on:click={() => send('mute')}><VolumeX size='18' strokeWidth='2.2' /></button>
                <button type='button' title='Volume Up' aria-label='Volume Up' disabled={!connected} on:click={() => send('volume', { delta: 10 })}><Plus size='20' strokeWidth='2.6' /></button>
              </div>
              <span class='rm-cap' aria-hidden='true'>Volume</span>
            </div>
            <div class='rm-hw-slot'>
              <button type='button' class='rm-key' title='Audio Track' aria-label='Audio Track' disabled={!connected} on:click={() => send('audioTrack')}><AudioLines size='21' strokeWidth='2.2' /></button>
              <span class='rm-cap' aria-hidden='true'>Audio</span>
            </div>
          </div>
        </div>
      </div>
      {:else if activeTab === 'subtitles'}
      <div class='rm-sub-panel'>
        <input type='file' accept='.ass,.ssa,.srt,.vtt,.sub,.txt' class='d-none' bind:this={subFileInput} on:change={handleSubFileChange} />

        {#if (connected && liveHandoff?.title) || tvSubRemoteEpisodeId}
          <div class='rm-sub-context' class:is-now-playing-only={!tvSubRemoteEpisodeId}>
            {#if connected && liveHandoff?.title}
              <div class='rm-now-playing'>
                <span class='rm-led' data-state='on' aria-hidden='true' />
                <span class='rm-now-playing-text' use:cutText>
                  Playing on TV: {liveHandoff.title}{liveHandoff.episode != null ? ` · Ep ${liveHandoff.episode}` : ''}
                </span>
              </div>
            {/if}
            {#if tvSubRemoteEpisodeId}
              <label class='rm-check-row rm-sidecar-toggle'>
                <input type='checkbox' bind:checked={saveSubSidecar} disabled={!connected} />
                <span>Save on PC</span>
              </label>
            {/if}
          </div>
        {/if}

        <div class='rm-sub-body'>
          <OnlineSubtitleSearch
            mode='remote'
            targetLabel={selectedTv?.deviceName || 'TV'}
            initialTitle={tvSubTitle}
            initialEpisode={tvSubEpisode}
            initialAnilistId={tvSubAnilistId}
            disabled={!connected}
            showOfflineNotice={false}
            autoSearch={Boolean(tvSubTitle || tvSubAnilistId)}
            onApply={pushOnlineSubtitleToTv}
          />
        </div>

        <!-- Compact local subtitle file drop / picker strip -->
        <div
          class='rm-sub-footer'
          class:is-over={subDropOver}
          class:is-disabled={!connected}
          role='region'
          aria-label='Upload local subtitle file'
          on:dragenter|preventDefault={() => { subDropOver = true }}
          on:dragover|preventDefault={() => { subDropOver = true }}
          on:dragleave={() => { subDropOver = false }}
          on:drop={handleSubDrop}
        >
          <div class='rm-sub-footer-copy'>
            <Upload size='15' strokeWidth='2.1' />
            <div class='rm-sub-footer-text'>
              <span class='rm-sub-footer-title'>Local subtitle file</span>
              <span class='rm-sub-footer-hint'>{SUPPORTS.isAndroid || $phoneLayout ? 'Choose .ass, .srt, or .vtt' : 'Drop or choose .ass, .srt, or .vtt'}</span>
            </div>
          </div>
          <button
            type='button'
            class='ui-btn ui-btn-quiet ui-btn-sm rm-sub-upload-btn'
            disabled={!connected || sendingDrop}
            on:click={() => subFileInput?.click()}
          >
            <span>{sendingDrop ? 'Sending...' : 'Choose file'}</span>
          </button>
        </div>
      </div>
      {:else}
      <div class='rm-send-panel' class:is-disabled={!connected}>
        <input type='file' accept='.json,application/json' class='d-none' bind:this={backupFileInput} on:change={handleBackupFileChange} />
        <input type='file' accept='.ttf,.otf,.ttc' class='d-none' bind:this={fontFileInput} on:change={handleFontFileChange} />

        <!-- Type or paste text on TV -->
        <div class='rm-card'>
          <div class='rm-card-head'>
            <Keyboard size='16' strokeWidth='2.2' />
            <span>Type or paste on TV</span>
          </div>
          <input
            type='text'
            class='ui-input rm-text-input'
            placeholder='Search term, address, lobby code, or access key'
            disabled={!connected || sendingDrop}
            bind:value={pasteTextDraft}
            on:keydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); sendPasteText(true) } }}
          />
          <div class='rm-btn-pair'>
            <button type='button' class='ui-btn ui-btn-ghost' disabled={!connected || sendingDrop || !pasteTextDraft} on:click={() => sendPasteText(false)}>
              <span>Paste</span>
            </button>
            <button type='button' class='ui-btn ui-btn-quiet' disabled={!connected || sendingDrop || !pasteTextDraft} on:click={() => sendPasteText(true)}>
              <span>Paste &amp; Enter</span>
            </button>
          </div>
        </div>

        <!-- Keys, extension URL, settings backup & Android TV font -->
        <div class='rm-card'>
          <div class='rm-card-head'>
            <KeyRound size='16' strokeWidth='2.2' />
            <span>Keys, extensions &amp; files</span>
          </div>
          {#if hasLocalSubKeys}
            <button type='button' class='ui-btn ui-btn-quiet rm-full-btn' disabled={!connected || sendingDrop} on:click={pushLocalSubtitleKeys}>
              <KeyRound size='15' strokeWidth='2.2' />
              <span>Sync Subtitle API Keys to TV</span>
            </button>
          {/if}
          <div class='rm-inline-row'>
            <input
              type='text'
              class='ui-input rm-text-input'
              placeholder='Extension source address'
              disabled={!connected || sendingDrop}
              bind:value={extUrlDraft}
              on:keydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); sendExtensionSource() } }}
            />
            <button type='button' class='ui-btn ui-btn-quiet rm-inline-btn' disabled={!connected || sendingDrop || !extUrlDraft.trim()} on:click={sendExtensionSource}>
              <span>Add</span>
            </button>
          </div>
          <div class='rm-btn-pair'>
            <button type='button' class='ui-btn ui-btn-quiet' disabled={!connected || sendingDrop} on:click={() => backupFileInput?.click()}>
              <FileJson size='15' strokeWidth='2.1' />
              <span>Settings .json</span>
            </button>
            <button type='button' class='ui-btn ui-btn-quiet' disabled={!connected || sendingDrop} on:click={() => fontFileInput?.click()}>
              <Type size='15' strokeWidth='2.1' />
              <span>TV Font</span>
            </button>
          </div>
        </div>
      </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* ---------- Tokens (follow the theme: Dark, AMOLED, phone surfaces) ---------- */
  .rm-scrim {
    --rm-bg: var(--phone-bg, var(--surface-canvas));
    --rm-shell: var(--surface-card);
    --rm-key: var(--phone-surface-2, var(--surface-control));
    --rm-key-press: var(--surface-hover);
    --rm-well: var(--surface-canvas);
    --rm-edge: var(--hairline-subtle);
    --rm-edge-strong: var(--hairline-control);
    --rm-ink: var(--ink-control);
    --rm-ink-dim: var(--ink-muted);
    --rm-face: var(--ink-strong);
    --rm-face-ink: var(--ink-on-light);
    --rm-face-press: hsla(var(--white-color-hsl), 0.74);
    --rm-led-on: var(--completed-color);
    --rm-led-off: hsla(var(--white-color-hsl), 0.26);
    --rm-lift: inset 0 1px 0 hsla(var(--white-color-hsl), 0.05), 0 2px 4px hsla(var(--black-color-hsl), 0.45);
    --rm-tap: var(--phone-tap, 95ms);

    /* Sizes scale with the screen so a 360x640 phone and a 412x915 phone both fit without scrolling. */
    --rm-dpad: clamp(176px, min(62vw, 30vh), 248px);
    --rm-key-size: clamp(46px, 6.6vh, 58px);
    --rm-play-size: clamp(60px, 8.8vh, 76px);
    --rm-chip-h: clamp(36px, 5vh, 42px);
    --rm-cols: min(100%, 312px);

    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    width: 100%;
    height: 100vh;
    z-index: 12000;
    pointer-events: auto;
    display: flex;
    align-items: stretch;
    justify-content: center;
    background: var(--rm-bg);
  }
  @supports (height: 100dvh) {
    .rm-scrim {
      --rm-dpad: clamp(176px, min(62vw, 30dvh), 248px);
      --rm-key-size: clamp(46px, 6.6dvh, 58px);
      --rm-play-size: clamp(60px, 8.8dvh, 76px);
      --rm-chip-h: clamp(36px, 5dvh, 42px);
      height: 100dvh;
    }
  }

  /* ---------- Shell: full-bleed handset (phone / narrow window) ---------- */
  .rm-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    max-width: 480px;
    height: 100%;
    padding:
      calc(var(--safe-area-top, env(safe-area-inset-top, 0px)) + 10px)
      max(16px, var(--safe-area-right, env(safe-area-inset-right, 0px)))
      calc(max(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)), var(--safe-area-navigation-bottom, 0px)) + 16px)
      max(16px, var(--safe-area-left, env(safe-area-inset-left, 0px)));
    background: var(--rm-bg);
    color: var(--rm-ink);
    overflow-x: hidden;
    overflow-y: auto; /* only scrolls when it cannot fit (short landscape) */
    overscroll-behavior: contain;
    -webkit-user-select: none;
    user-select: none;
  }

  .rm-shell button:not(.ui-btn):not(.ui-tab):not(.ui-seg-btn) {
    appearance: none;
    margin: 0;
    padding: 0;
    border: 0;
    font: inherit;
    color: inherit;
    background: transparent;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }
  .rm-shell button:not(.ui-btn):not(.ui-tab):not(.ui-seg-btn):disabled { cursor: default; }
  :global(:root:not(.tv):not(.gamepad-nav)) .rm-shell button:not(.ui-btn):not(.ui-tab):not(.ui-seg-btn):focus-visible {
    background: var(--surface-hover);
    color: var(--ink-strong);
    outline: none;
    box-shadow: none !important;
  }

  /* ---------- Header ---------- */
  .rm-head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    flex-shrink: 0;
  }
  .rm-tv {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1 1 auto;
    padding-left: 4px;
  }
  .rm-led {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--rm-led-off);
    transition: background-color 0.2s ease;
  }
  .rm-led[data-state='on'] { background: var(--rm-led-on); }
  .rm-tv-name {
    font-size: 15px;
    line-height: 20px;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .is-offline .rm-tv-name { color: var(--rm-ink-dim); font-weight: 500; }

  .rm-cast-pill {
    flex-shrink: 0;
    --ui-btn-height: 36px;
    --ui-btn-px: 12px;
    --ui-btn-gap: 7px;
    --ui-btn-font-size: 13px;
    --ui-btn-font-weight: 600;
  }
  .rm-head-upload {
    display: none;
    flex-shrink: 0;
    --ui-btn-height: 36px;
    --ui-btn-px: 11px;
    --ui-btn-gap: 6px;
    --ui-btn-font-size: 12.5px;
    --ui-btn-font-weight: 600;
  }

  .rm-close {
    flex-shrink: 0;
    --ui-btn-height: 40px;
  }

  /* ---------- TV switcher ---------- */
  .rm-targets {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
    overflow-x: auto;
    scrollbar-width: none;
    margin: -4px -16px 0;
    padding: 0 16px;
  }
  .rm-targets::-webkit-scrollbar { display: none; }
  .rm-target {
    --ui-tab-height: 36px;
    flex-shrink: 0;
    padding: 0 12px;
    font-size: 12.5px;
  }

  /* ---------- Mode switcher (Remote / Subtitles / Send) ---------- */
  .rm-mode-tabs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    width: 100%;
    flex-shrink: 0;
    background: var(--phone-surface-1, var(--surface-card));
  }
  .rm-mode-btn {
    width: 100%;
    justify-content: center;
    --ui-seg-height: 36px;
    min-height: 36px;
    font-size: 13px;
  }

  /* ---------- Send to TV panel ---------- */
  .rm-send-panel {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    overflow-y: auto;
    padding-bottom: 4px;
    -webkit-user-select: text;
    user-select: text;
  }
  .rm-send-panel.is-disabled,
  .rm-card.is-disabled {
    opacity: 0.48;
  }
  .rm-sub-panel {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    overflow: hidden;
    -webkit-user-select: text;
    user-select: text;
  }
  .rm-sub-context {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-shrink: 0;
    min-width: 0;
  }
  .rm-now-playing {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex: 1 1 auto;
    font-size: 12px;
    font-weight: 500;
    color: var(--rm-ink-dim);
  }
  .rm-now-playing-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .rm-sidecar-toggle {
    flex-shrink: 0;
    font-size: 12px;
    color: var(--rm-ink-dim);
  }
  :global(:root.phone:not(.tv)) .rm-sidecar-toggle {
    min-height: 36px;
    padding: 0 4px;
  }
  .rm-sub-body {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    --osub-field-bg: var(--phone-surface-1, var(--surface-card));
  }
  .rm-sub-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--phone-surface-1, var(--surface-card));
    border: 1px solid transparent;
    flex-shrink: 0;
    transition: background-color var(--rm-tap) ease, border-color var(--rm-tap) ease;
  }
  .rm-sub-footer.is-over {
    background: var(--rm-key-press);
    border: 1px dashed var(--hairline-focus);
  }
  .rm-sub-footer.is-disabled {
    opacity: 0.48;
  }
  .rm-sub-footer-copy {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    color: var(--rm-ink-dim);
  }
  .rm-sub-footer-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .rm-sub-footer-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink-strong);
    line-height: 1.25;
  }
  .rm-sub-footer-hint {
    font-size: 11px;
    color: var(--rm-ink-dim);
    line-height: 1.25;
  }
  .rm-sub-upload-btn {
    flex-shrink: 0;
    --ui-btn-height: 32px;
    --ui-btn-px: 11px;
    --ui-btn-font-size: 12px;
  }
  .rm-card {
    background: var(--phone-surface-1, var(--surface-card));
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .rm-dropcard {
    border: 1px dashed var(--rm-edge-strong);
    transition: background-color var(--rm-tap) ease, border-color var(--rm-tap) ease;
  }
  .rm-dropcard.is-over {
    background: var(--rm-key-press);
    border-color: var(--hairline-focus);
  }
  .rm-card-head {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink-strong);
  }
  .rm-card-hint {
    margin: 0;
    font-size: 12px;
    line-height: 1.4;
    color: var(--rm-ink-dim);
  }
  .rm-check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--rm-ink);
    cursor: pointer;
    margin: 0;
  }
  .rm-check-row input {
    width: 15px;
    height: 15px;
    accent-color: var(--tertiary-color);
  }
  .rm-text-input {
    width: 100%;
    min-width: 0;
    height: 38px;
    font-size: 13px;
  }
  .rm-full-btn {
    width: 100%;
    --ui-btn-height: 38px;
    --ui-btn-font-size: 13px;
  }
  .rm-btn-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .rm-btn-pair :global(.ui-btn) {
    width: 100%;
    --ui-btn-height: 36px;
    --ui-btn-font-size: 12.5px;
  }
  .rm-inline-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .rm-inline-btn {
    flex-shrink: 0;
    --ui-btn-height: 38px;
    --ui-btn-px: 14px;
    --ui-btn-font-size: 13px;
  }

  /* ---------- Context strip ---------- */
  .rm-context { flex-shrink: 0; min-height: 48px; }
  .rm-send {
    width: 100%;
    --ui-btn-height: 48px;
    --ui-btn-px: 18px;
    --ui-btn-gap: 8px;
    --ui-btn-font-size: 14px;
    --ui-btn-font-weight: 600;
  }
  .rm-send :global(svg) { flex-shrink: 0; }
  .rm-send-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }

  .rm-empty {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 8px 10px 16px;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--rm-key);
    border: 0;
  }
  .rm-empty-copy { flex: 1 1 auto; min-width: 0; }
  .rm-empty-title { font-size: 14px; line-height: 18px; font-weight: 600; }
  .rm-empty-hint { font-size: 12.5px; line-height: 16px; color: var(--rm-ink-dim); }
  .rm-refresh {
    flex-shrink: 0;
    --ui-btn-height: 36px;
  }

  /* ---------- Body ---------- */
  .rm-body {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-evenly;
    gap: 10px;
    transition: opacity 0.2s ease;
  }
  .is-offline .rm-body { opacity: 0.38; }

  .rm-controls-col {
    display: contents;
  }

  /* D-pad: one raised ring with four non-overlapping quadrant hit areas (WebView touch safe) and OK disc in center. */
  .rm-dpad {
    position: relative;
    flex-shrink: 0;
    width: var(--rm-dpad);
    height: var(--rm-dpad);
    border-radius: 50%;
    background: linear-gradient(180deg, hsla(var(--white-color-hsl), 0.04), transparent 55%), var(--rm-key);
    border: 1px solid var(--rm-edge-strong);
    box-shadow:
      inset 0 1px 0 hsla(var(--white-color-hsl), 0.06),
      0 2px 4px hsla(var(--black-color-hsl), 0.4),
      0 14px 30px hsla(var(--black-color-hsl), 0.5);
    overflow: hidden;
    isolation: isolate;
  }
  .rm-dir {
    --pad: calc(var(--rm-dpad) * 0.07);
    position: absolute;
    display: flex;
    color: var(--rm-ink-dim) !important;
    transition: background-color var(--rm-tap) ease, color var(--rm-tap) ease;
  }
  .rm-dir.is-up    { top: 0; left: 20%; right: 20%; height: 34%; border-radius: 50% 50% 0 0; align-items: flex-start; justify-content: center;     padding-top: var(--pad) !important; }
  .rm-dir.is-right { right: 0; top: 20%; bottom: 20%; width: 34%; border-radius: 0 50% 50% 0; align-items: center;     justify-content: flex-end;   padding-right: var(--pad) !important; }
  .rm-dir.is-down  { bottom: 0; left: 20%; right: 20%; height: 34%; border-radius: 0 0 50% 50%; align-items: flex-end;   justify-content: center;     padding-bottom: var(--pad) !important; }
  .rm-dir.is-left  { left: 0; top: 20%; bottom: 20%; width: 34%; border-radius: 50% 0 0 50%; align-items: center;     justify-content: flex-start; padding-left: var(--pad) !important; }
  .rm-dir:active:not(:disabled) {
    outline: none;
    background: var(--rm-key-press) !important;
    color: var(--rm-ink) !important;
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .rm-dir:focus-visible {
    outline: none;
    background: var(--rm-key-press) !important;
    color: var(--rm-ink) !important;
  }
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .rm-dir:hover:not(:disabled) { color: var(--rm-ink) !important; }
  }

  .rm-ok {
    position: absolute;
    top: 25%;
    right: 25%;
    bottom: 25%;
    left: 25%;
    z-index: 1;
    border-radius: 50%;
    border: calc(var(--rm-dpad) * 0.028) solid var(--rm-well) !important; /* the recess around the disc */
    background: linear-gradient(180deg, hsla(var(--white-color-hsl), 0.06), transparent 60%), var(--rm-key) !important;
    box-shadow: inset 0 1px 0 hsla(var(--white-color-hsl), 0.07);
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.08em;
    transition: transform var(--rm-tap) ease, background-color var(--rm-tap) ease;
  }
  .rm-ok:active:not(:disabled) { transform: scale(0.95); background: var(--rm-key-press) !important; }

  /* One 3-column system so Back/Home/Menu, the transport keys and the chips line up. */
  .rm-grid3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    justify-items: center;
    align-items: center;
    width: var(--rm-cols);
    flex-shrink: 0;
  }

  .rm-key {
    width: var(--rm-key-size);
    height: var(--rm-key-size);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: var(--rm-key) !important;
    border: 0 !important;
    box-shadow: var(--rm-lift);
    transition: transform var(--rm-tap) ease, background-color var(--rm-tap) ease, box-shadow var(--rm-tap) ease;
  }
  .rm-key:active:not(:disabled) { transform: scale(0.92); background: var(--rm-key-press) !important; box-shadow: none; }

  /* The one bright key on the remote. */
  .rm-play {
    width: var(--rm-play-size);
    height: var(--rm-play-size);
    background: var(--rm-face) !important;
    color: var(--rm-face-ink) !important;
    border-color: transparent !important;
    box-shadow: 0 6px 16px hsla(var(--black-color-hsl), 0.45);
  }
  .rm-play:active:not(:disabled) { background: var(--rm-face-press) !important; }
  .rm-pp { display: inline-flex; align-items: center; }
  .rm-pp :global(svg + svg) { margin-left: -5px; }

  .rm-transport {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
  }
  .rm-chip {
    --ui-btn-height: var(--rm-chip-h);
    --ui-btn-min-width: 64px;
    --ui-btn-px: 16px;
  }

  /* Hardware row */
  .rm-hw {
    display: grid;
    grid-template-columns: var(--rm-key-size) 1fr var(--rm-key-size);
    column-gap: 16px;
    align-items: start;
    width: var(--rm-cols);
    flex-shrink: 0;
  }
  .rm-hw-slot {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .rm-cap {
    font-size: 10.5px;
    line-height: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--rm-ink-dim);
    white-space: nowrap;
  }
  .rm-rocker {
    display: flex;
    width: 100%;
    height: var(--rm-key-size);
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--rm-key);
    border: 0;
    box-shadow: var(--rm-lift);
    overflow: hidden;
  }
  .rm-rocker button {
    flex: 1 1 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color var(--rm-tap) ease;
  }
  .rm-rocker button + button { box-shadow: inset 1px 0 0 var(--rm-edge); }
  .rm-rocker .rm-mute { flex: 0 0 48px; color: var(--rm-ink-dim); }
  .rm-rocker button:active:not(:disabled) { background: var(--rm-key-press) !important; color: var(--rm-ink) !important; }

  /* ---------- Short screens (360x640 and similar) ---------- */
  @media (max-height: 680px) {
    .rm-shell { gap: 8px; }
    .rm-body { gap: 8px; }
    .rm-cap { display: none; }
  }
  @media (max-height: 520px) {
    .rm-body { justify-content: flex-start; }
  }

  /* ---------- Phone landscape: side-by-side 2-column handset so every button fits without scrolling ---------- */
  @media (orientation: landscape) and (max-height: 520px) {
    .rm-scrim {
      --rm-dpad: clamp(148px, 48vh, 196px);
      --rm-key-size: clamp(38px, 10.5vh, 46px);
      --rm-play-size: clamp(46px, 12.5vh, 56px);
      --rm-chip-h: 36px;
      --rm-cols: min(100%, 296px);
    }
    .rm-shell {
      max-width: none;
      width: 100%;
      gap: 5px;
      padding:
        calc(var(--safe-area-top, env(safe-area-inset-top, 0px)) + 5px)
        max(16px, var(--safe-area-right, env(safe-area-inset-right, 0px)))
        calc(max(var(--safe-area-bottom, env(safe-area-inset-bottom, 0px)), var(--safe-area-navigation-bottom, 0px)) + 6px)
        max(16px, var(--safe-area-left, env(safe-area-inset-left, 0px)));
    }
    .rm-head {
      min-height: 36px;
    }
    .rm-context {
      min-height: 36px;
    }
    .rm-send {
      --ui-btn-height: 36px;
      --ui-btn-font-size: 13px;
    }
    .rm-body {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
      justify-content: center;
      column-gap: 28px;
      max-width: 680px;
      width: 100%;
      margin: 0 auto;
      flex: 1 1 auto;
    }
    .rm-controls-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-width: 0;
    }
    .rm-transport {
      gap: 6px;
    }
    .rm-cap {
      display: none;
    }
    .rm-sub-panel {
      gap: 4px;
    }
    .rm-sub-context.is-now-playing-only,
    .rm-now-playing {
      display: none;
    }
    .rm-head-upload {
      display: inline-flex;
    }
    .rm-sub-footer {
      display: none;
    }
  }

  /* ---------- Desktop / tablet: centred full-height handset ---------- */
  @media (min-width: 576px) and (min-height: 600px) {
    :global(:root:not(.phone)) .rm-scrim {
      align-items: center;
      padding: 24px;
      background: var(--surface-scrim);
    }
    :global(:root:not(.phone)) .rm-shell {
      --rm-dpad: clamp(176px, 28vh, 236px);
      --rm-key-size: clamp(46px, 6vh, 56px);
      --rm-play-size: clamp(60px, 8vh, 72px);
      width: 392px;
      max-width: 100%;
      height: min(880px, calc(100vh - 48px));
      padding: 20px 22px 26px;
      border-radius: var(--radius-modal, 0.75rem);
      background: var(--rm-shell);
      border: 1px solid var(--rm-edge-strong);
      box-shadow: var(--tip-shadow);
    }
    @supports (height: 100dvh) {
      :global(:root:not(.phone)) .rm-shell {
        --rm-dpad: clamp(176px, 28dvh, 236px);
        --rm-key-size: clamp(46px, 6dvh, 56px);
        --rm-play-size: clamp(60px, 8dvh, 72px);
        height: min(880px, calc(100dvh - 48px));
      }
    }
    :global(:root:not(.phone)) .rm-shell.is-wide-tab {
      width: 488px;
    }
    :global(:root:not(.phone)) .rm-targets { margin: -4px -22px 0; padding: 0 22px; }
    :global(:root:not(.phone)) .rm-mode-tabs { background: var(--surface-canvas); }
    :global(:root:not(.phone)) .rm-card { background: var(--surface-canvas); }
    :global(:root:not(.phone)) .rm-sub-body { --osub-field-bg: var(--surface-canvas); }
    :global(:root:not(.phone)) .rm-sub-footer { background: var(--surface-canvas); }
  }

  @media (prefers-reduced-motion: reduce) {
    .rm-shell button { transition: none !important; }
  }
</style>
