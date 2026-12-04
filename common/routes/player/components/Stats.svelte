<script context='module'>
  import { writable } from 'simple-store-svelte'

  export const stats = writable(null)
  let togglePanel = null

  export function toggleStats() {
    togglePanel?.()
  }
</script>

<script>
  import { click } from '@/modules/lib/click.js'
  import { X } from 'lucide-svelte'
  import { onDestroy } from 'svelte'

  export let video
  export let paused
  export let miniplayer
  export let current
  export let playableFiles
  export let playFile

  let requestCallback = null
  let statsTimeout = null
  let destroyed = false

  function toggle() {
    if (requestCallback) {
      video.cancelVideoFrameCallback(requestCallback)
      requestCallback = null
    }
    clearTimeout(statsTimeout)
    if ($stats) {
      $stats = null
    } else {
      requestCallback = video.requestVideoFrameCallback((a, b) => {
        if (destroyed) return
        $stats = {}
        handleStats(a, b, b)
      })
      if (paused) { // callback will not trigger until video is unpaused, just show basic stats for now...
        $stats = {}
        handleStats(performance.now(), { mediaTime: video.currentTime, presentedFrames: 1, processingDuration: 0 }, { mediaTime: video.currentTime, presentedFrames: 1 })
      }
    }
  }
  async function handleStats(now, metadata, lastmeta) {
    if ($stats && !destroyed) {
      const msbf = (metadata.mediaTime - lastmeta.mediaTime) / (metadata.presentedFrames - lastmeta.presentedFrames)
      const fps = (1 / msbf).toFixed(3)
      $stats = {
        fps,
        presented: metadata.presentedFrames,
        dropped: video.getVideoPlaybackQuality()?.droppedVideoFrames,
        processing: metadata.processingDuration + ' ms',
        viewport: video.clientWidth + 'x' + video.clientHeight,
        resolution: video.videoWidth + 'x' + video.videoHeight,
        buffer: getBufferHealth(metadata.mediaTime) + ' s',
        speed: video.playbackRate || 1
      }
      statsTimeout = setTimeout(() => {
        if (!destroyed) requestCallback = video.requestVideoFrameCallback((n, m) => handleStats(n, m, metadata))
      }, 200)
    }
  }
  function getBufferHealth(time) {
    for (let index = video.buffered.length; index--;) {
      if (time < video.buffered.end(index) && time >= video.buffered.start(index)) {
        return (video.buffered.end(index) - time) | 0
      }
    }
    return 0
  }
  togglePanel = toggle

  onDestroy(() => {
    if (togglePanel === toggle) togglePanel = null
    destroyed = true
    $stats = null
    clearTimeout(statsTimeout)
    if (requestCallback) video?.cancelVideoFrameCallback(requestCallback)
  })
</script>

{#if $stats && !miniplayer}
  <div class='stats-box position-absolute top-0 bg-tp p-10 ml-20 mt-100 text-monospace rounded z-50'>
    <button class='close btn btn-square mt-5' type='button' use:click={toggle}>
      <X size='1.4rem' strokeWidth='3'/>
    </button>
    <div>FPS: {$stats.fps}</div>
    <div>Presented frames: {$stats.presented}</div>
    <div>Dropped frames: {$stats.dropped}</div>
    <div>Frame time: {$stats.processing}</div>
    <div>Viewport: {$stats.viewport}</div>
    <div>Resolution: {$stats.resolution}</div>
    <div>Buffer health: {$stats.buffer}</div>
    <div>Playback speed: {$stats.speed?.toFixed(1)}x</div>
    <div>Name: {current?.name || ''}</div>
    {#if playableFiles?.length > 1}
      <div class='mt-10'>All files in this batch:</div>
      <div class='overflow-auto ml-10 mt-5' style='max-height: 200px;'>
        {#each playableFiles as file, fileIndex (fileIndex)}
          <div class='ctrl rounded-10 pl-5 pr-5 pbf' use:click={() => playFile(file)}>
            {file.name || '–'}
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .mt-100 {
    margin-top: 10rem !important;
  }
  /* The figures stay inside the player and scroll when they do not fit, instead of running off its bottom edge (review of 3 Dec). */
  .stats-box {
    max-width: calc(100% - 4rem);
    max-height: calc(100% - 14rem);
    overflow-y: auto;
  }
  /* A short screen, such as a phone held sideways: the box starts higher, under the title (its last rows were cut off, review of
     3 Dec). */
  @media (max-height: 450px) {
    .stats-box.mt-100 {
      margin-top: 5rem !important;
    }
    .stats-box {
      max-height: calc(100% - 10rem);
    }
  }
  /* A TV or a touch screen, where Rewind, Previous, Play and Next sit across the middle: type that stays readable (13 px on a TV), under the title, ending
     above that row and scrolling for the rest (the box covered them, review of 3 Dec). It starts below both lines of the title,
     which it covered at 6rem ("Episode 2 - The Road"), and still ends where it did (review of 4 Dec). */
  @media (pointer: none), (pointer: coarse) {
    .stats-box {
      font-size: 1.4rem;
      max-height: max(calc(50% - 17.5rem), 8.5rem);
    }
    .stats-box.mt-100 {
      margin-top: 9.5rem !important;
    }
  }
  :global(:root.tv) .stats-box {
    font-size: 1.4rem;
    max-height: max(calc(50% - 17.5rem), 8.5rem);
  }
  :global(:root.tv) .stats-box.mt-100 {
    margin-top: 9.5rem !important;
  }
  /* A phone held upright: the title sits lower by the status bar, so the box does too (review of 4 Dec). */
  @media (pointer: coarse) and (orientation: portrait) {
    .stats-box.mt-100 {
      margin-top: calc(9.5rem + var(--safe-area-top)) !important;
    }
  }
  /* A phone held sideways: little height, so the box starts higher, as on a short computer screen, and still ends above the
     middle row (review of 4 Dec). */
  @media (pointer: coarse) and (max-height: 450px) {
    .stats-box {
      max-height: max(calc(50% - 13rem), 9rem);
    }
    .stats-box.mt-100 {
      margin-top: 5rem !important;
    }
  }

  .bg-tp {
    background: hsla(var(--black-color-hsl), 0.73);
    backdrop-filter: blur(10px);
  }

  .bg-tp .close {
    position: absolute;
    top: 0;
    right: 0;
    cursor: pointer;
    color: inherit;
    padding: var(--alert-close-padding);
    line-height: var(--alert-close-line-height);
    font-size: var(--alert-close-font-size);
    background-color: transparent;
    border-color: transparent;
  }

  .pbf:hover {
    background: hsla(var(--white-color-hsl), .1);
  }

  .ctrl {
    cursor: pointer;
  }
</style>
