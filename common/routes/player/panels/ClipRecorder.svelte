<!-- Saves a part of the video as a clip or GIF, and fetches the add-on that does it. -->
<script>
  import { settings } from '@/modules/settings.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { onMount } from 'svelte'
  import { scrimFade, modalPop } from '@/modules/motion.js'
  import { buildRemoteEpisodeUrl } from '@/modules/remoteServer/client.js'
  import { toTS } from '@/modules/util.js'
  import { toast } from 'svelte-sonner'
  import { SUPPORTS } from '@/modules/support.js'
  import { MPV } from '@/modules/bridge.js'
  import { X, FolderOpen, Film } from 'lucide-svelte'

  export let media
  export let current
  /** Whether a video is open. */
  export let src = ''
  export let miniplayer = false
  export let externalPlayback = false
  export let safeduration = 0
  export let abLoopState = { a: null, b: null }
  export let activeSubId = 'no'
  /** @type {any[]} */
  export let subTracks = []
  /** @type {any[]} */
  export let audioTracks = []
  /** What was in the subtitle files added by hand, by track. @type {Map<number, { content: string, name: string }>} */
  export let externalSubContents = new Map()
  export let subDelay = 0
  /** @type {() => number} */
  export let getEffectiveTime
  /** @type {(text: string) => void} */
  export let showGestureOsd
  /** @type {(action: string) => string} */
  export let keyNameOfAction
  /** @type {() => void} */
  export let onOpen = () => {}
  /** @type {() => void} */
  export let onClose = () => {}
  export let clipRecorderOpen = false
  export let clipExporting = false
  /** The start of a clip is marked, and its end is still to come. */
  export let clipMarkingLive = false
  /** @type {number | null} */
  export let clipLiveStartSec = null

  let clipEngineInstalled = false
  let clipEngineInstalling = false
  let clipEnginePercent = 0
  let clipEngineError = ''
  let clipStartSec = 0
  let clipEndSec = 10
  let clipFormat = $settings.clipDefaultFormat || 'mp4'
  let clipIncludeSubs = $settings.clipIncludeSubs !== false
  let clipGifWidth = Number($settings.clipGifWidth) || 640
  let clipGifFps = Number($settings.clipGifFps) || 15

  async function refreshClipEngineState () {
    if (SUPPORTS.isAndroid) return false
    try {
      const st = await MPV.getRecorderStatus()
      clipEngineInstalled = Boolean(st?.installed || st?.available)
      clipEngineInstalling = Boolean(st?.installing)
      return clipEngineInstalled
    } catch {
      return false
    }
  }

  onMount(() => {
    if (SUPPORTS.isAndroid) return
    refreshClipEngineState()
    return MPV.onClipEngineProgress((p) => {
      if (!p || typeof p !== 'object') return
      if (p.state === 'downloading' || p.state === 'installing') {
        clipEngineInstalling = true
        clipEnginePercent = Number(p.percent) || 0
      } else if (p.state === 'ready') {
        clipEngineInstalling = false
        clipEngineInstalled = true
        clipEnginePercent = 100
        clipEngineError = ''
      } else if (p.state === 'removed') {
        clipEngineInstalling = false
        clipEngineInstalled = false
        clipEnginePercent = 0
      } else if (p.state === 'error') {
        clipEngineInstalling = false
        clipEngineError = p.error || 'Download failed.'
      }
    })
  })

  async function enableAndInstallClipMaker () {
    if (SUPPORTS.isAndroid || SUPPORTS.html5Player || clipEngineInstalling) return
    $settings.clipRecorderEnabled = true
    clipEngineInstalling = true
    clipEnginePercent = 0
    clipEngineError = ''
    try {
      const res = await MPV.installClipEngine()
      await refreshClipEngineState()
      if (res?.ok) {
        clipEngineInstalled = true
        toast.success('Clip Maker ready')
      } else if (!res?.cancelled) {
        clipEngineError = res?.error || 'Could not download Clip Maker add-on. Check your internet connection and try again.'
      }
    } finally {
      clipEngineInstalling = false
    }
  }

  export function show () {
    if (SUPPORTS.isAndroid || SUPPORTS.html5Player || externalPlayback || !src || miniplayer) return
    const live = Number(getEffectiveTime().toFixed(2))
    const maxDur = Number(safeduration) > 1 ? Number(safeduration) : live + 10
    clipFormat = ['mp4', 'webm', 'gif'].includes($settings.clipDefaultFormat) ? $settings.clipDefaultFormat : 'mp4'
    clipIncludeSubs = $settings.clipIncludeSubs !== false
    clipGifWidth = Number($settings.clipGifWidth) || 640
    clipGifFps = Number($settings.clipGifFps) || 15
    clipEngineError = ''
    if (abLoopState.a != null && abLoopState.b != null && abLoopState.b > abLoopState.a + 0.3) {
      clipStartSec = Number(abLoopState.a.toFixed(2))
      clipEndSec = Number(abLoopState.b.toFixed(2))
    } else if (clipLiveStartSec != null && live > clipLiveStartSec + 0.3) {
      clipStartSec = Number(clipLiveStartSec.toFixed(2))
      clipEndSec = live
      clipMarkingLive = false
      clipLiveStartSec = null
    } else {
      clipEndSec = Math.min(maxDur, Math.max(1, live))
      clipStartSec = Math.max(0, Number((clipEndSec - 10).toFixed(2)))
    }
    clipRecorderOpen = true
    onOpen()
    refreshClipEngineState()
  }

  export function close () {
    if (!clipRecorderOpen) return
    clipRecorderOpen = false
    onClose()
  }

  /** Marks the start of a clip where the video is, and its end at the next call. */
  export function mark () {
    if (SUPPORTS.isAndroid || SUPPORTS.html5Player || externalPlayback || !src || miniplayer) return
    if (!$settings.clipRecorderEnabled || !clipEngineInstalled) {
      show()
      return
    }
    const live = Number(getEffectiveTime().toFixed(2))
    if (!clipMarkingLive) {
      clipLiveStartSec = live
      clipMarkingLive = true
      showGestureOsd(`Clip IN marked at ${toTS(live)} (Shift+${keyNameOfAction('clip_recorder')} again to finish)`)
    } else {
      const start = Math.min(clipLiveStartSec ?? live, live)
      const end = Math.max(clipLiveStartSec ?? live, live)
      clipMarkingLive = false
      clipLiveStartSec = null
      clipStartSec = Number(start.toFixed(2))
      clipEndSec = Number(Math.max(start + 1, end).toFixed(2))
      clipRecorderOpen = true
      onOpen()
      showGestureOsd(`Clip range: ${toTS(clipStartSec)} to ${toTS(clipEndSec)}`)
    }
  }

  function setClipPresetLast (seconds = 10) {
    const live = Number(getEffectiveTime().toFixed(2))
    const maxDur = Number(safeduration) > 1 ? Number(safeduration) : live
    clipEndSec = Math.min(maxDur, Math.max(1, live))
    clipStartSec = Math.max(0, Number((clipEndSec - seconds).toFixed(2)))
  }

  function nudgeClipBound (bound, delta) {
    const maxDur = Number(safeduration) > 1 ? Number(safeduration) : 99999
    if (bound === 'start') {
      clipStartSec = Math.max(0, Math.min(Math.max(0, clipEndSec - 0.5), Number((Number(clipStartSec) + delta).toFixed(2))))
    } else {
      clipEndSec = Math.min(maxDur, Math.max(Number(clipStartSec) + 0.5, Number((Number(clipEndSec) + delta).toFixed(2))))
    }
  }

  /** The longest clip of each kind, in seconds; the rest is left out (electron/src/main/mpv/clipRecorder.js). */
  const CLIP_MAX_SEC = { mp4: 180, webm: 180, gif: 30 }
  let clipExportGen = 0

  async function runClipExport () {
    if (SUPPORTS.isAndroid || SUPPORTS.html5Player || clipExporting) return
    const start = Math.max(0, Number(clipStartSec) || 0)
    const end = Math.max(0, Number(clipEndSec) || 0)
    if (end <= start + 0.2) {
      toast.error('End time must be after start time')
      return
    }
    const rawTitle = media?.title || media?.media?.title?.userPreferred || AnimeResolver.cleanFileName(current?.name || '') || 'Shiro'
    const epTag = media?.episode != null ? ` Ep ${media.episode}` : ''
    const tsTag = toTS(start).replace(/:/g, '-')
    const filename = `${rawTitle}${epTag} ${tsTag}.${clipFormat}`
    const gen = ++clipExportGen
    clipExporting = true
    try {
      const clipVideoPath = current?.remoteFile
        ? (current?.remoteEpisodeId && current?.remoteSupportsTranscode
            ? (buildRemoteEpisodeUrl(current.remoteEpisodeId, { quality: 'original', startSec: 0, includeToken: true }) || current?.externalUrl || current?.url || '')
            : (current?.externalUrl || current?.url || ''))
        : (current?.localFile && current?.path ? current.path : (current?.url || ''))
      const activeSubTrack = activeSubId !== 'no' ? subTracks.find((t) => Number(t.id) === Number(activeSubId)) : null
      const activeIsExternalSub = Boolean(activeSubTrack && (activeSubTrack.isExternal || activeSubTrack.external))
      const activeExtSub = activeIsExternalSub
        ? (externalSubContents.get(Number(activeSubTrack.id)) || null)
        : null
      const activeExtSubPath = (activeIsExternalSub && !activeExtSub?.content && activeSubTrack?.externalFilename)
        ? activeSubTrack.externalFilename
        : ''
      const embeddedSubs = subTracks.filter((t) => !(t.isExternal || t.external))
      const embeddedSubIdx = (!activeIsExternalSub && activeSubTrack) ? Math.max(0, embeddedSubs.findIndex((t) => Number(t.id) === Number(activeSubTrack.id))) : 0
      const embeddedAudios = audioTracks.filter((t) => !(t.isExternal || t.external))
      const activeAudioTrack = embeddedAudios.find((t) => t.selected)
      const embeddedAudioIdx = activeAudioTrack ? Math.max(0, embeddedAudios.indexOf(activeAudioTrack)) : 0
      const res = await MPV.exportClip({
        videoPath: clipVideoPath,
        headers: current?.remoteFile && current?.headers ? current.headers : undefined,
        startSec: start,
        endSec: end,
        format: clipFormat,
        includeSubs: clipIncludeSubs && activeSubId !== 'no',
        subStreamIndex: embeddedSubIdx,
        audioStreamIndex: embeddedAudioIdx,
        subtitleContent: activeExtSub?.content || '',
        subtitleName: activeExtSub?.name || (activeExtSubPath ? activeExtSubPath.split(/[\\/]/).pop() : ''),
        subtitlePath: activeExtSubPath,
        subtitleDelay: subDelay,
        gifFps: clipGifFps,
        gifWidth: clipGifWidth,
        filename
      })
      if (res?.ok) {
        const formatLabel = clipFormat === 'gif' ? 'GIF' : clipFormat.toUpperCase()
        const subNote = (res.subtitleFallback || res.fallbackNoSubs) ? ' (no text subtitles found; exported clean)' : ((clipIncludeSubs && activeSubId !== 'no') ? ' with subtitles' : ' without subtitles')
        const length = Math.min((safeduration > start ? Math.min(end, safeduration) : end) - start, CLIP_MAX_SEC[clipFormat])
        const isCut = end - start > CLIP_MAX_SEC[clipFormat]
        toast.success(`Saved ${formatLabel} clip`, {
          description: `${res.filename}${subNote}. Length: ${length.toFixed(1)}s${isCut ? `, the most a ${clipFormat === 'gif' ? 'GIF' : 'video'} clip can hold. The rest was left out.` : ''}`,
          duration: 7_000,
          action: {
            label: 'Open Folder',
            onClick: () => { MPV.openClipsFolder().catch(() => {}) }
          }
        })
        clipRecorderOpen = false
        onClose()
      } else if (res?.needsInstall) {
        clipEngineInstalled = false
      } else if (res?.cancelled) {
        // cancelClipExport already notified the user.
      } else {
        toast.error('Clip export failed', { description: res?.error || 'Could not export clip. Try again in a moment.' })
      }
    } catch (err) {
      toast.error('Clip export failed', { description: String(err?.message || err) })
    } finally {
      if (clipExportGen === gen) clipExporting = false
    }
  }

  async function cancelClipExport () {
    await MPV.cancelClipExport().catch(() => {})
    toast.message('Clip export cancelled')
  }
</script>

{#if clipRecorderOpen && !SUPPORTS.isAndroid && !SUPPORTS.html5Player && !miniplayer}
  <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-noninteractive-element-interactions -->
  <div class='quick-actions-backdrop position-absolute z-50 d-flex align-items-center justify-content-center' in:scrimFade|global={{ duration: 180 }} out:scrimFade|global={{ duration: 140 }} role='dialog' aria-modal='true' aria-label='Clip and GIF Recorder' on:click|self={close}>
    <div class='clip-recorder-card d-flex flex-column' in:modalPop|global={{ duration: 200 }} out:modalPop|global={{ duration: 150, out: true }}>
      <div class='d-flex align-items-center justify-content-between mb-10'>
        <div class='d-flex align-items-center' style='gap: 0.6rem;'>
          <Film size='1.9rem' class='text-white' />
          <strong class='text-white' style='font-size: 1.7rem;'>Clip &amp; GIF Recorder</strong>
        </div>
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon' aria-label='Close Clip Recorder' on:click={close}>
          <X size='1.7rem' strokeWidth='2.3' />
        </button>
      </div>
      {#if !$settings.clipRecorderEnabled || !clipEngineInstalled}
        <div class='d-flex flex-column' style='gap: 1rem;'>
          <div class='font-size-13 text-muted' style='line-height: 1.5;'>
            Downloads the Clip Maker add-on (~45 MB). Turn it off in Settings &gt; Player to remove it.
          </div>
          {#if clipEngineInstalling}
            <div class='d-flex flex-column' style='gap: 0.45rem;'>
              <div class='font-size-12 text-white font-weight-semi-bold'>
                {clipEnginePercent >= 99 ? 'Finishing setup...' : `Downloading Clip Maker add-on... ${clipEnginePercent}%`}
              </div>
              <div class='clip-install-bar'>
                <div class='clip-install-bar-fill' style='width: {Math.max(5, clipEnginePercent)}%;'></div>
              </div>
            </div>
          {/if}
          {#if clipEngineError}
            <div class='font-size-12 text-danger'>{clipEngineError}</div>
          {/if}
          <div class='d-flex align-items-center justify-content-end pt-10 clip-foot-sep' style='gap: 0.65rem;'>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' on:click={close}>Not now</button>
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm clip-cta-btn' disabled={clipEngineInstalling} on:click={enableAndInstallClipMaker}>
              {clipEngineInstalling ? 'Downloading...' : 'Enable & Download Clip Maker'}
            </button>
          </div>
        </div>
      {:else}
      <div class='d-flex flex-wrap align-items-center mb-10' style='gap: 0.45rem;'>
        <span class='font-size-12 text-muted mr-5'>Quick grab:</span>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => setClipPresetLast(10)}>Last 10s</button>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => setClipPresetLast(15)}>Last 15s</button>
        <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => setClipPresetLast(30)}>Last 30s</button>
        {#if abLoopState.a != null && abLoopState.b != null}
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => { clipStartSec = Number(abLoopState.a.toFixed(2)); clipEndSec = Number(abLoopState.b.toFixed(2)) }}>Use A-B Loop</button>
        {/if}
      </div>
      <div class='clip-bounds-grid mb-10'>
        <div class='clip-bound-box'>
          <div class='d-flex align-items-center justify-content-between mb-5'>
            <span class='font-size-12 text-muted font-weight-semi-bold'>Start ({toTS(clipStartSec)})</span>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-height: 2.4rem; --ui-btn-px: 0.8rem; --ui-btn-font-size: 1.1rem;' disabled={clipExporting} on:click={() => { clipStartSec = Number(getEffectiveTime().toFixed(2)); if (clipEndSec <= clipStartSec) clipEndSec = Number((clipStartSec + 5).toFixed(2)) }}>Mark Now</button>
          </div>
          <div class='d-flex align-items-center' style='gap: 0.35rem;'>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', -1)}>-1s</button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', -0.25)}>-0.25</button>
            <input type='number' class='ui-input clip-num-input text-center' step='0.1' min='0' max={safeduration || 99999} disabled={clipExporting} bind:value={clipStartSec} />
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', 0.25)}>+0.25</button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('start', 1)}>+1s</button>
          </div>
        </div>
        <div class='clip-bound-box'>
          <div class='d-flex align-items-center justify-content-between mb-5'>
            <span class='font-size-12 text-muted font-weight-semi-bold'>End ({toTS(clipEndSec)})</span>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-height: 2.4rem; --ui-btn-px: 0.8rem; --ui-btn-font-size: 1.1rem;' disabled={clipExporting} on:click={() => { clipEndSec = Number(getEffectiveTime().toFixed(2)); if (clipEndSec <= clipStartSec) clipStartSec = Math.max(0, Number((clipEndSec - 5).toFixed(2))) }}>Mark Now</button>
          </div>
          <div class='d-flex align-items-center' style='gap: 0.35rem;'>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', -1)}>-1s</button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', -0.25)}>-0.25</button>
            <input type='number' class='ui-input clip-num-input text-center' step='0.1' min='0.2' max={safeduration || 99999} disabled={clipExporting} bind:value={clipEndSec} />
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', 0.25)}>+0.25</button>
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' style='--ui-btn-px: 0.8rem;' disabled={clipExporting} on:click={() => nudgeClipBound('end', 1)}>+1s</button>
          </div>
        </div>
      </div>
      <div class='d-flex flex-wrap align-items-center justify-content-between mb-10' style='gap: 0.75rem;'>
        <div class='d-flex align-items-center' style='gap: 0.4rem;'>
          <span class='font-size-12 text-muted mr-5'>Format:</span>
          <button type='button' class='ui-tab pl-tab-sm' class:active={clipFormat === 'mp4'} disabled={clipExporting} on:click={() => { clipFormat = 'mp4' }}>MP4 Clip</button>
          <button type='button' class='ui-tab pl-tab-sm' class:active={clipFormat === 'webm'} disabled={clipExporting} on:click={() => { clipFormat = 'webm' }}>WebM</button>
          <button type='button' class='ui-tab pl-tab-sm' class:active={clipFormat === 'gif'} disabled={clipExporting} on:click={() => { clipFormat = 'gif' }}>GIF</button>
        </div>
        <div class='custom-checkbox d-flex align-items-center mb-0'>
          <input type='checkbox' id='clip-burn-subs' disabled={clipExporting} bind:checked={clipIncludeSubs} />
          <label for='clip-burn-subs' class='font-size-13 text-white mb-0 pointer'>Burn in subtitles</label>
        </div>
      </div>
      {#if clipFormat === 'gif'}
        <div class='d-flex flex-wrap align-items-center mb-10' style='gap: 0.75rem;'>
          <div class='d-flex align-items-center' style='gap: 0.35rem;'>
            <span class='font-size-12 text-muted'>Width:</span>
            {#each [480, 640, 720] as w}
              <button type='button' class='ui-tab pl-tab-sm' class:active={clipGifWidth === w} disabled={clipExporting} on:click={() => { clipGifWidth = w; $settings.clipGifWidth = w }}>{w}p</button>
            {/each}
          </div>
          <div class='d-flex align-items-center' style='gap: 0.35rem;'>
            <span class='font-size-12 text-muted'>FPS:</span>
            {#each [15, 24] as f}
              <button type='button' class='ui-tab pl-tab-sm' class:active={clipGifFps === f} disabled={clipExporting} on:click={() => { clipGifFps = f; $settings.clipGifFps = f }}>{f} fps</button>
            {/each}
          </div>
        </div>
      {/if}
      <div class='d-flex align-items-center justify-content-between flex-wrap pt-10 clip-foot-sep' style='gap: 0.65rem;'>
        <div class='font-size-12 text-muted'>
          Duration: <strong class='text-white'>{Math.max(0, Number(clipEndSec) - Number(clipStartSec)).toFixed(1)}s</strong>
          {#if (Number(clipEndSec) - Number(clipStartSec)) > CLIP_MAX_SEC[clipFormat]}
            <span class='text-warning ml-5'>({clipFormat === 'gif' ? 'GIF capped at 30s' : `${clipFormat === 'webm' ? 'WebM' : 'MP4'} capped at 3 min`})</span>
          {/if}
        </div>
        <div class='d-flex align-items-center' style='gap: 0.55rem;'>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' disabled={clipExporting} on:click={() => { MPV.openClipsFolder().catch(() => {}) }}>
            <FolderOpen size='1.4rem' />
            <span>Open Folder</span>
          </button>
          {#if clipExporting}
            <button type='button' class='ui-btn ui-btn-danger ui-btn-sm' on:click={cancelClipExport}>Cancel Export</button>
          {:else}
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm clip-cta-btn' disabled={Number(clipEndSec) <= Number(clipStartSec) + 0.2} on:click={runClipExport}>
              Export {clipFormat.toUpperCase()}
            </button>
          {/if}
        </div>
      </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .clip-foot-sep {
    border-top: 1px solid hsla(var(--white-color-hsl), 0.08);
  }
  .clip-recorder-card {
    width: min(54rem, calc(100% - 3rem));
    max-height: calc(100% - 3rem);
    overflow-y: auto;
    background: var(--surface-card);
    border: 1px solid var(--hairline-control);
    border-radius: var(--radius-modal, 0.75rem);
    padding: 1.5rem;
    font-variant-numeric: tabular-nums;
    box-shadow: var(--tip-shadow);
  }
  .clip-cta-btn {
    --ui-btn-px: 1.5rem;
  }
  .clip-num-input {
    --ui-input-height: var(--small-button-height);
    padding: 0 0.6rem;
    background-color: var(--dark-color-light);
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  .clip-bounds-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
    gap: 0.85rem;
  }
  .clip-bound-box {
    background: var(--dark-color);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    padding: 0.75rem;
  }
  .clip-install-bar {
    height: 0.65rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.14);
    overflow: hidden;
  }
  .clip-install-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    transition: width 160ms ease;
  }
</style>
