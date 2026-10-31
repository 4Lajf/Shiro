<script>
  import { RotateCcw, X } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import {
    grabQueue,
    grabError,
    retryGrab,
    declineGrab
  } from '@/modules/seasonal/grab/client.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { cache } from '@/modules/cache.js'

  /**
   * Day cards for the currently viewed day — scopes AutoGrab rows to those shows.
   * @type {import('@/modules/seasonal/types.js').MissedCard[]}
   */
  export let dayCards = []

  $: dayIds = new Set((dayCards || []).map((c) => c?.media?.id).filter(Boolean))
  $: all = $grabQueue || []
  $: scoped = dayIds.size
    ? all.filter((ev) => dayIds.has(ev.anilistId))
    : []
  $: incoming = scoped.filter((ev) => ev.status !== 'ready').slice(0, 16)
  $: ready = scoped.filter((ev) => ev.status === 'ready').slice(0, 16)
  $: hasList = ready.length > 0 || incoming.length > 0 || !!$grabError

  function statusLabel (ev) {
    if (ev.reason === 'paused') return 'Paused'
    if (ev.status === 'matched') return 'Matched'
    if (ev.status === 'candidate') return 'Would grab'
    if (ev.status === 'queued') return 'Queued'
    if (ev.status === 'downloading') return 'Downloading'
    if (ev.status === 'ready') return 'Ready'
    if (ev.status === 'skipped') return ev.reason ? `Skip: ${ev.reason}` : 'Skipped'
    if (ev.status === 'failed') return ev.reason ? `Fail: ${ev.reason}` : 'Failed'
    return ev.status || '—'
  }

  function statusClass (ev) {
    if (ev.reason === 'paused') return 'text-warning'
    if (ev.status === 'matched' || ev.status === 'queued') return 'text-primary'
    if (ev.status === 'downloading') return 'text-warning'
    if (ev.status === 'ready' || ev.status === 'candidate') return 'text-success'
    if (ev.status === 'failed') return 'text-danger'
    return 'text-muted'
  }

  async function onRetry (ev) {
    const res = await retryGrab({ anilistId: ev.anilistId, episode: ev.episode })
    // Took nothing again: the user picks, in the search modal for that episode.
    if (res?.picker) await onPlayReady({ anilistId: ev.anilistId, episode: res.picker.episode })
  }

  async function onDismiss (ev) {
    // Dismissing is a deliberate "I don't want this" — record it so the next sweep
    // does not fetch the same episode straight back. Retry clears it.
    await declineGrab({ anilistId: ev.anilistId, episode: ev.episode, reason: 'dismissed' })
  }

  async function onPlayReady (ev) {
    let media = cache.getMedia(ev.anilistId)
    if (!media?.id) {
      try { media = await cache.requestMedia(ev.anilistId) } catch (_) {}
    }
    if (media?.id) playAnime(media, ev.episode, true)
  }
</script>

{#if hasList}
  <div class="day-grab-list">
    {#if $grabError}
      <div class="text-danger font-size-13 mb-8">{$grabError}</div>
    {/if}

    {#each ready as ev (`ready:${ev.anilistId}:${ev.episode}`)}
      <div class="grab-row d-flex align-items-center pointer" use:click={() => onPlayReady(ev)} title="Play">
        {#if ev.cover}
          <img class="grab-cover" src={ev.cover} alt="" loading="lazy" />
        {:else}
          <div class="grab-cover grab-cover-empty"></div>
        {/if}
        <div class="flex-grow-1 min-w-0">
          <div class="font-weight-semi-bold text-truncate row-title">{ev.displayTitle || `#${ev.anilistId}`}</div>
          <div class="font-size-12 text-muted">Ep {ev.episode}{#if ev.group} · {ev.group}{/if}</div>
        </div>
        <span class="font-size-12 text-success">Ready</span>
        <button type="button" class="btn btn-square btn-link text-muted p-5" title="Dismiss" on:click|stopPropagation={() => onDismiss(ev)}>
          <X size="1.35rem" />
        </button>
      </div>
    {/each}

    {#each incoming as ev (`${ev.anilistId}:${ev.episode}:${ev.status}:${ev.updatedAt || 0}`)}
      <div class="grab-row d-flex align-items-center">
        {#if ev.cover}
          <img class="grab-cover" src={ev.cover} alt="" loading="lazy" />
        {:else}
          <div class="grab-cover grab-cover-empty"></div>
        {/if}
        <div class="flex-grow-1 min-w-0">
          <div class="font-weight-semi-bold text-truncate row-title">{ev.displayTitle || ev.title || `#${ev.anilistId}`}</div>
          <div class="font-size-12 text-muted text-truncate">
            Ep {ev.episode}{#if ev.group} · {ev.group}{/if}
            {#if ev.title && ['matched', 'queued', 'downloading'].includes(ev.status)} · {ev.title}{/if}
          </div>
        </div>
        <div class="font-size-12 text-nowrap {statusClass(ev)}">{statusLabel(ev)}</div>
        <div class="d-flex">
          {#if ev.status === 'skipped' || ev.status === 'failed'}
            <button type="button" class="btn btn-square btn-link text-muted p-5" title="Retry" use:click={() => onRetry(ev)}>
              <RotateCcw size="1.35rem" />
            </button>
          {/if}
          <button type="button" class="btn btn-square btn-link text-muted p-5" title="Dismiss" use:click={() => onDismiss(ev)}>
            <X size="1.35rem" />
          </button>
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .day-grab-list {
    margin-top: 1.1rem;
    border-top: 1px solid rgba(255, 255, 255, 0.07);
    padding-top: 0.35rem;
  }
  .grab-row {
    gap: 0.75rem;
    padding: 0.65rem 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
  }
  .grab-row:last-child {
    border-bottom: none;
  }
  .grab-cover {
    width: 2.8rem;
    height: 4rem;
    object-fit: cover;
    border-radius: 0.25rem;
    flex-shrink: 0;
  }
  .grab-cover-empty {
    background: rgba(255, 255, 255, 0.06);
  }
  .row-title {
    font-size: 1.3rem;
  }
  .mb-8 { margin-bottom: 0.8rem; }
  .min-w-0 { min-width: 0; }
  .pointer { cursor: pointer; }
</style>
