<script context='module'>
  import { writable } from 'simple-store-svelte'

  export const stats = writable(null)
  let togglePanel = null

  export function toggleStats () {
    togglePanel?.()
  }
</script>

<script>
  import { click } from '@/modules/lib/click.js'
  import { X } from 'lucide-svelte'
  import { onDestroy } from 'svelte'
  import { popoverPop } from '@/modules/motion.js'

  export let engine
  export let paused
  export let miniplayer
  export let current
  export let playableFiles
  export let playFile

  let statsInterval = null
  let destroyed = false

  async function refresh () {
    if (!$stats || destroyed || !engine) return
    try {
      const s = await engine.getStats()
      if (!$stats || destroyed) return
      $stats = {
        fps: s.fps ? Number(s.fps).toFixed(3) : '0.000',
        presented: s.presented ?? 0,
        dropped: s.dropped ?? 0,
        processing: `${Number(s.processingMs || 0).toFixed(1)} ms`,
        viewport: `${s.viewportWidth || 0}x${s.viewportHeight || 0}`,
        resolution: `${s.videoWidth || 0}x${s.videoHeight || 0}`,
        buffer: `${Math.round(Number(s.bufferSec) || 0)} s`,
        speed: Number(s.speed) || 1,
        decoder: [s.videoCodec, s.hwdec && s.hwdec !== 'no' ? s.hwdec : 'sw'].filter(Boolean).join(' / ') || '–',
        audio: s.audioCodec || '–',
        color: s.hdr ? 'HDR' : (s.pixelFormat || 'SDR')
      }
    } catch {}
  }

  function toggle () {
    clearInterval(statsInterval)
    statsInterval = null
    if ($stats) {
      $stats = null
    } else {
      $stats = {
        fps: '0.000',
        presented: 0,
        dropped: 0,
        processing: '0.0 ms',
        viewport: '0x0',
        resolution: `${engine?.videoWidth || 0}x${engine?.videoHeight || 0}`,
        buffer: '0 s',
        speed: engine?.playbackRate || 1,
        decoder: '–',
        audio: '–',
        color: 'SDR'
      }
      refresh()
      statsInterval = setInterval(() => { void paused; refresh() }, 500)
    }
  }
  togglePanel = toggle

  onDestroy(() => {
    if (togglePanel === toggle) togglePanel = null
    destroyed = true
    $stats = null
    clearInterval(statsInterval)
  })
</script>

{#if $stats && !miniplayer}
  <div class='stats-box position-absolute top-0 bg-tp p-10 ml-20 mt-100 text-monospace rounded z-50' in:popoverPop={{ duration: 160, y: -6 }} out:popoverPop={{ duration: 120, y: -6, out: true }}>
    <button class='close ui-btn ui-btn-ghost ui-btn-icon mt-5' type='button' aria-label='Close stats' use:click={toggle}>
      <X size='1.4rem' strokeWidth='3'/>
    </button>
    <div>FPS: {$stats.fps}</div>
    <div>Presented frames: {$stats.presented}</div>
    <div>Dropped frames: {$stats.dropped}</div>
    <div>Frame time: {$stats.processing}</div>
    <div>Viewport: {$stats.viewport}</div>
    <div>Resolution: {$stats.resolution}</div>
    <div>Decoder: {$stats.decoder}</div>
    <div>Audio: {$stats.audio}</div>
    <div>Color: {$stats.color}</div>
    <div>Buffer health: {$stats.buffer}</div>
    <div>Playback speed: {$stats.speed?.toFixed(1)}x</div>
    <div>Name: {current?.name || ''}</div>
    {#if playableFiles?.length > 1}
      <div class='mt-10'>All files in this batch:</div>
      <div class='overflow-auto ml-10 mt-5' style='max-height: 200px;'>
        {#each playableFiles as file, fileIndex (fileIndex)}
          <button type='button' data-focus-tier='row' class='ctrl rounded pl-5 pr-5 pbf' use:click={() => playFile(file)}>
            {file.name || '–'}
          </button>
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
  /* A phone held upright: clear both the 2-line title + TorrentStats above and the middle transport row below. */
  @media (pointer: coarse) and (orientation: portrait) {
    .stats-box {
      max-height: max(calc(50% - 21.5rem), 7rem);
    }
    .stats-box.mt-100 {
      margin-top: calc(13.5rem + var(--safe-area-top, 0px)) !important;
    }
  }
  /* A phone held sideways: little height, so dock top-right clear of the top-left title and middle transport row. */
  @media (pointer: coarse) and (max-height: 500px) {
    .stats-box {
      left: auto;
      right: max(14px, var(--safe-area-right, 0px));
      margin-left: 0 !important;
      max-width: min(34rem, 46vw);
      max-height: calc(100% - 11rem);
      font-size: 1.2rem;
    }
    .stats-box.mt-100 {
      margin-top: max(10px, var(--safe-area-top, 0px)) !important;
    }
  }
  :global(:root.phone:not(.tv)) .stats-box {
    margin-left: max(14px, var(--safe-area-left, 0px)) !important;
    max-width: calc(100% - max(14px, var(--safe-area-left, 0px)) - max(14px, var(--safe-area-right, 0px)));
  }
  @media (orientation: portrait) {
    :global(:root.phone:not(.tv)) .stats-box {
      max-height: max(calc(50% - 21.5rem), 7rem);
    }
    :global(:root.phone:not(.tv)) .stats-box.mt-100 {
      margin-top: calc(13.5rem + var(--safe-area-top, 0px)) !important;
    }
  }
  @media (orientation: landscape) and (max-height: 500px) {
    :global(:root.phone:not(.tv)) .stats-box {
      left: auto;
      right: max(14px, var(--safe-area-right, 0px));
      margin-left: 0 !important;
      max-width: min(34rem, 46vw);
      max-height: calc(100% - 11rem);
      font-size: 1.2rem;
    }
    :global(:root.phone:not(.tv)) .stats-box.mt-100 {
      margin-top: max(10px, var(--safe-area-top, 0px)) !important;
    }
  }
  :global(:root.phone:not(.tv)) .stats-box .close {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }

  .bg-tp {
    background: hsla(var(--black-color-hsl), 0.73);
    backdrop-filter: blur(10px);
  }
  :global(:root.tv) .bg-tp {
    background: var(--dark-color);
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }

  .bg-tp .close {
    position: absolute;
    top: 0;
    right: 0;
    --ui-btn-height: 2.8rem;
  }

  .pbf {
    display: block;
    width: 100%;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
  }
  :global(:root.phone) .pbf {
    min-height: var(--phone-touch-min, 36px);
  }

  @media (hover: hover) {
    .pbf:hover {
      background: hsla(var(--white-color-hsl), .1);
    }
  }

  .ctrl {
    cursor: pointer;
  }
</style>
